import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  MessageSquare, Send, Search, Lock, User, Loader2,
  AlertCircle, Plus, X, RefreshCw, Smartphone, LogOut, Users, FileText,
  Image as ImageIcon, Maximize2, Download, Video, ExternalLink
} from 'lucide-react';
import { db, collection, query, where, onSnapshot, doc, setDoc, auth } from '../lib/firebase';
import { apiFetch } from '../lib/api';
import { getBackendUrl } from '../lib/backendUrl';
import { toast } from '../lib/toast';
import { useAuth } from '../contexts/AuthContext';
import { Link } from 'react-router-dom';

interface WhatsAppMessage {
  id: string;
  phoneNumber: string;
  contactName: string;
  direction: 'inbound' | 'outbound';
  timestamp: string;
  text: string;
  type?: string;
  mediaUrl?: string | null;
  mimetype?: string | null;
  status: string;
}

interface ChatListItem {
  id: string;
  phoneNumber: string;
  contactName: string;
  lastMessage: string;
  timestamp: string;
  isGroup?: boolean;
  profilePic?: string | null;
  unreadCount?: number;
}

export default function WhatsAppHub() {
  const { user } = useAuth();
  const [isConnected, setIsConnected] = useState(() => {
    return localStorage.getItem('wa_connected') !== 'false';
  });
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [whatsappStatus, setWhatsappStatus] = useState<string>('');
  const [isInitializing, setIsInitializing] = useState(false);

  // Chat interface states
  const [allMessages, setAllMessages] = useState<WhatsAppMessage[]>([]);
  const [crmContacts, setCrmContacts] = useState<any[]>([]);
  const [selectedChat, setSelectedChat] = useState<string | null>(() => {
    return localStorage.getItem('wa_selected_chat') || null;
  });
  const [newMessage, setNewMessage] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [newChatSearch, setNewChatSearch] = useState('');
  const [engineChats, setEngineChats] = useState<any[]>([]);
  const [loadingChats, setLoadingChats] = useState(true);
  const [engineMessages, setEngineMessages] = useState<Record<string, WhatsAppMessage[]>>({});
  const [waContacts, setWaContacts] = useState<any[]>([]);
  const [customPhone, setCustomPhone] = useState('');
  const [loadingMessages, setLoadingMessages] = useState(false);

  // Media preview lightbox state (images, videos, and profile pics)
  const [previewMedia, setPreviewMedia] = useState<{ url: string; type: 'image' | 'video' | 'avatar'; label?: string } | null>(null);
  const [imgErrorMap, setImgErrorMap] = useState<Record<string, boolean>>({});

  // Track which chats have been opened (client-side unread clearing)
  const [readChatIds, setReadChatIds] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem('wa_read_chats') || '[]')); }
    catch { return new Set(); }
  });

  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const messageContainerRef = useRef<HTMLDivElement>(null);

  const cleanPhoneStr = (p: string) => (p || '').replace(/[^\d]/g, '');

  // ─── Persist selected chat + mark as read ────────────────────────────────────
  useEffect(() => {
    if (selectedChat) {
      localStorage.setItem('wa_selected_chat', selectedChat);
      // Mark as read client-side (OpenWA has no server mark-as-seen API)
      setReadChatIds(prev => {
        const next = new Set(prev);
        next.add(selectedChat);
        // Persist so read state survives page refresh
        try { localStorage.setItem('wa_read_chats', JSON.stringify([...next])); } catch {}
        return next;
      });
    }
  }, [selectedChat]);

  // ─── Escape key closes lightbox ───────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewMedia(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ─── 1. Fetch Status (poll every 5s — status changes rarely) ─────────────────
  // ─── 1. Fetch Status ──────────────────────────────────────────────────────────
  const fetchStatus = useCallback(async () => {
    try {
      const res = await apiFetch(`${getBackendUrl()}/api/whatsapp/status`);
      if (res.ok) {
        const data = await res.json();
        const active = Boolean(data.connected || data.status === 'READY' || data.status === 'AUTHENTICATED');
        setIsConnected(active);
        localStorage.setItem('wa_connected', active ? 'true' : 'false');
        setWhatsappStatus(data.status || '');

        if (active) {
          setQrCode(null);
          setIsInitializing(false);
        } else if (data.qrCode) {
          setQrCode(data.qrCode);
          setIsInitializing(false);
        } else if (data.status === 'DISCONNECTED') {
          setIsConnected(false);
        }
      }
    } catch {
      // Silently ignore network errors — show cached state
    } finally {
      setCheckingStatus(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
    const interval = setInterval(fetchStatus, 3000);
    return () => clearInterval(interval);
  }, [fetchStatus]);

  // ─── SSE real-time events ─────────────────────────────────────────────────────
  useEffect(() => {
    let es: EventSource | null = null;
    let cancelled = false;
    (async () => {
      try {
        // EventSource cannot send Authorization headers, so pass the Firebase
        // ID token as a query param (the server allowlists /api/sse for it).
        const current = auth.currentUser;
        const token = current ? await current.getIdToken() : '';
        if (cancelled) return;
        es = new EventSource(`${getBackendUrl()}/api/sse?idToken=${encodeURIComponent(token)}`);
        es.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'whatsapp_qr' && data.qrCode) {
            setQrCode(data.qrCode);
            setIsInitializing(false);
          } else if (data.type === 'whatsapp_status') {
            if (data.status === 'READY' || data.status === 'AUTHENTICATED') {
              setIsConnected(true);
              setQrCode(null);
              setIsInitializing(false);
            } else if (data.status === 'DISCONNECTED') {
              setIsConnected(false);
              setQrCode(null);
              setIsInitializing(false);
            }
          }
        } catch (_) {}
        };
      } catch (_) {}
    })();
    return () => { cancelled = true; es?.close(); };
  }, []);

  // ─── Connect / Disconnect ─────────────────────────────────────────────────────
  const handleConnect = async () => {
    setIsInitializing(true);
    setQrCode(null);
    try {
      const res = await apiFetch(`${getBackendUrl()}/api/whatsapp/connect`, { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        if (data.qrCode) {
          setQrCode(data.qrCode);
          setIsInitializing(false);
          toast.success('Scan QR code to connect');
          return;
        } else if (data.connected) {
          setIsConnected(true);
          setIsInitializing(false);
          toast.success('WhatsApp Connected!');
          return;
        }

        toast.success('Generating QR code...');
        let count = 0;
        const interval = setInterval(async () => {
          count++;
          try {
            const statusRes = await apiFetch(`${getBackendUrl()}/api/whatsapp/status`);
            if (statusRes.ok) {
              const statusData = await statusRes.json();
              if (statusData.qrCode) {
                setQrCode(statusData.qrCode);
                setIsInitializing(false);
                clearInterval(interval);
              } else if (statusData.connected) {
                setIsConnected(true);
                setIsInitializing(false);
                clearInterval(interval);
              }
            }
          } catch (_) {}

          if (count >= 20) {
            clearInterval(interval);
            setIsInitializing(false);
          }
        }, 1000);
      } else {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch (err: any) {
      toast.error('Failed to start session: ' + (err.message || 'Unknown error'));
      setIsInitializing(false);
    }
  };

  const handleDisconnect = async () => {
    if (!window.confirm('Are you sure you want to disconnect WhatsApp?')) return;
    try {
      localStorage.setItem('wa_connected', 'false');
      localStorage.removeItem('wa_selected_chat');
      setIsConnected(false);
      setQrCode(null);
      setWhatsappStatus('DISCONNECTED');
      setSelectedChat(null);
      setEngineChats([]);
      setEngineMessages({});
      await apiFetch(`${getBackendUrl()}/api/whatsapp/logout`, { method: 'POST' });
      toast.success('WhatsApp disconnected');
    } catch (err: any) {
      toast.error('Failed to disconnect: ' + (err.message || 'Unknown error'));
    }
  };

  // ─── Load CRM Contacts (Firestore) ───────────────────────────────────────────
  useEffect(() => {
    if (!isConnected) return;
    const q = query(collection(db, 'contacts'));
    return onSnapshot(q, (snapshot) => {
      setCrmContacts(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, () => {});
  }, [isConnected]);

  // Contact name map
  const contactMap = useMemo(() => {
    const map: Record<string, { name: string; id: string }> = {};
    crmContacts.forEach(c => {
      if (c.phone) {
        const clean = cleanPhoneStr(c.phone);
        map[clean] = { name: c.name, id: c.id };
      }
    });
    return map;
  }, [crmContacts]);

  // ─── Load messages from Firestore (only WhatsApp messages) ───────────────────
  useEffect(() => {
    if (!isConnected) return;
    const q = query(
      collection(db, 'messages'),
      where('source', 'in', ['WhatsApp Hub', 'WhatsApp Webhook'])
    );
    return onSnapshot(q, (snapshot) => {
      const msgs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })) as WhatsAppMessage[];
      msgs.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      setAllMessages(msgs);
    }, () => {});
  }, [isConnected]);

  // ─── Live inbound WhatsApp via SSE (dispatched by useTelephonySync) ──────────
  // Instant UI update; the Firestore snapshot above is the backstop. Outbound
  // echoes are skipped — the send flow already handles them optimistically.
  useEffect(() => {
    if (!isConnected) return;
    const onWaMessage = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      const msg = detail.message as WhatsAppMessage | undefined;
      if (!msg || !msg.id || msg.direction !== 'inbound') return;
      setAllMessages(prev => {
        if (prev.some(m => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
    };
    window.addEventListener('whatsapp_message_received', onWaMessage);
    return () => window.removeEventListener('whatsapp_message_received', onWaMessage);
  }, [isConnected]);

  // ─── Fetch chats (30s poll — matches backend cache TTL) ──────────────────────
  useEffect(() => {
    if (!isConnected) return;
    const fetchChats = async () => {
      try {
        const res = await apiFetch(`${getBackendUrl()}/api/whatsapp/chats`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.chats)) setEngineChats(data.chats);
        }
      } catch {} finally {
        setLoadingChats(false);
      }
    };
    fetchChats();
    // 30s matches the backend 30s chats cache TTL — perfectly synchronized
    const timer = setInterval(fetchChats, 30000);
    return () => clearInterval(timer);
  }, [isConnected]);

  // ─── Fetch messages for selected chat (3s poll) ───────────────────────────────
  useEffect(() => {
    if (!isConnected || !selectedChat) return;

    let aborted = false;
    setLoadingMessages(true);

    const fetchChatMessages = async (showLoading = false) => {
      try {
        const res = await apiFetch(`${getBackendUrl()}/api/whatsapp/messages/${encodeURIComponent(selectedChat)}`);
        if (res.ok && !aborted) {
          const data = await res.json();
          if (Array.isArray(data.messages)) {
            setEngineMessages(prev => ({ ...prev, [selectedChat]: data.messages }));
          }
        }
      } catch {} finally {
        if (!aborted) setLoadingMessages(false);
      }
    };

    fetchChatMessages(true);
    const timer = setInterval(() => fetchChatMessages(false), 3000);
    return () => {
      aborted = true;
      clearInterval(timer);
    };
  }, [isConnected, selectedChat]);

  // ─── Auto-scroll to bottom when messages change ───────────────────────────────
  useEffect(() => {
    if (!messageContainerRef.current) return;
    const el = messageContainerRef.current;
    // Only auto-scroll if user is already near the bottom (within 200px)
    const isNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 200;
    if (isNearBottom) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [engineMessages, selectedChat]);

  // Always scroll to bottom when switching chats
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'instant' });
  }, [selectedChat]);

  // ─── Build unified chat list ──────────────────────────────────────────────────
  const chatList = useMemo(() => {
    const map = new Map<string, ChatListItem>();

    engineChats.forEach(c => {
      const chatId = c.id || c.phoneNumber;
      const clean = cleanPhoneStr(c.phoneNumber || c.id);
      const crmMatch = contactMap[clean];

      let name = crmMatch ? crmMatch.name : (c.name || '');
      if (!name || name === c.id) {
        if (clean && clean.length >= 8 && clean.length <= 13 && !c.isGroup) {
          name = `+${clean}`;
        } else {
          name = c.isGroup ? (c.name || 'Group Chat') : 'WhatsApp Contact';
        }
      }

      map.set(chatId, {
        id: chatId,
        phoneNumber: clean,
        contactName: name,
        lastMessage: c.lastMessage?.body || (c.lastMessage ? '📷 Attachment' : 'Tap to open chat'),
        timestamp: c.timestamp || c.lastMessage?.timestamp || new Date().toISOString(),
        isGroup: c.isGroup,
        profilePic: c.profilePic || null,
        unreadCount: c.unreadCount || 0
      });
    });

    allMessages.forEach(msg => {
      const phone = msg.phoneNumber;
      const clean = cleanPhoneStr(phone);
      const nameObj = contactMap[clean];
      const name = nameObj ? nameObj.name : (clean ? `+${clean}` : 'WhatsApp Contact');

      const existing = map.get(phone);
      if (!existing || new Date(msg.timestamp) > new Date(existing.timestamp)) {
        map.set(phone, {
          id: phone,
          phoneNumber: clean,
          contactName: name,
          lastMessage: msg.text || '📷 Attachment',
          timestamp: msg.timestamp
        });
      }
    });

    return Array.from(map.values())
      .filter(c =>
        !searchQuery ||
        c.contactName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        c.phoneNumber.includes(searchQuery)
      )
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [engineChats, allMessages, contactMap, searchQuery]);

  // ─── Active chat helpers ──────────────────────────────────────────────────────
  const activeChatObj = useMemo(() => {
    if (!selectedChat) return null;
    return chatList.find(c => c.id === selectedChat || c.phoneNumber === selectedChat) || null;
  }, [selectedChat, chatList]);

  const activeChatMessages = useMemo(() => {
    if (!selectedChat) return [];
    const fromEngine = engineMessages[selectedChat] || [];
    const cleanSel = cleanPhoneStr(selectedChat);
    const fromDb = allMessages.filter(m =>
      m.phoneNumber === selectedChat || cleanPhoneStr(m.phoneNumber) === cleanSel
    );
    const combined = [...fromEngine, ...fromDb];
    const seen = new Set<string>();
    const unique: WhatsAppMessage[] = [];
    combined.forEach(m => {
      const key = m.id || `${m.text}_${m.timestamp}`;
      if (!seen.has(key)) { seen.add(key); unique.push(m); }
    });
    unique.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    return unique;
  }, [engineMessages, selectedChat, allMessages]);

  const activeChatContact = useMemo(() => {
    if (!selectedChat) return null;
    return contactMap[cleanPhoneStr(selectedChat)] || null;
  }, [selectedChat, contactMap]);

  // ─── Send message (0ms optimistic UI) ────────────────────────────────────────
  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMessage.trim() || !selectedChat) return;

    const textToSend = newMessage;
    const tempId = 'opt_' + Date.now();
    setNewMessage('');
    inputRef.current?.focus();

    const optimisticMsg: WhatsAppMessage = {
      id: tempId,
      phoneNumber: selectedChat,
      contactName: activeChatContact?.name || activeChatObj?.contactName || selectedChat,
      direction: 'outbound',
      timestamp: new Date().toISOString(),
      text: textToSend,
      type: 'text',
      status: 'sending'
    };

    setEngineMessages(prev => ({
      ...prev,
      [selectedChat]: [...(prev[selectedChat] || []), optimisticMsg]
    }));

    try {
      const res = await apiFetch(`${getBackendUrl()}/api/whatsapp/send`, {
        method: 'POST',
        body: JSON.stringify({ chatId: selectedChat, message: textToSend })
      });
      if (!res.ok) {
        let errMsg = 'Failed to send';
        try {
          const errData = await res.json();
          errMsg = errData.error || errData.message || JSON.stringify(errData);
        } catch {
          errMsg = await res.text();
        }
        throw new Error(errMsg);
      }

      const resData = await res.json().catch(() => ({}));
      const confirmedId = resData?.id || resData?.record?.id || tempId;
      const confirmedRecord = {
        ...optimisticMsg,
        ...(resData?.record || {}),
        id: confirmedId,
        status: 'delivered'
      };

      // Ensure message is written to Firestore from client with authenticated user context
      try {
        await setDoc(doc(db, 'messages', confirmedId), {
          ...confirmedRecord,
          userId: user?.uid || 'unassigned',
          source: 'WhatsApp Hub'
        }, { merge: true });
      } catch (fsErr) {
        console.warn('Client-side Firestore persistence note:', fsErr);
      }

      setEngineMessages(prev => ({
        ...prev,
        [selectedChat]: (prev[selectedChat] || []).map(m =>
          m.id === tempId ? { ...m, id: confirmedId, status: 'delivered' } : m
        )
      }));

      if (resData?.action === 'open_whatsapp_web' && resData?.url) {
        window.open(resData.url, '_blank');
        toast.success('Opening WhatsApp... Message saved to CRM.');
      } else {
        toast.success('Message sent via WhatsApp');
      }
    } catch (err: any) {
      toast.error('Failed to send: ' + (err.message || 'Unknown error'));
      setEngineMessages(prev => ({
        ...prev,
        [selectedChat]: (prev[selectedChat] || []).map(m =>
          m.id === tempId ? { ...m, status: 'failed' } : m
        )
      }));
    }
  };

  // ─── WhatsApp contacts for new chat modal ─────────────────────────────────────
  useEffect(() => {
    if (!isConnected) return;
    apiFetch(`${getBackendUrl()}/api/whatsapp/contacts`)
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (Array.isArray(data?.contacts)) setWaContacts(data.contacts); })
      .catch(() => {});
  }, [isConnected]);

  const filteredNewChatContacts = useMemo(() => {
    const list: Array<{ id: string; name: string; phone: string }> = [];
    waContacts.forEach(c => {
      if (c.phoneNumber || c.id) {
        list.push({ id: c.id || c.phoneNumber, name: c.name || c.phoneNumber || 'Contact', phone: c.phoneNumber || c.id });
      }
    });
    crmContacts.forEach(c => {
      if (c.phone) {
        const clean = cleanPhoneStr(c.phone);
        if (!list.some(x => cleanPhoneStr(x.phone) === clean)) {
          list.push({ id: c.phone, name: c.name, phone: c.phone });
        }
      }
    });
    if (!newChatSearch.trim()) return list;
    const q = newChatSearch.toLowerCase();
    return list.filter(c => c.name.toLowerCase().includes(q) || c.phone.includes(q));
  }, [crmContacts, waContacts, newChatSearch]);

  const handleStartNewChat = (chatId: string) => {
    setSelectedChat(chatId);
    setShowNewChatModal(false);
    setNewChatSearch('');
    setCustomPhone('');
  };

  // ─── Render: Loading ──────────────────────────────────────────────────────────
  if (checkingStatus) {
    return (
      <div className="h-[calc(100vh-58px)] flex items-center justify-center bg-slate-900">
        <div className="text-center space-y-3">
          <Loader2 size={36} className="text-emerald-500 animate-spin mx-auto" />
          <p className="text-xs text-slate-400 font-bold tracking-wider uppercase">Loading WhatsApp Portal...</p>
        </div>
      </div>
    );
  }

  // ─── Render: Disconnected / QR ────────────────────────────────────────────────
  if (!isConnected) {
    return (
      <div className="h-[calc(100vh-58px)] overflow-y-auto custom-scrollbar flex items-center justify-center p-6 bg-slate-950">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-6">
          <div className="text-center space-y-2">
            <div className="w-14 h-14 bg-emerald-500/10 text-emerald-400 rounded-2xl flex items-center justify-center mx-auto shadow-inner border border-emerald-500/20">
              <MessageSquare size={30} />
            </div>
            <h2 className="text-xl font-black text-slate-100 tracking-tight">Connect WhatsApp</h2>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              Scan the QR code to pair your WhatsApp account directly with GrowthCRM.
            </p>
          </div>

          {qrCode ? (
            <div className="space-y-5 text-center">
              <div className="p-4 bg-slate-950 border border-slate-800/80 rounded-2xl space-y-4">
                <p className="text-xs font-bold text-slate-300">Open WhatsApp on phone → Linked Devices → Link a Device</p>
                <div className="w-56 h-56 bg-white border border-slate-800 rounded-xl p-2 mx-auto flex items-center justify-center overflow-hidden shadow-xl">
                  <img src={qrCode} alt="WhatsApp QR Code" className="w-full h-full object-contain" />
                </div>
                <div className="flex items-center justify-center gap-2 text-[11px] text-emerald-400 font-bold uppercase tracking-wider">
                  <Loader2 size={13} className="animate-spin text-emerald-500" />
                  <span>Waiting for QR code scan...</span>
                </div>
              </div>

              <button
                onClick={fetchStatus}
                className="w-full py-2.5 bg-slate-800 text-slate-300 rounded-xl text-xs font-bold hover:bg-slate-700 transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw size={14} />
                <span>Refresh QR Code</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4 text-center">
              {whatsappStatus === 'BRIDGE_OFFLINE' && (
                <div className="bg-red-950/60 border border-red-500/30 rounded-2xl p-4 flex gap-3 text-left">
                  <AlertCircle size={18} className="text-red-400 flex-shrink-0 mt-0.5" />
                  <p className="text-[11px] text-red-200 leading-relaxed">
                    The WhatsApp bridge is offline, so a QR code can't be generated right now. Ask your admin to start the WhatsApp service on the server, then tap Refresh.
                  </p>
                </div>
              )}
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 flex gap-3 text-left">
                <AlertCircle size={18} className="text-emerald-500 flex-shrink-0 mt-0.5" />
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Click below to launch your WhatsApp session and generate an authentication QR code.
                </p>
              </div>

              <button
                onClick={handleConnect}
                disabled={isInitializing}
                className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-slate-950 rounded-xl text-xs font-black tracking-wide uppercase transition-all shadow-lg flex items-center justify-center gap-2 cursor-pointer"
              >
                {isInitializing ? <Loader2 size={16} className="animate-spin" /> : <Smartphone size={16} />}
                <span>{isInitializing ? 'Launching Session...' : 'Generate QR Code & Connect'}</span>
              </button>
            </div>
          )}

          <div className="text-center">
            <Link to="/integrations" className="text-[10px] font-bold text-slate-400 hover:text-slate-300 uppercase tracking-wider underline">
              Manage in App Marketplace
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // ─── Render: Connected Chat UI ────────────────────────────────────────────────
  return (
    <div className="h-[calc(100vh-58px)] flex bg-slate-950 overflow-hidden font-sans">
      {/* ── Sidebar (Chats) ── */}
      <div className="w-80 border-r border-slate-900 flex flex-col bg-slate-900/50 flex-shrink-0">
        <div className="p-4 border-b border-slate-900 space-y-3">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-black text-slate-100 tracking-tight flex items-center gap-2">
              WhatsApp
              <span className="text-[9px] font-extrabold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2 py-0.5 rounded-full uppercase tracking-wider">
                Live
              </span>
            </h1>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setShowNewChatModal(true)}
                className="p-2 bg-emerald-600 hover:bg-emerald-500 text-slate-950 rounded-xl transition-all cursor-pointer shadow-md shadow-emerald-600/15"
                title="New Chat"
              >
                <Plus size={16} />
              </button>
              <button
                onClick={handleDisconnect}
                className="p-2 bg-slate-800 hover:bg-red-500/20 text-slate-400 hover:text-red-400 rounded-xl transition-all cursor-pointer"
                title="Disconnect"
              >
                <LogOut size={16} />
              </button>
            </div>
          </div>

          <div className="relative">
            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search chats..."
              className="w-full pl-9 pr-4 py-2 bg-slate-950 border border-slate-800 text-slate-200 placeholder:text-slate-500 rounded-xl text-xs outline-none focus:ring-2 focus:ring-emerald-500/50 transition-all font-semibold"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-0.5">
          {chatList.length === 0 ? (
            <div className="text-center py-10 space-y-2">
              {loadingChats ? (
                <>
                  <Loader2 size={20} className="text-slate-600 animate-spin mx-auto" />
                  <p className="text-xs text-slate-500 font-semibold">Loading chats...</p>
                </>
              ) : (
                <>
                  <MessageSquare size={24} className="text-slate-700 mx-auto" />
                  <p className="text-xs text-slate-500 font-bold uppercase tracking-wider">No chats found</p>
                  <p className="text-[10px] text-slate-600 max-w-[200px] mx-auto leading-relaxed">
                    Click + to start a new message with any contact.
                  </p>
                </>
              )}
            </div>
          ) : (
            chatList.map((chat) => {
              const isSelected = selectedChat === chat.id || selectedChat === chat.phoneNumber;
              const initials = (chat.contactName || 'W').split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase();
              const hasErr = imgErrorMap[chat.id];
              const avatarSrc = chat.profilePic || `${getBackendUrl()}/api/whatsapp/avatar/${encodeURIComponent(chat.id)}`;
              // Unread = server says unread AND we haven't opened this chat yet in this session
              const effectiveUnread = isSelected || readChatIds.has(chat.id) ? 0 : (chat.unreadCount ?? 0);

              return (
                <button
                  key={chat.id}
                  onClick={() => setSelectedChat(chat.id)}
                  className={`w-full flex items-start gap-3 p-3 rounded-2xl text-left transition-all ${
                    isSelected
                      ? 'bg-slate-800/80 border border-slate-700/40'
                      : 'hover:bg-slate-900/60 border border-transparent'
                  }`}
                >
                  <div className="relative w-10 h-10 flex-shrink-0">
                    <div className="w-10 h-10 rounded-full bg-slate-800 text-slate-300 font-bold text-xs flex items-center justify-center border border-slate-700/40 overflow-hidden">
                      {!hasErr ? (
                        <img
                          src={avatarSrc}
                          alt={chat.contactName}
                          className="w-full h-full object-cover"
                          onError={() => setImgErrorMap(prev => ({ ...prev, [chat.id]: true }))}
                        />
                      ) : chat.isGroup ? (
                        <Users size={16} className="text-emerald-400" />
                      ) : (
                        <span>{initials || <User size={16} />}</span>
                      )}
                    </div>
                    {effectiveUnread > 0 && (
                      <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 bg-emerald-500 text-slate-950 text-[9px] font-black rounded-full flex items-center justify-center">
                        {effectiveUnread > 9 ? '9+' : effectiveUnread}
                      </span>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <p className={`text-xs truncate ${effectiveUnread > 0 ? 'font-extrabold text-slate-100' : 'font-bold text-slate-200'}`}>
                        {chat.contactName}
                      </p>
                      <span className="text-[10px] font-semibold text-slate-500 flex-shrink-0">
                        {new Date(chat.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <p className={`text-[11px] truncate mt-0.5 ${effectiveUnread > 0 ? 'text-slate-200 font-semibold' : 'text-slate-400 font-medium'}`}>
                      {chat.lastMessage}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* ── Main Chat Area ── */}
      <div className="flex-1 flex flex-col bg-slate-950 min-w-0">
        {selectedChat ? (
          <>
            {/* Header */}
            <div className="p-4 border-b border-slate-900 bg-slate-900/40 flex items-center justify-between flex-shrink-0">
              <div className="flex items-center gap-3">
                {/* Clickable avatar opens full-screen profile pic */}
                <button
                  className="w-10 h-10 rounded-full bg-emerald-500/10 text-emerald-400 font-bold text-xs flex items-center justify-center border border-emerald-500/20 overflow-hidden flex-shrink-0 cursor-pointer hover:opacity-80 transition-opacity"
                  onClick={() => {
                    if (activeChatObj && !imgErrorMap[activeChatObj.id]) {
                      const url = activeChatObj.profilePic || `${getBackendUrl()}/api/whatsapp/avatar/${encodeURIComponent(activeChatObj.id)}`;
                      setPreviewMedia({ url, type: 'avatar', label: activeChatObj.contactName });
                    }
                  }}
                  title="View profile picture"
                >
                  {activeChatObj && !imgErrorMap[activeChatObj.id] ? (
                    <img
                      src={activeChatObj.profilePic || `${getBackendUrl()}/api/whatsapp/avatar/${encodeURIComponent(activeChatObj.id)}`}
                      alt="Profile"
                      className="w-full h-full object-cover"
                      onError={() => setImgErrorMap(prev => ({ ...prev, [activeChatObj.id]: true }))}
                    />
                  ) : activeChatObj?.isGroup ? (
                    <Users size={18} />
                  ) : activeChatContact ? (
                    <span>{activeChatContact.name.slice(0, 2).toUpperCase()}</span>
                  ) : (
                    <User size={18} />
                  )}
                </button>
                <div>
                  <h2 className="text-sm font-bold text-slate-100">
                    {activeChatContact ? activeChatContact.name : (activeChatObj ? activeChatObj.contactName : 'WhatsApp Chat')}
                  </h2>
                  <p className="text-[10px] text-slate-400 font-mono">
                    {activeChatObj?.isGroup
                      ? 'Group Conversation'
                      : (activeChatObj?.phoneNumber && activeChatObj.phoneNumber.length >= 8 && activeChatObj.phoneNumber.length <= 13
                          ? `+${activeChatObj.phoneNumber}`
                          : 'Direct Conversation')
                    }
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {loadingMessages && (
                  <Loader2 size={14} className="text-slate-500 animate-spin" />
                )}
                <button
                  onClick={() => {
                    const clean = (activeChatObj?.phoneNumber || selectedChat || '').replace(/[^\d]/g, '');
                    if (clean) {
                      window.open(`https://web.whatsapp.com/send?phone=${clean}`, '_blank');
                    }
                  }}
                  className="px-3 py-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-400 border border-emerald-500/30 text-xs font-semibold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
                  title="Open chat directly in WhatsApp Web"
                >
                  <ExternalLink size={13} />
                  <span>Open WhatsApp</span>
                </button>
                {activeChatContact && (
                  <Link
                    to={`/contacts/${activeChatContact.id}`}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl transition-all"
                  >
                    View Contact
                  </Link>
                )}
              </div>
            </div>

            {/* Message Stream */}
            <div
              ref={messageContainerRef}
              className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-3"
              style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.018) 1px, transparent 0)', backgroundSize: '24px 24px' }}
            >
              {activeChatMessages.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center py-20 text-slate-500 space-y-3">
                  {loadingMessages ? (
                    <>
                      {/* Loading skeleton */}
                      {[...Array(4)].map((_, i) => (
                        <div key={i} className={`flex ${i % 2 === 0 ? 'justify-start' : 'justify-end'} w-full`}>
                          <div className={`h-10 rounded-2xl animate-pulse bg-slate-800/60 ${i % 2 === 0 ? 'w-48' : 'w-36'}`} />
                        </div>
                      ))}
                    </>
                  ) : (
                    <>
                      <Lock size={20} className="text-slate-600" />
                      <p className="text-xs font-semibold">End-to-end encrypted messaging via OpenWA</p>
                    </>
                  )}
                </div>
              ) : (
                activeChatMessages.map((msg, i) => {
                  const isMe = msg.direction === 'outbound';
                  const isImage = msg.mediaUrl && (msg.type === 'image' || msg.type === 'sticker' || msg.mimetype?.startsWith('image/'));
                  const isVideo = msg.mediaUrl && (msg.type === 'video' || msg.mimetype?.startsWith('video/'));
                  const isAudio = msg.mediaUrl && (msg.type === 'audio' || msg.type === 'voice' || msg.mimetype?.startsWith('audio/'));
                  const isDoc   = msg.mediaUrl && (msg.type === 'document' || msg.mimetype?.startsWith('application/'));

                  // Date separator
                  const prevMsg = activeChatMessages[i - 1];
                  const showDate = !prevMsg || new Date(msg.timestamp).toDateString() !== new Date(prevMsg.timestamp).toDateString();

                  return (
                    <React.Fragment key={msg.id || i}>
                      {showDate && (
                        <div className="flex items-center justify-center my-2">
                          <span className="text-[10px] font-semibold text-slate-500 bg-slate-900/80 px-3 py-1 rounded-full border border-slate-800/50">
                            {new Date(msg.timestamp).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
                          </span>
                        </div>
                      )}
                      <div className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}>
                        <div className={`max-w-[72%] rounded-2xl p-3 shadow-sm transition-all ${
                          isMe
                            ? 'bg-emerald-600 text-slate-950 rounded-br-sm'
                            : 'bg-slate-800 text-slate-100 border border-slate-700/30 rounded-bl-sm'
                        }`}>
                          {/* Group sender name */}
                          {!isMe && activeChatObj?.isGroup && msg.contactName && !/^\d{10,}$/.test(msg.contactName.replace(/[^\d]/g, '')) && (
                            <p className="text-[10px] font-extrabold text-emerald-400 mb-1.5 tracking-tight">{msg.contactName}</p>
                          )}

                          {/* Image */}
                          {isImage && (
                            <div
                              onClick={() => setPreviewMedia({ url: msg.mediaUrl!, type: 'image' })}
                              className="rounded-xl overflow-hidden mb-2 max-w-xs border border-slate-900/30 bg-slate-950 cursor-pointer group relative"
                            >
                              <img src={msg.mediaUrl!} alt="Media" className="w-full max-h-64 object-cover group-hover:opacity-90 transition-opacity" />
                              <div className="absolute inset-0 bg-slate-950/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                <div className="p-2 bg-slate-900/80 rounded-full text-white">
                                  <Maximize2 size={16} />
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Video */}
                          {isVideo && (
                            <div
                              onClick={() => setPreviewMedia({ url: msg.mediaUrl!, type: 'video' })}
                              className="rounded-xl overflow-hidden mb-2 max-w-xs border border-slate-900/30 bg-slate-950 cursor-pointer group relative"
                            >
                              <video src={msg.mediaUrl!} className="w-full max-h-64 object-cover pointer-events-none" />
                              <div className="absolute inset-0 bg-slate-950/40 flex items-center justify-center group-hover:bg-slate-950/60 transition-colors">
                                <div className="p-3 bg-slate-900/80 rounded-full text-white">
                                  <Video size={18} />
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Audio */}
                          {isAudio && (
                            <div className="mb-2 p-2 bg-slate-950/30 rounded-xl border border-slate-800/30">
                              <audio src={msg.mediaUrl!} controls className="w-full max-w-xs h-8" />
                            </div>
                          )}

                          {/* Document */}
                          {isDoc && (
                            <a
                              href={msg.mediaUrl!}
                              download={`whatsapp_doc_${msg.id}`}
                              className="flex items-center gap-2.5 p-2.5 bg-slate-950/40 rounded-xl mb-2 text-xs font-semibold hover:bg-slate-950/60 transition-colors border border-slate-800/40"
                            >
                              <FileText size={18} className="text-emerald-400 flex-shrink-0" />
                              <span className="truncate">Download Attachment</span>
                            </a>
                          )}

                          {/* Media placeholder (not yet fetched) */}
                          {!msg.mediaUrl && ['image', 'video', 'audio', 'document', 'sticker'].includes(msg.type || '') && (
                            <div className="flex items-center gap-2 p-2.5 bg-slate-950/20 rounded-xl mb-1.5 text-[11px] font-semibold text-slate-400">
                              <ImageIcon size={14} className="text-slate-500" />
                              <span className="capitalize">{msg.type} — loading...</span>
                            </div>
                          )}

                          {/* Text */}
                          {msg.text && (
                            <p className="text-xs whitespace-pre-wrap leading-relaxed break-words">{msg.text}</p>
                          )}

                          {/* Timestamp + WhatsApp-style delivery ticks */}
                          <div className={`flex items-center justify-end gap-1 mt-1.5 text-[9px] ${
                            isMe ? 'text-emerald-900/80 font-semibold' : 'text-slate-500'
                          }`}>
                            <span>{new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                            {isMe && (() => {
                              if (msg.status === 'sending') {
                                // Clock / pending — message still uploading to server
                                return <Loader2 size={10} className="animate-spin text-emerald-900/60" />;
                              }
                              if (msg.status === 'failed') {
                                return <span className="text-red-600 font-extrabold text-[11px]">!</span>;
                              }
                              // Heuristic: if message is from the OpenWA engine (has proper msg ID),
                              // we mark it as delivered (double gray tick). If the other person has
                              // replied AFTER this message, we infer they read it → blue ticks.
                              const msgTime = new Date(msg.timestamp).getTime();
                              const hasSubsequentInbound = activeChatMessages.some(
                                m => m.direction === 'inbound' && new Date(m.timestamp).getTime() > msgTime
                              );
                              if (hasSubsequentInbound) {
                                // Blue double tick — they replied after this message = definitely read
                                return (
                                  <svg width="16" height="11" viewBox="0 0 16 11" fill="none" xmlns="http://www.w3.org/2000/svg">
                                    <path d="M1 6L4.5 9.5L10.5 1" stroke="#1d6b4e" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
                                    <path d="M5 6L8.5 9.5L14.5 1" stroke="#1d6b4e" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
                                  </svg>
                                );
                              }
                              if (msg.status === 'delivered' || (!msg.id.startsWith('opt_') && msg.id)) {
                                // Double gray tick — delivered to device
                                return (
                                  <svg width="16" height="11" viewBox="0 0 16 11" fill="none" xmlns="http://www.w3.org/2000/svg">
                                    <path d="M1 6L4.5 9.5L10.5 1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
                                    <path d="M5 6L8.5 9.5L14.5 1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
                                  </svg>
                                );
                              }
                              // Single gray tick — sent to server only
                              return (
                                <svg width="10" height="11" viewBox="0 0 10 11" fill="none" xmlns="http://www.w3.org/2000/svg">
                                  <path d="M1 6L4.5 9.5L9 1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
                                </svg>
                              );
                            })()}
                          </div>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Message Input */}
            <form onSubmit={handleSendMessage} className="p-4 border-t border-slate-900 bg-slate-900/40 flex-shrink-0">
              <div className="flex items-center gap-2 bg-slate-900 border border-slate-800 rounded-2xl p-2 focus-within:ring-2 focus-within:ring-emerald-500/40 transition-all">
                <input
                  ref={inputRef}
                  type="text"
                  value={newMessage}
                  onChange={e => setNewMessage(e.target.value)}
                  placeholder="Type a WhatsApp message..."
                  className="flex-1 bg-transparent px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none font-medium"
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendMessage(e as any);
                    }
                  }}
                />
                <button
                  type="submit"
                  disabled={!newMessage.trim()}
                  className="p-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-slate-950 rounded-xl transition-all cursor-pointer font-bold flex-shrink-0 shadow-sm shadow-emerald-600/20"
                >
                  <Send size={14} />
                </button>
              </div>
            </form>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
            <div className="w-20 h-20 bg-slate-900/80 rounded-full flex items-center justify-center text-slate-600 border border-slate-800 shadow-inner">
              <MessageSquare size={36} />
            </div>
            <div className="space-y-1 max-w-sm">
              <h3 className="text-sm font-bold text-slate-200">Select a Conversation</h3>
              <p className="text-xs text-slate-400">Choose a chat from the left sidebar or start a new message.</p>
            </div>
            <button
              onClick={() => setShowNewChatModal(true)}
              className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-slate-950 font-bold rounded-xl text-xs transition-all shadow-md cursor-pointer flex items-center gap-2"
            >
              <Plus size={14} />
              <span>Start New Chat</span>
            </button>
          </div>
        )}
      </div>

      {/* ── Media / Avatar Lightbox Modal ── */}
      {previewMedia && (
        <div
          className="fixed inset-0 bg-slate-950/95 backdrop-blur-md z-50 flex items-center justify-center p-4"
          onClick={() => setPreviewMedia(null)}
        >
          <div
            className="relative bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl flex flex-col"
            style={{ maxWidth: previewMedia.type === 'avatar' ? '360px' : '896px', maxHeight: '90vh', width: '100%' }}
            onClick={e => e.stopPropagation()}
          >
            <div className="p-3 border-b border-slate-800 flex items-center justify-between bg-slate-950/70">
              <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                {previewMedia.type === 'avatar' ? (previewMedia.label || 'Profile Photo') : 'Media Preview'}
              </span>
              <div className="flex items-center gap-2">
                {previewMedia.type !== 'avatar' && (
                  <a
                    href={previewMedia.url}
                    download={`whatsapp_media_${Date.now()}`}
                    className="p-2 bg-emerald-600 hover:bg-emerald-500 text-slate-950 rounded-xl transition-all font-bold flex items-center gap-1.5 text-xs"
                  >
                    <Download size={13} />
                    <span>Download</span>
                  </a>
                )}
                <button
                  onClick={() => setPreviewMedia(null)}
                  className="p-2 text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-all cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            <div className="p-6 flex items-center justify-center overflow-auto bg-slate-950/80"
              style={{ maxHeight: previewMedia.type === 'avatar' ? '360px' : '80vh' }}
            >
              {previewMedia.type === 'avatar' ? (
                <img
                  src={previewMedia.url}
                  alt={previewMedia.label || 'Profile'}
                  className="w-72 h-72 object-cover rounded-full shadow-2xl border-4 border-slate-700"
                  onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                />
              ) : previewMedia.type === 'image' ? (
                <img src={previewMedia.url} alt="Full Preview" className="max-w-full max-h-[75vh] object-contain rounded-xl shadow-2xl" />
              ) : (
                <video src={previewMedia.url} controls autoPlay className="max-w-full max-h-[75vh] rounded-xl shadow-2xl" />
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── New Chat Modal ── */}
      {showNewChatModal && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <h3 className="text-sm font-black text-slate-100 uppercase tracking-wider">Start New Chat</h3>
              <button
                onClick={() => setShowNewChatModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Enter Phone Number Directly</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customPhone}
                  onChange={e => setCustomPhone(e.target.value)}
                  placeholder="e.g. +91 98248 33492"
                  className="flex-1 px-3 py-2 bg-slate-950 border border-slate-800 text-slate-200 placeholder:text-slate-600 rounded-xl text-xs outline-none focus:ring-2 focus:ring-emerald-500/50"
                />
                <button
                  onClick={() => handleStartNewChat(customPhone)}
                  disabled={!customPhone.trim()}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-slate-950 font-bold rounded-xl text-xs transition-all cursor-pointer flex-shrink-0"
                >
                  Start
                </button>
              </div>
            </div>

            <div className="relative py-1">
              <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-slate-800" /></div>
              <div className="relative flex justify-center text-[10px] uppercase font-bold text-slate-500 bg-slate-900 px-2">OR Select Contact</div>
            </div>

            <div className="space-y-3">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={newChatSearch}
                  onChange={e => setNewChatSearch(e.target.value)}
                  placeholder="Search contacts by name or phone..."
                  className="w-full pl-9 pr-3 py-2 bg-slate-950 border border-slate-800 text-slate-200 placeholder:text-slate-500 rounded-xl text-xs outline-none focus:ring-2 focus:ring-emerald-500/50"
                />
              </div>

              <div className="max-h-56 overflow-y-auto custom-scrollbar space-y-1 pr-1">
                {filteredNewChatContacts.length === 0 ? (
                  <p className="text-center py-6 text-xs text-slate-500">No contacts found</p>
                ) : (
                  filteredNewChatContacts.map(c => (
                    <button
                      key={c.id}
                      onClick={() => handleStartNewChat(c.id || c.phone)}
                      className="w-full flex items-center justify-between p-3 bg-slate-950/60 hover:bg-slate-800/60 border border-slate-800/40 rounded-xl text-left transition-all group cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full bg-slate-800 text-slate-300 font-bold text-xs flex items-center justify-center">
                          {c.name.slice(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <p className="text-xs font-bold text-slate-200 group-hover:text-emerald-400 transition-colors">{c.name}</p>
                          <p className="text-[10px] text-slate-400 font-mono">{c.phone}</p>
                        </div>
                      </div>
                      <Plus size={14} className="text-slate-500 group-hover:text-emerald-400 transition-colors" />
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
