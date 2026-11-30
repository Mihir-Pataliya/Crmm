import { useState, useEffect, useRef, useMemo, Fragment } from 'react';
import { useSearchParams } from 'react-router-dom';
import { 
  Video, Clock, Plus, LayoutGrid, Zap, 
  Camera, CameraOff, Mic, MicOff, CheckCircle2, 
  CalendarDays, Send, MessageSquare, Phone, PhoneOff,
  Monitor, FileText, Loader2, Search, User, Lock, Check, CheckCheck, Image as ImageIcon,
  Trash2, Smile, Paperclip, Download
} from 'lucide-react';
import { db, storage, ref, uploadBytesResumable, getDownloadURL, collection, query, onSnapshot, addDoc, limit, where, or, orderBy, writeBatch, doc, setDoc, arrayUnion, arrayRemove, deleteDoc, serverTimestamp } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useNotifications } from '../contexts/NotificationContext';
import { toast } from '../lib/toast';
import { playSound, stopSound } from '../lib/sounds';
import { JitsiMeeting } from '@jitsi/react-sdk';

const WALLPAPERS = [
  { id: 'default', name: 'Default Dark', class: 'bg-[#0F1423]' },
  { id: 'deep_ocean', name: 'Deep Cosmos', class: 'bg-gradient-to-br from-[#0f172a] via-[#1e1b4b] to-[#0f172a]' },
  { id: 'ethereal', name: 'Ethereal Glow', class: 'bg-gradient-to-tr from-[#1e1b4b] via-[#312e81] to-[#172554]' },
  { id: 'midnight', name: 'Midnight Aura', class: 'bg-gradient-to-bl from-[#020617] via-[#172554] to-[#2e1065]' },
  { id: 'emerald', name: 'Emerald Forest', class: 'bg-gradient-to-br from-[#022c22] via-[#064e3b] to-[#0f172a]' },
  { id: 'sunset', name: 'Sunset Haze', class: 'bg-gradient-to-tr from-[#2a0a18] via-[#4a1025] to-[#171025]' },
];

const JitsiSpinner = () => (
  <div className="absolute inset-0 z-[100] flex flex-col items-center justify-center bg-[#0a0a0a]">
    <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-indigo-500 mb-4"></div>
    <p className="text-slate-300 font-medium animate-pulse">Establishing Secure Connection...</p>
  </div>
);

// Use the real display name from the user record, falling back to the email prefix
const getDisplayName = (user: any) => {
  if (!user) return 'Unknown';
  return user.displayName || user.email?.split('@')[0] || 'Unknown';
};

export default function TeamsHub() {
  const { user } = useAuth();
  const { markNotificationsByActionUrl } = useNotifications();
  const [searchParams] = useSearchParams();
  
  // Contacts (CRM Users)
  const [users, setUsers] = useState<any[]>([]);
  const [presenceData, setPresenceData] = useState<Record<string, any>>({});
  const [searchQuery, setSearchQuery] = useState('');
  
  // Chat
  const [messages, setMessages] = useState<any[]>([]);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [newMessage, setNewMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [wallpaper, setWallpaper] = useState(localStorage.getItem('chat_wallpaper') || 'default');
  const [showWallpapers, setShowWallpapers] = useState(false);
  
  const chatEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Refs to avoid stale closures inside the Firestore snapshot handlers
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedUserId;
  const usersRef = useRef<any[]>([]);
  usersRef.current = users;
  const inCallRef = useRef(false);
  const typingThrottle = useRef(0);

  // WebRTC Call State
  const [inCall, setInCall] = useState(false);
  const [isCallInitiator, setIsCallInitiator] = useState(false);
  const [callType, setCallType] = useState<'video' | 'voice'>('video');
  const [incomingCall, setIncomingCall] = useState<{ senderId: string, isVideo: boolean, messageId: string } | null>(null);
  const [callTarget, setCallTarget] = useState<{ id: string, displayName?: string, email?: string } | null>(null);
  const [jitsiRoomName, setJitsiRoomName] = useState<string>('');
  const [groupCallActive, setGroupCallActive] = useState(false);
  const [activeMeetingParticipants, setActiveMeetingParticipants] = useState<string[]>([]);
  inCallRef.current = inCall; // keep after inCall is declared (avoids TDZ error)

  // Listen to active meeting participants
  useEffect(() => {
    const unsub = onSnapshot(doc(db, 'active_meetings', 'company_general'), (doc) => {
      if (doc.exists()) {
        setActiveMeetingParticipants(doc.data().participants || []);
      } else {
        setActiveMeetingParticipants([]);
      }
    });
    return () => unsub();
  }, []);

  const activeMeetingNames = useMemo(() => {
    return activeMeetingParticipants
      .map(uid => users.find(u => u.id === uid)?.displayName || 'Unknown')
      .join(', ');
  }, [activeMeetingParticipants, users]);

  // Cleanup on tab close/unmount
  useEffect(() => {
    const cleanup = () => {
      if (groupCallActive && user?.uid) {
        setDoc(doc(db, 'active_meetings', 'company_general'), {
          participants: arrayRemove(user.uid)
        }, { merge: true });
      }
    };
    window.addEventListener('beforeunload', cleanup);
    return () => {
      window.removeEventListener('beforeunload', cleanup);
      cleanup();
    };
  }, [groupCallActive, user]);
  
  // Call Session (for logging notes)
  const [activeCallLog, setActiveCallLog] = useState<any | null>(null);
  const [callDuration, setCallDuration] = useState(0);
  const [showEndCallNotes, setShowEndCallNotes] = useState(false);
  const [callNotes, setCallNotes] = useState('');

  // ── 1. Fetch Users & Presence (From Firebase) ────────────────────────────────────────
  useEffect(() => {
    const unsubUsers = onSnapshot(query(collection(db, 'users'), limit(100)), (snap) => {
      const u = snap.docs.map(d => {
        const data = d.data() as any;
        return {
          id: d.id,
          ...data,
          displayName: getDisplayName(data)
        };
      });
      // Filter out self
      setUsers(u.filter(x => x.id !== user?.uid));
    });

    const unsubPresence = onSnapshot(query(collection(db, 'presence')), (snap) => {
      const pData: Record<string, any> = {};
      snap.docs.forEach(doc => {
        pData[doc.id] = doc.data();
      });
      setPresenceData(pData);
    });

    return () => {
      unsubUsers();
      unsubPresence();
    };
  }, [user]);

  // ── 2. Fetch Messages & Listen (From Firebase) ────────────────────────────
  useEffect(() => {
    if (!user?.uid) return;
    
    // Subscribe to realtime updates on team_messages
    const messagesQuery = query(
      collection(db, 'team_messages'),
      or(
        where('sender_id', '==', user.uid),
        where('receiver_id', '==', user.uid),
        where('receiver_id', '==', 'group_all')
      )
    );

    const unsubMessages = onSnapshot(messagesQuery, (snapshot) => {
      setMessagesError(null);
      snapshot.docChanges().forEach((change) => {
        const newMsg = { id: change.doc.id, ...change.doc.data() } as any;

        if (change.type === 'added' || change.type === 'modified') {
          setMessages(prev => {
            const exists = prev.find(m => m.id === newMsg.id);
            let newArray;
            if (exists) {
              newArray = prev.map(m => m.id === newMsg.id ? newMsg : m);
            } else {
              newArray = [...prev, newMsg];
            }
            // Cap in-memory history so years of chat can't balloon the tab
            return newArray.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()).slice(-500);
          });

          // Handle sounds and incoming calls (only on ADDED to prevent re-ringing on read status updates)
          if (change.type === 'added' && newMsg.sender_id !== user.uid) {
            const isRecent = new Date(newMsg.created_at).getTime() > Date.now() - 60000;
            
            if (newMsg.type === 'video_call' || newMsg.type === 'voice_call') {
              if (isRecent) {
                setIncomingCall({ 
                  senderId: newMsg.sender_id, 
                  isVideo: newMsg.type === 'video_call', 
                  messageId: newMsg.id 
                });
                playSound('ringtone');
              }
            } else if (newMsg.type === 'webrtc_signal') {
              try {
                const data = JSON.parse(newMsg.text);
                if (data.type === 'end-call' && isRecent) {
                  setIncomingCall(null);
                  stopSound('ringtone');
                  // The other side hung up / declined while I was in the call
                  if (inCallRef.current) {
                    setInCall(false);
                    setJitsiRoomName('');
                    setCallTarget(null);
                    setShowEndCallNotes(false);
                    toast.info(data.reason === 'declined' ? 'Call declined' : 'Call ended by the other person');
                  }
                }
              } catch (e) {
                console.error('Failed to parse WebRTC signal', e);
              }
            } else if (isRecent && ['text', 'image', 'file'].includes(newMsg.type)) {
              playSound('messageReceived');
              // Toast when the message lands in a conversation I'm not looking at
              const msgConvo = newMsg.receiver_id === 'group_all' ? 'group_all' : newMsg.sender_id;
              if (msgConvo !== selectedRef.current) {
                const sender = usersRef.current.find((u: any) => u.id === newMsg.sender_id);
                const senderName = sender?.displayName || sender?.email?.split('@')[0] || 'A teammate';
                const convoName = newMsg.receiver_id === 'group_all' ? ' (Hume Freight Channel)' : '';
                toast.info(`New message from ${senderName}${convoName}`);
              }
            }
          }
        } else if (change.type === 'removed') {
           setMessages(prev => prev.filter(m => m.id !== newMsg.id));
        }
      });
    }, (error) => {
      console.error('Error fetching Firebase messages:', error);
      const code = (error as any)?.code || 'unknown';
      setMessagesError(code === 'permission-denied'
        ? 'permission-denied — the deployed Firestore rules are blocking team chat. From the project folder run: firebase deploy --only firestore:rules, then refresh this page.'
        : `${code} — ${(error as any)?.message || 'could not load team messages'}`);
    });

    return () => {
      unsubMessages();
    };
  }, [user]);

  // Open conversation requested via ?userId= query parameter (e.g. from notification click)
  useEffect(() => {
    const targetUserId = searchParams.get('userId');
    if (targetUserId) {
      setSelectedUserId(targetUserId);
    }
  }, [searchParams]);

  // Read Receipts: Mark messages and bell notifications as read when viewing the chat
  useEffect(() => {
    if (!selectedUserId || !user?.uid) return;
    const activeUrl = `/teams?userId=${encodeURIComponent(selectedUserId)}`;
    try { sessionStorage.setItem('crm_active_chat_url', activeUrl); } catch {}
    void markNotificationsByActionUrl(activeUrl);

    if (selectedUserId !== 'group_all') {
      const unreadMessages = messages.filter(m => m.sender_id === selectedUserId && m.receiver_id === user.uid && m.status !== 'read');
      if (unreadMessages.length > 0) {
        const batch = writeBatch(db);
        unreadMessages.forEach(m => {
          batch.update(doc(db, 'team_messages', m.id), { status: 'read' });
        });
        batch.commit().catch(error => {
          console.error('Failed to mark messages as read', error);
        });
      }
    }

    return () => {
      try { sessionStorage.removeItem('crm_active_chat_url'); } catch {}
    };
  }, [selectedUserId, messages, user, markNotificationsByActionUrl]);

  // Scroll to bottom on new message
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedUserId]);

  // Call duration timer
  useEffect(() => {
    let timer: ReturnType<typeof setInterval>;
    if (activeCallLog && inCall) {
      timer = setInterval(() => {
        setCallDuration(prev => prev + 1);
      }, 1000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [activeCallLog, inCall]);


  // ── Computed ─────────────────────────────────────────────────────────────
  
  const selectedUser = useMemo(() => {
    if (selectedUserId === 'group_all') {
      return { id: 'group_all', displayName: 'Hume Freight Channel', email: 'All Members' };
    }
    return users.find(u => u.id === selectedUserId) || null;
  }, [users, selectedUserId]);

  const filteredUsers = useMemo(() => {
    return users.filter(u => 
      (u.displayName || u.email || '').toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [users, searchQuery]);

  const activeChatMessages = useMemo(() => {
    if (!selectedUserId) return [];
    if (selectedUserId === 'group_all') {
      return messages.filter(m => m.receiver_id === 'group_all');
    }
    return messages.filter(m => 
      m.type !== 'webrtc_signal' &&
      ((m.sender_id === user?.uid && m.receiver_id === selectedUserId) ||
      (m.sender_id === selectedUserId && m.receiver_id === user?.uid))
    );
  }, [messages, selectedUserId, user]);

  const activeWallpaperClass = useMemo(() => {
    return WALLPAPERS.find(w => w.id === wallpaper)?.class || WALLPAPERS[0].class;
  }, [wallpaper]);

  // Who is currently typing in the open conversation (via presence docs)
  const activeTypers = useMemo(() => {
    if (!selectedUserId) return [];
    const now = Date.now();
    return Object.entries(presenceData)
      .filter(([uid, p]: [string, any]) =>
        uid !== user?.uid &&
        p.typingIn === selectedUserId &&
        p.typingAt?.toDate &&
        (now - p.typingAt.toDate().getTime()) < 5000
      )
      .map(([uid, p]: [string, any]) => ({
        id: uid,
        displayName: p.displayName || users.find(u => u.id === uid)?.displayName || 'Someone',
      }));
  }, [presenceData, selectedUserId, users, user]);

  // How many teammates are online right now
  const onlineCount = useMemo(() => {
    const now = Date.now();
    return Object.values(presenceData).filter((p: any) => {
      const hb = p.heartbeatAt?.toDate?.();
      return hb && (now - hb.getTime()) < 45000 && p.status !== 'offline';
    }).length;
  }, [presenceData]);

  // ── Unread tracking (per-conversation last-read watermark in localStorage) ──
  const getLastRead = (convoId: string): number => {
    try {
      return new Date(localStorage.getItem(`team_last_read_${convoId}`) || 0).getTime();
    } catch { return 0; }
  };

  // Mark the open conversation as read whenever its messages update
  useEffect(() => {
    if (!selectedUserId || !user?.uid) return;
    try { localStorage.setItem(`team_last_read_${selectedUserId}`, new Date().toISOString()); } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedUserId, messages.length, user]);

  const unreadFor = (convoId: string): number => {
    if (!user?.uid) return 0;
    const lastRead = getLastRead(convoId);
    return messages.filter((m: any) => {
      if (m.sender_id === user.uid || !['text', 'image', 'file'].includes(m.type)) return false;
      const inConvo = convoId === 'group_all'
        ? m.receiver_id === 'group_all'
        : ((m.sender_id === convoId && m.receiver_id === user.uid));
      if (!inConvo) return false;
      return new Date(m.created_at).getTime() > lastRead;
    }).length;
  };

  const totalUnread = useMemo(() => {
    let n = unreadFor('group_all');
    users.forEach((u: any) => { n += unreadFor(u.id); });
    return n;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, users, user]);

  // Browser tab badge
  useEffect(() => {
    document.title = totalUnread > 0 ? `(${totalUnread}) Team Chat` : 'Team Chat';
    return () => { document.title = 'UweGrow CRM'; };
  }, [totalUnread]);

  const getUserPresence = (uid: string) => {
    const p = presenceData[uid];
    if (!p) return { status: 'offline', text: 'Offline', color: 'bg-slate-500' };

    // If heartbeat is older than 45 seconds, consider offline
    const lastHeartbeat = p.heartbeatAt?.toDate?.() || new Date(0);
    const isStale = (new Date().getTime() - lastHeartbeat.getTime()) > 45000;

    if (isStale || p.status === 'offline') {
       const lastSeenStr = p.lastSeen?.toDate?.() 
         ? `Last seen ${p.lastSeen.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
         : 'Offline';
       return { status: 'offline', text: lastSeenStr, color: 'bg-slate-500' };
    }

    if (p.status === 'away') {
       return { status: 'away', text: 'Away', color: 'bg-amber-400' };
    }

    return { status: 'online', text: 'Online', color: 'bg-emerald-500' };
  };

  const incomingCaller = useMemo(() => {
    if (!incomingCall) return null;
    return users.find(u => u.id === incomingCall.senderId) || null;
  }, [incomingCall, users]);

  // ── Actions ──────────────────────────────────────────────────────────────

  const changeWallpaper = (id: string) => {
    setWallpaper(id);
    localStorage.setItem('chat_wallpaper', id);
    setShowWallpapers(false);
  };

  // Typing indicator: advertise via my presence doc (no new collection / rules needed)
  const handleTyping = () => {
    if (!user?.uid || !selectedUserId) return;
    const now = Date.now();
    if (now - typingThrottle.current < 2000) return;
    typingThrottle.current = now;
    setDoc(doc(db, 'presence', user.uid), {
      typingIn: selectedUserId,
      typingAt: serverTimestamp(),
    }, { merge: true }).catch(() => {});
  };

  const clearTyping = () => {
    if (!user?.uid) return;
    setDoc(doc(db, 'presence', user.uid), { typingIn: null }, { merge: true }).catch(() => {});
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMessage.trim() || !selectedUserId || !user?.uid) return;

    const textToSend = newMessage;
    setNewMessage('');
    setSending(true);
    clearTyping();
    setShowEmoji(false);

    try {
      const msgRef = await addDoc(collection(db, 'team_messages'), {
        sender_id: user.uid,
        receiver_id: selectedUserId,
        text: textToSend,
        type: 'text',
        status: 'sent',
        created_at: new Date().toISOString()
      });
      playSound('messageSent');
      if (selectedUserId !== 'group_all' && selectedUserId !== user.uid) {
        const senderName = user.displayName || user.email?.split('@')[0] || 'A teammate';
        void addDoc(collection(db, 'notifications'), {
          userId: selectedUserId,
          title: `New message from ${senderName}`,
          body: textToSend,
          type: 'team_message',
          status: 'unread',
          timestamp: new Date().toISOString(),
          actionUrl: `/teams?userId=${encodeURIComponent(user.uid)}`,
          externalId: `team_${msgRef.id}`
        }).catch(() => {});
      }
    } catch (err: any) {
      console.error(err);
      toast.error(`Failed to send message${err?.code ? ` (${err.code})` : ''}`);
      setNewMessage(textToSend);
    } finally {
      setSending(false);
    }
  };

  const handleStartCall = async (type: 'video' | 'voice') => {
    if (!selectedUserId || !user?.uid) return;
    
    // Set Call State
    setCallType(type);
    setIsCallInitiator(true);
    setCallTarget(selectedUser);
    
    setActiveCallLog({
      id: Date.now().toString(),
      subject: `Call with ${selectedUser?.displayName || selectedUser?.email || 'Team Member'}`,
      startTime: new Date().toISOString()
    });

    setInCall(true);

    // Drop a call invite message in the chat via Firebase
    try {
      const docRef = await addDoc(collection(db, 'team_messages'), {
        sender_id: user.uid,
        receiver_id: selectedUserId,
        type: type === 'video' ? 'video_call' : 'voice_call',
        text: `Started a ${type} call`,
        status: 'sent',
        created_at: new Date().toISOString()
      });
      
      setJitsiRoomName(docRef.id);
      setInCall(true);
    } catch (err) {
      console.error('Failed to send call invite', err);
    }
  };

  const handleAcceptCall = () => {
    if (!incomingCall) return;
    stopSound('ringtone');
    
    const caller = users.find(u => u.id === incomingCall.senderId);
    if (!caller) return;

    setCallType(incomingCall.isVideo ? 'video' : 'voice');
    setIsCallInitiator(false);
    setCallTarget(caller);
    
    setActiveCallLog({
      id: Date.now().toString(),
      subject: `Joined call with ${caller.displayName || caller.email || 'Team Member'}`,
      startTime: new Date().toISOString()
    });

    setJitsiRoomName(incomingCall.messageId);
    setInCall(true);
    setIncomingCall(null);
    setSelectedUserId(caller.id); // Auto switch to their chat
  };

  const handleDeclineCall = async () => {
    stopSound('ringtone');
    // Tell the caller to stop waiting — otherwise they sit in the Jitsi room alone
    if (incomingCall && user?.uid) {
      try {
        await addDoc(collection(db, 'team_messages'), {
          sender_id: user.uid,
          receiver_id: incomingCall.senderId,
          type: 'webrtc_signal',
          text: JSON.stringify({ type: 'end-call', reason: 'declined' }),
          status: 'sent',
          created_at: new Date().toISOString()
        });
      } catch (e) {
        console.error('Failed to send decline signal', e);
      }
    }
    setIncomingCall(null);
  };

  const handleEndCall = () => {
    setInCall(false);
    setJitsiRoomName('');
    setCallTarget(null);
    setShowEndCallNotes(true);
  };

  const saveCallSummary = async () => {
    if (!activeCallLog) return;
    try {
      // Keep activity logs in Firebase for the global CRM activity feed
      await addDoc(collection(db, 'activities'), {
        type: 'meeting_summary',
        subject: activeCallLog.subject,
        durationSeconds: callDuration,
        notes: callNotes,
        userId: user?.uid || '',
        userName: getDisplayName(user),
        timestamp: new Date().toISOString()
      });

      toast.success('Meeting summary saved!');
      setActiveCallLog(null);
      setCallDuration(0);
      setCallNotes('');
      setShowEndCallNotes(false);
    } catch (err: any) {
      console.error(err);
      toast.error('Failed to log summary');
    }
  };

  const formatTime = (isoString: string) => {
    return new Date(isoString).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const formatFileSize = (bytes: number) => {
    if (bytes === undefined || bytes === null) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  // ── Attachments: upload to Firebase Storage, then send as a message ──
  const handleAttachment = async (file: File) => {
    if (!selectedUserId || !user?.uid) return;
    if (file.size > 25 * 1024 * 1024) {
      toast.error('File is too large (max 25 MB)');
      return;
    }
    const isImage = file.type.startsWith('image/');
    const caption = newMessage.trim();
    setUploading(true);
    setUploadProgress(0);
    setNewMessage('');
    clearTyping();
    setShowEmoji(false);
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storageRef = ref(storage, `team_attachments/${selectedUserId}/${Date.now()}_${safeName}`);
      const task = uploadBytesResumable(storageRef, file);
      await new Promise<void>((resolve, reject) => {
        task.on('state_changed',
          (snap) => setUploadProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100)),
          (err) => reject(err),
          () => resolve());
      });
      const url = await getDownloadURL(task.snapshot.ref);
      const msgRef = await addDoc(collection(db, 'team_messages'), {
        sender_id: user.uid,
        receiver_id: selectedUserId,
        text: caption || file.name,
        type: isImage ? 'image' : 'file',
        fileUrl: url,
        fileName: file.name,
        fileSize: file.size,
        status: 'sent',
        created_at: new Date().toISOString(),
      });
      playSound('messageSent');
      if (selectedUserId !== 'group_all' && selectedUserId !== user.uid) {
        const senderName = user.displayName || user.email?.split('@')[0] || 'A teammate';
        void addDoc(collection(db, 'notifications'), {
          userId: selectedUserId,
          title: `New message from ${senderName}`,
          body: caption || `Sent ${isImage ? 'an image' : 'a file'}: ${file.name}`,
          type: 'team_message',
          status: 'unread',
          timestamp: new Date().toISOString(),
          actionUrl: `/teams?userId=${encodeURIComponent(user.uid)}`,
          externalId: `team_${msgRef.id}`
        }).catch(() => {});
      }
    } catch (err: any) {
      console.error('Attachment upload failed', err);
      toast.error(`Couldn't send attachment${err?.code ? ` (${err.code})` : ''}`);
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const formatDayDivider = (isoString: string) => {
    const d = new Date(isoString);
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    const sameDay = (a: Date, b: Date) =>
      a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    if (sameDay(d, today)) return 'Today';
    if (sameDay(d, yesterday)) return 'Yesterday';
    return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  };

  const handleDeleteMessage = async (msgId: string) => {
    try {
      await deleteDoc(doc(db, 'team_messages', msgId));
      toast.success('Message deleted');
    } catch (e) {
      console.error('Failed to delete message', e);
      toast.error('Could not delete message');
    }
  };

  const EMOJIS = ['😀','😄','😉','😍','🤝','👍','👎','🙏','👏','💪','🎉','🔥','✅','❌','⚠️','📌','📞','📧','🚚','📦','💰','📈','📉','🕐','❓','❗','👀','💡','⭐','🏆','🤔','😅','😎','🥳','👋','🤙','💯','🚀','⏰','📝','📋','🔍','💬','🆕','🆒','⬆️','⬇️','➡️'];

  const insertEmoji = (emoji: string) => {
    const ta = textareaRef.current;
    const cur = newMessage;
    if (ta) {
      const start = ta.selectionStart ?? cur.length;
      const end = ta.selectionEnd ?? cur.length;
      const next = cur.slice(0, start) + emoji + cur.slice(end);
      setNewMessage(next);
      requestAnimationFrame(() => {
        ta.focus();
        const pos = start + emoji.length;
        ta.setSelectionRange(pos, pos);
      });
    } else {
      setNewMessage(cur + emoji);
    }
    handleTyping();
  };

  const renderMessageStatus = (msg: any, isMe: boolean) => {
    if (msg.sender_id !== user?.uid || selectedUserId === 'group_all') return null;
    if (msg.type === 'video_call' || msg.type === 'voice_call') return null;

    if (msg.status === 'read') {
      return <CheckCheck size={14} className={`${isMe ? 'text-blue-300' : 'text-blue-400'} ml-1 inline-block`} />;
    }
    return <Check size={14} className={`${isMe ? 'text-indigo-200' : 'text-slate-400'} ml-1 inline-block`} />;
  };

  return (
    <div className="flex-1 flex flex-col relative overflow-hidden bg-[#0a0a0a]" style={{ height: 'calc(100vh - 58px)' }}>
      <div className="flex-1 flex relative overflow-hidden">
      
      {/* ── WebRTC Engine (Full Screen Overlay) ── */}
      {inCall && callTarget && user && jitsiRoomName && (
        <div className="absolute inset-0 z-50 bg-black flex flex-col">
          <JitsiMeeting
            domain="jitsi.riot.im"
            spinner={JitsiSpinner}
            roomName={`UweGrow-TeamCall-${jitsiRoomName}`}
            configOverwrite={{
                toolbarButtons: [
                    'camera', 'chat', 'desktop', 'download',
                    'fullscreen', 'hangup', 'microphone',
                    'mute-everyone', 'mute-video-everyone', 'participants-pane', 'profile',
                    'raisehand', 'security', 'select-background', 'settings',
                    'shareaudio', 'sharevideo', 'sharedvideo', 'shortcuts', 'stats',
                    'tileview', 'toggle-camera', 'videoquality'
                ],
                startWithAudioMuted: false,
                startWithVideoMuted: callType === 'voice',
                prejoinPageEnabled: false,
            }}
            interfaceConfigOverwrite={{
                SHOW_JITSI_WATERMARK: false,
                SHOW_WATERMARK_FOR_GUESTS: false,
                SHOW_BRAND_WATERMARK: false,
                DEFAULT_LOGO_URL: '',
                DEFAULT_WELCOME_PAGE_LOGO_URL: '',
            }}
            userInfo={{
                displayName: getDisplayName(user)
            }}
            onApiReady={(externalApi: any) => {
                externalApi.addListener('videoConferenceLeft', handleEndCall);
            }}
            getIFrameRef={(iframeRef: any) => { 
                iframeRef.style.height = '100%'; 
                iframeRef.style.width = '100%'; 
                iframeRef.style.border = 'none';
            }}
          />
        </div>
      )}

      {/* ── Group Meeting (Jitsi Iframe) ── */}
      {groupCallActive && selectedUserId === 'group_all' && (
        <div className="absolute inset-0 z-50 bg-black flex flex-col">
          <JitsiMeeting
            domain="jitsi.riot.im"
            spinner={JitsiSpinner}
            roomName="UweGrow-Company-Group-Meeting-9821"
            configOverwrite={{
                toolbarButtons: [
                    'camera', 'chat', 'desktop', 'download',
                    'fullscreen', 'hangup', 'microphone',
                    'mute-everyone', 'mute-video-everyone', 'participants-pane', 'profile',
                    'raisehand', 'security', 'select-background', 'settings',
                    'shareaudio', 'sharevideo', 'sharedvideo', 'shortcuts', 'stats',
                    'tileview', 'toggle-camera', 'videoquality'
                ],
                startWithAudioMuted: false,
                startWithVideoMuted: false,
                prejoinPageEnabled: false,
            }}
            interfaceConfigOverwrite={{
                SHOW_JITSI_WATERMARK: false,
                SHOW_WATERMARK_FOR_GUESTS: false,
                SHOW_BRAND_WATERMARK: false,
                DEFAULT_LOGO_URL: '',
                DEFAULT_WELCOME_PAGE_LOGO_URL: '',
            }}
            userInfo={{
                displayName: getDisplayName(user)
            }}
            onApiReady={(externalApi: any) => {
                // When we successfully join the meeting, add our UID to Firebase
                externalApi.addListener('videoConferenceJoined', async () => {
                   if (user?.uid) {
                     await setDoc(doc(db, 'active_meetings', 'company_general'), {
                       participants: arrayUnion(user.uid)
                     }, { merge: true });
                   }
                });

                externalApi.addListener('videoConferenceLeft', async () => {
                   if (user?.uid) {
                     await setDoc(doc(db, 'active_meetings', 'company_general'), {
                       participants: arrayRemove(user.uid)
                     }, { merge: true });
                   }
                   setGroupCallActive(false);
                });
            }}
            getIFrameRef={(iframeRef: any) => { 
                iframeRef.style.height = '100%'; 
                iframeRef.style.width = '100%'; 
                iframeRef.style.border = 'none';
            }}
          />
        </div>
      )}

      {/* ── Incoming Call Modal Overlay ── */}
      {incomingCall && incomingCaller && !inCall && (
        <div className="absolute inset-0 z-[100] bg-black/80 backdrop-blur-md flex items-center justify-center animate-in fade-in duration-300">
          <div className="bg-slate-900 border border-white/10 rounded-3xl p-8 max-w-sm w-full shadow-2xl flex flex-col items-center text-center animate-in zoom-in-95 duration-500">
            <div className="w-24 h-24 rounded-full bg-indigo-500/20 flex items-center justify-center mb-6 animate-pulse shadow-[0_0_30px_rgba(99,102,241,0.3)]">
              {incomingCall.isVideo ? (
                <Video size={40} className="text-indigo-400" />
              ) : (
                <Phone size={40} className="text-indigo-400" />
              )}
            </div>
            <h2 className="text-2xl font-bold text-white mb-1">
              {incomingCaller.displayName || incomingCaller.email}
            </h2>
            <p className="text-slate-400 mb-8 font-medium">
              Incoming {incomingCall.isVideo ? 'Video' : 'Voice'} Call...
            </p>
            
            <div className="flex gap-6 w-full justify-center">
              <button 
                onClick={handleDeclineCall}
                className="w-16 h-16 rounded-full bg-red-500/10 hover:bg-red-500 text-red-500 hover:text-white flex items-center justify-center transition-all"
              >
                <PhoneOff size={28} />
              </button>
              <button 
                onClick={handleAcceptCall}
                className="w-16 h-16 rounded-full bg-emerald-500 hover:bg-emerald-400 text-white flex items-center justify-center transition-all shadow-lg shadow-emerald-500/20 animate-bounce"
              >
                <Phone size={28} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── End Call Notes Modal ── */}
      {showEndCallNotes && !inCall && (
        <div className="absolute inset-0 z-[90] bg-black/60 backdrop-blur-sm flex items-center justify-center animate-in fade-in">
          <div className="bg-[#1A2235] border border-white/10 rounded-2xl p-6 max-w-md w-full shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 rounded-full bg-indigo-500/20 flex items-center justify-center">
                <FileText className="text-indigo-400" size={20} />
              </div>
              <div>
                <h3 className="text-lg font-bold text-white">Log Call Details</h3>
                <p className="text-sm text-slate-400">Duration: {Math.floor(callDuration / 60)}m {callDuration % 60}s</p>
              </div>
            </div>
            
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Meeting Notes</label>
                <textarea
                  value={callNotes}
                  onChange={e => setCallNotes(e.target.value)}
                  placeholder="What was discussed?"
                  className="w-full bg-[#0F1423] border border-white/10 rounded-xl p-3 text-white focus:ring-2 focus:ring-indigo-500/50 focus:border-transparent transition-all min-h-[120px]"
                />
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => setShowEndCallNotes(false)}
                  className="flex-1 px-4 py-2 bg-white/5 hover:bg-white/10 text-white rounded-xl text-sm font-bold transition-colors"
                >
                  Skip
                </button>
                <button
                  onClick={saveCallSummary}
                  className="flex-1 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-sm font-bold transition-colors shadow-lg shadow-indigo-500/20"
                >
                  Save Log
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main CRM Interface Layout */}
      <div className="w-80 bg-[#0F1423] border-r border-white/5 flex flex-col z-20">
        <div className="p-4 border-b border-white/5">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/20 flex items-center justify-center">
              <MessageSquare size={18} className="text-indigo-400" />
            </div>
            <h2 className="text-lg font-bold text-white">Team Chat</h2>
          </div>
          
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
            <input
              type="text"
              placeholder="Search team..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full bg-[#1A2235] border-none text-slate-200 text-sm rounded-xl pl-9 pr-4 py-2.5 focus:ring-1 focus:ring-indigo-500/50"
            />
          </div>
        </div>

        {/* User List */}
        <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-1">
          {/* Group Chat Header Item */}
          <button
            onClick={() => setSelectedUserId('group_all')}
            className={`w-full flex items-center gap-3 p-3 rounded-2xl text-left transition-all group mb-2 ${
              selectedUserId === 'group_all'
                ? 'bg-indigo-600/10 border border-indigo-500/20 shadow-[inset_0_1px_1px_rgba(255,255,255,0.05)]'
                : 'hover:bg-[#1A2235] border border-transparent'
            }`}
          >
            <div className={`w-11 h-11 rounded-full font-bold text-sm flex items-center justify-center flex-shrink-0 border transition-colors ${
              selectedUserId === 'group_all' ? 'bg-indigo-600 text-white border-indigo-500' : 'bg-gradient-to-tr from-orange-500 to-indigo-500 text-white border-transparent shadow-lg shadow-orange-500/20'
            }`}>
              <MessageSquare size={18} />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex justify-between items-center mb-0.5">
                <p className={`text-sm font-bold truncate ${selectedUserId === 'group_all' ? 'text-indigo-100' : 'text-slate-200'}`}>
                  Hume Freight Channel
                </p>
                {unreadFor('group_all') > 0 && selectedUserId !== 'group_all' && (
                  <span className="bg-indigo-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full min-w-[1.25rem] text-center shadow-lg shadow-indigo-500/20 ml-2 flex-shrink-0">
                    {unreadFor('group_all')}
                  </span>
                )}
              </div>
              {activeMeetingParticipants.length > 0 ? (
                 <p className="text-xs truncate mt-0.5 font-bold text-green-400 animate-pulse flex items-center gap-1.5">
                   <span className="w-1.5 h-1.5 bg-green-500 rounded-full animate-ping block" />
                   Live: {activeMeetingNames}
                 </p>
              ) : (
                 <p className={`text-xs truncate mt-0.5 font-medium ${selectedUserId === 'group_all' ? 'text-indigo-300/70' : 'text-slate-500'}`}>
                   Global channel
                 </p>
              )}
            </div>
          </button>
          
          <div className="px-3 py-2">
            <p className="text-[10px] font-bold tracking-widest text-slate-500 uppercase">Direct Messages</p>
          </div>

          {filteredUsers.length === 0 ? (
            <div className="text-center py-10 space-y-2">
              <User size={24} className="text-slate-600 mx-auto" />
              <p className="text-sm text-slate-400 font-medium">No teammates found</p>
            </div>
          ) : (
            filteredUsers.map((u) => {
              const isSelected = selectedUserId === u.id;
              
              // Unread badge logic: Count unread messages from this user to me
              const unreadCount = messages.filter(m => m.sender_id === u.id && m.receiver_id === user?.uid && m.status !== 'read').length;

              return (
                <button
                  key={u.id}
                  onClick={() => setSelectedUserId(u.id)}
                  className={`w-full flex items-center gap-3 p-3 rounded-2xl text-left transition-all group ${
                    isSelected 
                      ? 'bg-indigo-600/10 border border-indigo-500/20 shadow-[inset_0_1px_1px_rgba(255,255,255,0.05)]' 
                      : 'hover:bg-[#1A2235] border border-transparent'
                  }`}
                >
                  <div className={`w-11 h-11 rounded-full font-bold text-sm flex items-center justify-center flex-shrink-0 border transition-colors ${
                    isSelected ? 'bg-indigo-600 text-white border-indigo-500' : 'bg-[#1A2235] text-slate-300 border-white/5 group-hover:bg-[#2A3441]'
                  }`}>
                    {(u.displayName || u.email || 'U').charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-center mb-0.5">
                       <p className={`text-sm font-bold truncate ${isSelected ? 'text-indigo-100' : 'text-slate-200'}`}>
                         {u.displayName || u.email?.split('@')[0]}
                       </p>
                       {unreadCount > 0 && (
                         <span className="bg-indigo-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full min-w-[1.25rem] text-center shadow-lg shadow-indigo-500/20">
                           {unreadCount}
                         </span>
                       )}
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className={`w-1.5 h-1.5 rounded-full ${getUserPresence(u.id).color}`} />
                      <p className={`text-xs truncate font-medium ${isSelected ? 'text-indigo-300/70' : 'text-slate-500'}`}>
                        {getUserPresence(u.id).status === 'online' ? u.email : getUserPresence(u.id).text}
                      </p>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Main Chat Area */}
      <div className={`flex-1 flex flex-col relative transition-all duration-500 ${activeWallpaperClass}`}>
        {/* Subtle overlay for the wallpaper */}
        <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px] pointer-events-none" />

        {selectedUser ? (
          <>
            {/* Chat Header */}
            <div className="h-20 bg-[#0F1423]/80 backdrop-blur-xl border-b border-white/5 flex justify-between items-center px-6 relative z-20">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-full bg-gradient-to-tr from-indigo-500 to-purple-500 p-[2px] shadow-lg shadow-indigo-500/20">
                  <div className="w-full h-full bg-[#0F1423] rounded-full flex items-center justify-center font-bold text-slate-200">
                    {selectedUser.id === 'group_all' ? <MessageSquare size={18} /> : (selectedUser.displayName || selectedUser.email || 'U').charAt(0).toUpperCase()}
                  </div>
                </div>
                <div>
                  <h3 className="text-lg font-bold text-white tracking-tight">
                    {selectedUser.displayName || selectedUser.email?.split('@')[0]}
                  </h3>
                  {selectedUserId !== 'group_all' ? (
                    <div className="flex items-center gap-2">
                      <span className={`flex h-2 w-2 relative ${getUserPresence(selectedUserId || '').status === 'online' ? 'animate-pulse' : ''}`}>
                        <span className={`relative inline-flex rounded-full h-2 w-2 ${getUserPresence(selectedUserId || '').color}`}></span>
                      </span>
                      <p className={`text-xs font-medium tracking-wide ${getUserPresence(selectedUserId || '').status === 'online' ? 'text-emerald-400' : 'text-slate-400'}`}>
                        {getUserPresence(selectedUserId || '').text}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-indigo-300 font-medium tracking-wide">
                      Company Wide Channel
                      <span className="text-slate-500"> · </span>
                      <span className="text-emerald-400">{onlineCount} online</span>
                    </p>
                  )}
                </div>
              </div>
              
              <div className="flex items-center gap-3">
                {/* Wallpaper Selector */}
                <div className="relative">
                  <button
                    onClick={() => setShowWallpapers(!showWallpapers)}
                    className="p-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 transition-colors border border-white/5"
                    title="Change Wallpaper"
                  >
                    <ImageIcon size={18} />
                  </button>
                  {showWallpapers && (
                    <div className="absolute right-0 top-full mt-2 w-48 bg-slate-900 border border-white/10 rounded-2xl p-2 shadow-2xl z-50">
                      <div className="text-xs font-bold text-slate-500 uppercase tracking-widest px-2 pb-2 pt-1 border-b border-white/5 mb-2">Wallpaper</div>
                      {WALLPAPERS.map(w => (
                        <button
                          key={w.id}
                          onClick={() => changeWallpaper(w.id)}
                          className={`w-full text-left px-3 py-2 text-sm font-medium rounded-xl transition-all ${
                            wallpaper === w.id ? 'bg-indigo-600 text-white' : 'hover:bg-white/5 text-slate-300'
                          }`}
                        >
                          {w.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {selectedUserId !== 'group_all' ? (
                  <>
                    <button 
                      onClick={() => handleStartCall('voice')}
                      className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 font-bold text-sm transition-colors border border-white/5 flex items-center gap-2"
                    >
                      <Phone size={14} className="text-slate-400" />
                      Voice
                    </button>
                    <button 
                      onClick={() => handleStartCall('video')}
                      className="px-4 py-2.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 font-bold text-sm transition-colors border border-indigo-500/20 flex items-center gap-2"
                    >
                      <Video size={14} />
                      Video
                    </button>
                  </>
                ) : (
                  <div className="flex items-center gap-3">
                    {activeMeetingParticipants.length > 0 && (
                      <div className="flex items-center gap-2 bg-green-500/20 text-green-400 px-3 py-1.5 rounded-lg text-sm font-bold animate-pulse">
                        <div className="w-2 h-2 bg-green-500 rounded-full animate-ping" />
                        Meeting in Progress ({activeMeetingParticipants.length} inside)
                      </div>
                    )}
                    <button 
                      onClick={async () => {
                        setGroupCallActive(true);
                        
                        // Instant database registration
                        if (user?.uid) {
                          await setDoc(doc(db, 'active_meetings', 'company_general'), {
                            participants: arrayUnion(user.uid)
                          }, { merge: true });
                        }

                        // Auto-invite broadcast
                        try {
                          await addDoc(collection(db, 'team_messages'), {
                            sender_id: user?.uid,
                            receiver_id: 'group_all',
                            text: "🔊 I've started the Company Video Meeting. Click 'Join Now' to hop in!",
                            type: 'text',
                            status: 'sent',
                            created_at: new Date().toISOString()
                          });
                        } catch (e) {
                          console.error('Failed to send auto invite', e);
                        }
                      }}
                      className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-sm transition-colors shadow-lg shadow-indigo-600/20 flex items-center gap-2"
                    >
                      <Video size={14} />
                      {activeMeetingParticipants.length > 0 ? 'Join Now' : 'Join Meeting'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Messages List */}
            <div className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-6 relative z-10">
              {messagesError && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-2xl p-4 text-sm text-red-200 backdrop-blur-md">
                  <p className="font-bold mb-1">Team chat couldn't load messages</p>
                  <p className="text-red-200/80 break-words leading-relaxed">{messagesError}</p>
                </div>
              )}
              {activeChatMessages.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-center opacity-50 space-y-3">
                  <div className="w-16 h-16 rounded-3xl bg-white/5 border border-white/10 flex items-center justify-center backdrop-blur-md">
                    <MessageSquare size={24} className="text-slate-400" />
                  </div>
                  <p className="text-sm font-bold text-slate-400 drop-shadow-md">Say hello to {selectedUser.displayName || 'your teammate'}</p>
                </div>
              ) : (
                activeChatMessages.map((msg, idx) => {
                  const isMe = msg.sender_id === user?.uid;
                  const isCall = msg.type === 'video_call' || msg.type === 'voice_call';

                  // For group chat, we might want to know WHO sent the message.
                  const sender = users.find(u => u.id === msg.sender_id);
                  const senderName = isMe ? 'You' : (sender?.displayName || sender?.email?.split('@')[0] || 'A teammate');

                  // Day divider when the date changes from the previous message
                  const prev = activeChatMessages[idx - 1];
                  const showDay = !prev || formatDayDivider(prev.created_at) !== formatDayDivider(msg.created_at);

                  return (
                    <Fragment key={msg.id}>
                      {showDay && (
                        <div className="flex justify-center -my-2">
                          <span className="text-[10px] font-bold text-slate-400 bg-white/5 border border-white/10 rounded-full px-3 py-1 backdrop-blur-md shadow">
                            {formatDayDivider(msg.created_at)}
                          </span>
                        </div>
                      )}
                    <div className={`flex ${isMe ? 'justify-end' : 'justify-start'} group`}>
                      <div className={`max-w-[70%] relative ${isMe ? 'items-end' : 'items-start'} flex flex-col`}>
                        {/* In group chat, show sender name above their message if it's not from us */}
                        {!isMe && selectedUserId === 'group_all' && (
                          <span className="text-[10px] font-bold text-indigo-300 mb-1 ml-1 drop-shadow-md">{senderName}</span>
                        )}
                        <div
                          className={`p-4 text-sm shadow-xl backdrop-blur-md border ${
                            isMe
                              ? 'bg-indigo-600/90 text-white rounded-2xl rounded-tr-sm border-indigo-500/50'
                              : 'bg-slate-900/80 text-slate-200 rounded-2xl rounded-tl-sm border-white/10'
                          }`}
                        >
                          {isCall ? (
                            <div className="space-y-3 min-w-[200px]">
                              <div className="flex items-center gap-2 text-slate-300">
                                <div className={`w-8 h-8 rounded-full flex items-center justify-center ${isMe ? 'bg-white/20' : 'bg-indigo-500/20 text-indigo-400'}`}>
                                  {msg.type === 'video_call' ? <Video size={14} /> : <Phone size={14} />}
                                </div>
                                <span className="font-bold italic text-white">{isMe ? `You started a ${msg.type === 'video_call' ? 'Video' : 'Voice'} Call` : `${senderName} called you`}</span>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-col">
                              {(msg.type === 'image' && msg.fileUrl) ? (
                                <div className="mb-1">
                                  <a href={msg.fileUrl} target="_blank" rel="noopener noreferrer">
                                    <img
                                      src={msg.fileUrl}
                                      alt={msg.fileName || 'attachment'}
                                      className="rounded-xl max-w-[260px] max-h-[220px] object-cover cursor-pointer hover:opacity-95 transition-opacity"
                                    />
                                  </a>
                                  {msg.text && msg.text !== msg.fileName && (
                                    <p className="leading-relaxed font-sans whitespace-pre-wrap mt-2">{msg.text}</p>
                                  )}
                                </div>
                              ) : (msg.type === 'file' && msg.fileUrl) ? (
                                <a
                                  href={msg.fileUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center gap-3 min-w-[220px] p-1 rounded-xl hover:bg-white/5 transition-colors"
                                >
                                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${isMe ? 'bg-white/20' : 'bg-indigo-500/20'}`}>
                                    <FileText size={18} className={isMe ? 'text-white' : 'text-indigo-400'} />
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <p className="font-bold text-[13px] truncate">{msg.fileName || 'File'}</p>
                                    <p className={`text-[11px] ${isMe ? 'text-indigo-200' : 'text-slate-400'}`}>{formatFileSize(msg.fileSize)}</p>
                                  </div>
                                  <Download size={16} className={isMe ? 'text-indigo-100' : 'text-slate-400'} />
                                </a>
                              ) : (
                                <p className="leading-relaxed font-sans whitespace-pre-wrap">{msg.text}</p>
                              )}
                              <div className={`flex items-center justify-end text-[10px] mt-1.5 font-medium ${isMe ? 'text-indigo-200' : 'text-slate-400'}`}>
                                {formatTime(msg.created_at)}
                                {renderMessageStatus(msg, isMe)}
                                {isMe && (msg.type === 'text' || msg.type === 'image' || msg.type === 'file') && (
                                  <button
                                    onClick={() => handleDeleteMessage(msg.id)}
                                    title="Delete message"
                                    className="ml-1 opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded hover:bg-white/10 hover:text-red-300"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                    </Fragment>
                  );
                })
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Chat Input */}
            <div className="p-4 bg-[#0F1423]/80 backdrop-blur-xl border-t border-white/5 z-20">
              {activeTypers.length > 0 && (
                <div className="max-w-4xl mx-auto px-1 pb-2 text-xs text-indigo-300 font-medium animate-pulse">
                  {activeTypers.map(t => t.displayName).join(', ')} {activeTypers.length === 1 ? 'is' : 'are'} typing…
                </div>
              )}
              {uploading && (
                <div className="max-w-4xl mx-auto px-1 pb-2">
                  <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                    <div className="h-full bg-indigo-500 rounded-full transition-all" style={{ width: `${uploadProgress}%` }} />
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 font-medium">Uploading attachment… {uploadProgress}%</p>
                </div>
              )}
              <form onSubmit={handleSendMessage} className="flex items-end gap-3 max-w-4xl mx-auto">
                <div className="flex-1 bg-[#1A2235] border border-white/10 rounded-2xl overflow-hidden focus-within:border-indigo-500/50 focus-within:ring-1 focus-within:ring-indigo-500/50 transition-all shadow-inner relative">
                  <textarea
                    ref={textareaRef}
                    value={newMessage}
                    onChange={e => { setNewMessage(e.target.value); handleTyping(); }}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSendMessage(e);
                      }
                    }}
                    placeholder={`Message ${selectedUser.displayName || 'teammate'}...`}
                    disabled={sending}
                    className="w-full max-h-32 min-h-[52px] bg-transparent text-slate-100 pl-4 pr-20 py-3.5 text-sm font-medium focus:outline-none resize-y placeholder:text-slate-500"
                    rows={1}
                  />
                  <div className="absolute right-2 bottom-2.5 flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      title="Attach a file or image"
                      disabled={uploading}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-300 hover:bg-white/5 transition-colors disabled:opacity-50"
                    >
                      {uploading ? <Loader2 size={18} className="animate-spin" /> : <Paperclip size={18} />}
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleAttachment(f);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowEmoji(v => !v)}
                      title="Insert emoji"
                      className="p-1.5 rounded-lg text-slate-500 hover:text-amber-300 hover:bg-white/5 transition-colors"
                    >
                      <Smile size={18} />
                    </button>
                    {showEmoji && (
                      <div className="absolute right-0 bottom-full mb-2 w-64 bg-slate-900 border border-white/10 rounded-2xl p-3 shadow-2xl z-50">
                        <div className="grid grid-cols-8 gap-0.5">
                          {EMOJIS.map(em => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => insertEmoji(em)}
                              className="text-xl p-1 rounded-lg hover:bg-white/10 transition-colors"
                            >
                              {em}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={!newMessage.trim() || sending}
                  className="w-[52px] h-[52px] bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-500 text-white rounded-2xl transition-all shadow-lg shadow-indigo-600/20 cursor-pointer flex items-center justify-center flex-shrink-0 active:scale-95"
                >
                  {sending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} className="ml-1" />}
                </button>
              </form>
              <p className="text-center text-[10px] text-slate-500 font-semibold mt-3 uppercase tracking-widest drop-shadow-md">
                Press <kbd className="font-mono bg-white/5 px-1 rounded border border-white/10">Enter</kbd> to send, <kbd className="font-mono bg-white/5 px-1 rounded border border-white/10">Shift + Enter</kbd> for new line
              </p>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center relative z-10">
            <div className="w-24 h-24 bg-gradient-to-br from-indigo-500/10 to-purple-500/10 rounded-[2rem] border border-white/5 flex items-center justify-center mb-6 shadow-2xl relative overflow-hidden">
              <div className="absolute inset-0 bg-white/5 rounded-[2rem] backdrop-blur-3xl" />
              <div className="w-12 h-12 bg-white/10 rounded-2xl flex items-center justify-center relative z-10 shadow-inner">
                <Lock size={20} className="text-indigo-300" />
              </div>
            </div>
            <h3 className="text-2xl font-bold text-white tracking-tight mb-2 drop-shadow-md">Team Communications</h3>
            <p className="text-sm text-slate-300 max-w-md font-medium leading-relaxed drop-shadow-md">
              Select a team member from the sidebar to start a true Peer-to-Peer encrypted video call, or chat with the whole company.
            </p>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
