/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { db, collection, query, where, orderBy, limit, onSnapshot, addDoc, updateDoc, doc, writeBatch, getDocs, deleteDoc } from '../lib/firebase';
import { useAuth } from './AuthContext';
import { integrationService, getValidMicrosoftToken } from '../lib/integrations';
import { toast } from '../lib/toast';

export interface Notification {
  id: string;
  userId: string;
  title: string;
  body: string;
  type: 'email' | 'call' | 'sms' | 'team_message' | 'deal' | 'meeting' | 'general' | 'escalation' | 'team_handover' | 'task_assigned' | 'task_updated';
  status: 'unread' | 'read';
  timestamp: string;
  actionUrl?: string;
  externalId?: string;
}

interface NotificationContextProps {
  notifications: Notification[];
  unreadCount: number;
  sessionReadIds: Set<string>;
  loading: boolean;
  addNotification: (data: {
    title: string;
    body: string;
    type: Notification['type'];
    actionUrl?: string;
    externalId?: string;
  }) => Promise<void>;
  markAsRead: (id: string) => Promise<void>;
  markNotificationsByActionUrl: (actionUrl: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  clearAll: () => Promise<void>;
  isMuted: boolean;
  setIsMuted: (muted: boolean) => void;
  playChime: () => void;
  playSuccess: () => void;
  playClick: () => void;
  playNav: () => void;
}

const NotificationContext = createContext<NotificationContextProps | undefined>(undefined);

// ── Shared Web Audio context ─────────────────────────────────────────────
// Browsers refuse to start audio before the user has interacted with the
// page: a context created too early sits in 'suspended' state and every
// tone is silently dropped. So we keep ONE shared context (the old code
// built a fresh one per chime), unlock it on the first pointer/key
// interaction, and resume it on every play attempt.
let sharedAudioCtx: AudioContext | null = null;
let audioUnlockInstalled = false;

function getAudioCtx(): AudioContext | null {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!sharedAudioCtx) sharedAudioCtx = new AudioContextClass();
    if (!audioUnlockInstalled) {
      audioUnlockInstalled = true;
      const unlock = () => { sharedAudioCtx?.resume().catch(() => {}); };
      window.addEventListener('pointerdown', unlock);
      window.addEventListener('keydown', unlock);
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

function playTone(ctx: AudioContext, freq: number, start: number, duration: number, peak = 0.12) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(peak, start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.start(start);
  osc.stop(start + duration);
}

// Web Audio API notification chime generator

export const playChimeSound = () => {
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    // Premium high-quality double chime
    playTone(ctx, 523.25, now, 0.25); // C5
    playTone(ctx, 659.25, now + 0.08, 0.35); // E5
  } catch (err) {
    console.warn('Audio Context chime blocked or failed:', err);
  }
};

// Soft two-note confirmation for completed actions (task done, saved).
export const playSuccessSound = () => {
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    playTone(ctx, 783.99, now, 0.16, 0.07); // G5
    playTone(ctx, 1046.5, now + 0.06, 0.22, 0.07); // C6
  } catch (err) {
    console.warn('Audio success sound blocked or failed:', err);
  }
};

// Ultra-short, very quiet tick for interactive clicks (buttons, links,
// chips, checkboxes). Deliberately near-subliminal — feedback, not noise.
export const playClickSound = () => {
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    playTone(ctx, 1250, ctx.currentTime, 0.05, 0.028);
  } catch {
    /* clicks must never throw */
  }
};

// Gentle two-note transition tone when the page/tab changes. Distinct from
// the notification chime (lower, shorter) so ears learn the difference.
export const playNavSound = () => {
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    playTone(ctx, 392, now, 0.1, 0.045); // G4
    playTone(ctx, 523.25, now + 0.05, 0.14, 0.045); // C5
  } catch {
    /* navigation must never throw */
  }
};

export const useNotifications = () => {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotifications must be used within a NotificationProvider');
  }
  return context;
};

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [sessionReadIds, setSessionReadIds] = useState<Set<string>>(new Set());
  const [isMuted, setIsMuted] = useState<boolean>(() => {
    return localStorage.getItem('crm_notifications_muted') === 'true';
  });

  const isInitialLoad = useRef(true);

  // Sync mute setting to localStorage
  useEffect(() => {
    localStorage.setItem('crm_notifications_muted', String(isMuted));
  }, [isMuted]);

  // Play sound function wrapper
  const triggerChime = () => {
    if (!isMuted) {
      playChimeSound();
    }
  };

  const triggerSuccess = () => {
    if (!isMuted) {
      playSuccessSound();
    }
  };

  const triggerClick = () => {
    if (!isMuted) playClickSound();
  };

  const triggerNav = () => {
    if (!isMuted) playNavSound();
  };

  // Mark single notification as read (declared before useEffect so toast handler can reference it)
  const markAsRead = useCallback(async (id: string) => {
    setSessionReadIds(prev => new Set(prev).add(id));
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, status: 'read' } : n));

    try {
      await updateDoc(doc(db, 'notifications', id), {
        status: 'read'
      });
    } catch (err: any) {
      console.error('Error marking notification as read:', err);
      toast.error('Failed to mark read: ' + (err.message || 'Unknown error'));
    }
  }, []);

  // 1. Subscribe to Firestore notifications
  useEffect(() => {
    if (!user) {
      const timer = setTimeout(() => {
        setNotifications([]);
        setLoading(false);
      }, 0);
      return () => clearTimeout(timer);
    }

    const loadTimer = setTimeout(() => {
      setLoading(true);
    }, 0);
    isInitialLoad.current = true;

    const q = query(
      collection(db, 'notifications'),
      where('userId', '==', user.uid),
      orderBy('timestamp', 'desc'),
      limit(50)
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as Notification[];

      setNotifications(list);
      setLoading(false);

      // Play chime and show popup alert for any new unread notification added *after* initial load
      if (!isInitialLoad.current) {
        const addedDocs = snapshot
          .docChanges()
          .filter(change => change.type === 'added')
          .map(change => ({ id: change.doc.id, ...change.doc.data() } as Notification));

        if (addedDocs.length > 0) {
          triggerChime();
          const currentRoute = typeof window !== 'undefined' ? `${window.location.pathname}${window.location.search}` : '';
          const activeChatUrl = typeof window !== 'undefined' ? (sessionStorage.getItem('crm_active_chat_url') || '') : '';

          addedDocs.forEach((notif) => {
            if (notif.status !== 'unread') return;
            if (notif.type !== 'sms' && notif.type !== 'team_message') return;
            if (notif.actionUrl && (notif.actionUrl === currentRoute || notif.actionUrl === activeChatUrl)) {
              return;
            }

            toast((t: { id: string }) => (
              <button
                type="button"
                onClick={() => {
                  toast.dismiss(t.id);
                  void markAsRead(notif.id);
                  if (notif.actionUrl && typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('crm:navigate', { detail: notif.actionUrl }));
                  }
                }}
                className="flex w-full items-start gap-3 text-left"
              >
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                  💬
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-extrabold text-slate-900">{notif.title}</span>
                  {notif.body && (
                    <span className="mt-0.5 block line-clamp-2 text-xs text-slate-500">{notif.body}</span>
                  )}
                </span>
              </button>
            ), {
              id: `notif_${notif.id}`,
              duration: 6000
            });
          });
        }
      }

      isInitialLoad.current = false;
    }, (err) => {
      const code = (err as { code?: string })?.code;
      if (code === 'permission-denied') {
        console.warn('Notifications are not available for this account with the current Firestore rules.');
        setNotifications([]);
      } else {
        console.error('Error fetching notifications:', err);
      }
      setLoading(false);
    });

    return () => {
      clearTimeout(loadTimer);
      unsubscribe();
    };
  }, [user, isMuted, markAsRead]);

  // 2. Helper to add notification directly to Firestore
  const addNotification = async (data: {
    title: string;
    body: string;
    type: Notification['type'];
    actionUrl?: string;
    externalId?: string;
  }) => {
    if (!user) return;
    try {
      await addDoc(collection(db, 'notifications'), {
        userId: user.uid,
        title: data.title,
        body: data.body,
        type: data.type,
        status: 'unread',
        timestamp: new Date().toISOString(),
        actionUrl: data.actionUrl || '',
        externalId: data.externalId || '',
      });
    } catch (err) {
      console.error('Error creating notification document:', err);
    }
  };

  // 3b. Mark all notifications for a specific conversation URL as read
  const markNotificationsByActionUrl = async (actionUrl: string) => {
    if (!user || !actionUrl) return;
    const matching = notifications.filter(
      (n) => n.status === 'unread' && !sessionReadIds.has(n.id) && n.actionUrl === actionUrl
    );
    if (matching.length === 0) return;

    setSessionReadIds((prev) => {
      const next = new Set(prev);
      matching.forEach((n) => next.add(n.id));
      return next;
    });
    setNotifications((prev) =>
      prev.map((n) => (n.actionUrl === actionUrl ? { ...n, status: 'read' } : n))
    );

    try {
      const batch = writeBatch(db);
      matching.forEach((n) => {
        batch.update(doc(db, 'notifications', n.id), { status: 'read' });
      });
      await batch.commit();
    } catch (err) {
      console.error('Error marking conversation notifications as read:', err);
    }
  };

  // 4. Mark all as read
  const markAllAsRead = async () => {
    if (!user) return;
    
    const unreadList = notifications.filter(n => n.status === 'unread');
    if (unreadList.length === 0) {
      toast.success('All caught up!');
      return;
    }
    
    // Optimistic UI update for instant feedback
    setSessionReadIds(prev => {
      const next = new Set(prev);
      unreadList.forEach(n => next.add(n.id));
      return next;
    });
    setNotifications(prev => prev.map(n => ({ ...n, status: 'read' })));

    try {
      const batch = writeBatch(db);
      unreadList.forEach(n => {
        batch.update(doc(db, 'notifications', n.id), { status: 'read' });
      });
      await batch.commit();
      toast.success('All notifications marked as read');
    } catch (err: any) {
      console.error('Error marking all notifications as read:', err);
      toast.error('Failed to mark all as read: ' + (err.message || 'Unknown error'));
    }
  };

  // 5. Clear all notifications
  const clearAll = async () => {
    if (!user) return;
    try {
      if (notifications.length === 0) return;
      
      const batch = writeBatch(db);
      notifications.forEach(n => {
        batch.delete(doc(db, 'notifications', n.id));
      });
      await batch.commit();
    } catch (err) {
      console.error('Error clearing notifications:', err);
    }
  };

  // 6. Background email poller for Microsoft Outlook
  useEffect(() => {
    if (!user) return;

    const pollEmails = async () => {
      const msAccount = integrationService.getAccount('microsoft');
      if (!msAccount) return;

      try {
        const token = await getValidMicrosoftToken(msAccount.email);
        if (!token) return;

        // Fetch top 10 unread messages in inbox
        const url = `https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$filter=isRead eq false&$orderby=receivedDateTime desc&$top=10&$select=id,subject,from,receivedDateTime`;
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` }
        });

        if (!res.ok) {
          if (res.status === 401) {
            console.warn('[Outlook Poller] Token unauthorized, skipping');
          }
          return;
        }

        const data = await res.json();
        const unreadMsgs = data.value || [];

        if (unreadMsgs.length === 0) return;

        // Retrieve previously seen email IDs
        const cacheKey = `crm_seen_email_ids_${user.uid}`;
        let seenIds: string[] = [];
        try {
          seenIds = JSON.parse(localStorage.getItem(cacheKey) || '[]');
        } catch {
          seenIds = [];
        }

        let newSeenIds = [...seenIds];
        let addedAny = false;

        for (const msg of unreadMsgs) {
          if (!seenIds.includes(msg.id)) {
            // First time seeing this unread email!
            newSeenIds.push(msg.id);
            addedAny = true;

            const sender = msg.from?.emailAddress?.name || msg.from?.emailAddress?.address || 'Unknown Sender';
            const subject = msg.subject || '(No Subject)';
            
            // Create notification document in Firestore
            await addDoc(collection(db, 'notifications'), {
              userId: user.uid,
              title: `New Email from ${sender}`,
              body: subject,
              type: 'email',
              status: 'unread',
              timestamp: msg.receivedDateTime || new Date().toISOString(),
              actionUrl: '/mailbox',
              externalId: msg.id
            });
          }
        }

        if (addedAny) {
          // Keep cache clean and limit to last 200 elements to prevent localstorage bloat
          if (newSeenIds.length > 200) {
            newSeenIds = newSeenIds.slice(newSeenIds.length - 200);
          }
          localStorage.setItem(cacheKey, JSON.stringify(newSeenIds));
        }

      } catch (err) {
        console.error('[Outlook Poller] Error polling emails:', err);
      }
    };

    // Run immediately on login, then every 30 seconds
    pollEmails();
    const interval = setInterval(pollEmails, 30000);

    return () => clearInterval(interval);
  }, [user]);

  const unreadCount = notifications.filter(n => n.status === 'unread' && !sessionReadIds.has(n.id)).length;

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        unreadCount,
        sessionReadIds,
        loading,
        addNotification,
        markAsRead,
        markNotificationsByActionUrl,
        markAllAsRead,
        clearAll,
        isMuted,
        setIsMuted,
        playChime: triggerChime,
        playSuccess: triggerSuccess,
        playClick: triggerClick,
        playNav: triggerNav
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
};
