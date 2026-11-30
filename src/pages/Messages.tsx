import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  MessageSquare, Send, Search, Phone, Building2,
  CheckCheck, Plus, RefreshCw, X, Copy,
  ExternalLink, ChevronRight, AlertCircle,
  FileText, Sparkles, PhoneCall, ArrowDownLeft, ArrowUpRight,
  Clock, User, UserPlus
} from 'lucide-react';
import { db, collection, query, where, or, limit, orderBy, onSnapshot, doc, getDoc, setDoc, writeBatch } from '../lib/firebase';
import { apiFetch } from '../lib/api';
import { toast } from '../lib/toast';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import { useDialer } from '../contexts/DialerContext';
import { useNotifications } from '../contexts/NotificationContext';
import { playSound } from '../lib/sounds';
import { TEAM_CONFIG } from '../config/teamConfig';
import { Link, useSearchParams } from 'react-router-dom';
import CreateContactModal from '../components/CreateContactModal';
import { formatToE164 } from '../utils/normalizePhone';

// ── Types ────────────────────────────────────────────────────────────────────
export interface SMSMessage {
  id: string;
  phoneNumber: string;       // External recipient/sender number
  assignedNumber?: string;   // Hume company line that received/sent the SMS
  contactName?: string;
  companyName?: string;
  direction: 'inbound' | 'outbound';
  timestamp: string;
  text: string;
  status?: string;
  userId?: string;
  source?: string;
}

export interface ConversationThread {
  phoneNumber: string;
  contactName: string;
  companyName: string;
  assignedNumber: string;
  lastMessage: SMSMessage;
  messages: SMSMessage[];
  unreadCount: number;
  updatedAt: number;
  contactRecord?: any;
}

// Assigned Hume Company lines with labels
const COMPANY_LINES = [
  { phone: '+61482086541', label: 'Carwyn (Sales)', short: 'Carwyn', color: '#6366f1' },
  { phone: '+61468008308', label: 'Bookings (Dispatch)', short: 'Bookings', color: '#10b981' },
  { phone: '+61485078008', label: 'Foram (Sales)', short: 'Foram', color: '#f97316' },
  { phone: '+61495108008', label: 'Meshwa (Sales)', short: 'Meshwa', color: '#8b5cf6' },
  { phone: '+61468086400', label: 'Natasha (Support)', short: 'Natasha', color: '#3b82f6' },
  { phone: '+61468008008', label: 'Sam (Operations)', short: 'Sam', color: '#f59e0b' },
  { phone: '+61361635013', label: 'Admin (Main Office)', short: 'Admin', color: '#ea580c' },
];

const TEMPLATES = [
  {
    title: 'Freight Quote Ready',
    text: 'Hi {{name}}, your freight quote with Hume Freight is ready! Please check your email or reply here with any questions.',
  },
  {
    title: 'Booking Confirmed',
    text: 'Hi {{name}}, your freight booking has been confirmed. Our carrier has been dispatched for pickup as scheduled.',
  },
  {
    title: 'Driver On Site',
    text: 'Hi {{name}}, driver update: Our truck has arrived on site for collection. Please ensure freight is accessible.',
  },
  {
    title: 'Tracking Update',
    text: 'Hi {{name}}, your consignment is currently in transit. We will notify you once it reaches the destination depot.',
  },
  {
    title: 'Follow Up',
    text: 'Hi {{name}}, following up regarding your recent freight request. Please let us know if you need any adjustments or assistance!',
  },
];

// ── Helpers ──────────────────────────────────────────────────────────────────
function formatE164(phone: string): string {
  if (!phone) return '';
  const cleaned = phone.replace(/[^\d+]/g, '');
  if (cleaned.startsWith('04') && cleaned.length === 10) return '+61' + cleaned.substring(1);
  if (cleaned.startsWith('4') && cleaned.length === 9) return '+61' + cleaned;
  if (cleaned.startsWith('0') && cleaned.length === 10) return '+61' + cleaned.substring(1);
  if (!cleaned.startsWith('+') && cleaned.length > 0) return '+' + cleaned;
  return cleaned;
}

function formatAustralianDisplay(phone: string): string {
  if (!phone) return '';
  const clean = phone.replace(/[^\d]/g, '');
  if (clean.startsWith('614') && clean.length === 11) {
    return `+61 4${clean.slice(3, 5)} ${clean.slice(5, 8)} ${clean.slice(8)}`;
  }
  if (clean.startsWith('04') && clean.length === 10) {
    return `04${clean.slice(2, 4)} ${clean.slice(4, 7)} ${clean.slice(7)}`;
  }
  if (clean.startsWith('613') && clean.length === 11) {
    return `+61 3 ${clean.slice(3, 7)} ${clean.slice(7)}`;
  }
  return phone;
}

function isPhoneMatching(p1: string, p2: string): boolean {
  if (!p1 || !p2) return false;
  const c1 = p1.replace(/[^\d]/g, '');
  const c2 = p2.replace(/[^\d]/g, '');
  if (c1 === c2) return true;
  if (c1.length >= 9 && c2.length >= 9) {
    return c1.slice(-9) === c2.slice(-9);
  }
  return false;
}

function getAvatarColor(name: string): string {
  const colors = [
    '#f97316', '#3b82f6', '#8b5cf6', '#10b981',
    '#ec4899', '#06b6d4', '#f59e0b', '#6366f1'
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return colors[Math.abs(hash) % colors.length];
}

function formatRelativeTime(dateStr: string): string {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) return '';
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffSec < 60) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHour < 24 && date.getDate() === now.getDate()) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (diffDay === 1) return 'Yesterday';
  if (diffDay < 7) return date.toLocaleDateString([], { weekday: 'short' });
  return date.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

function formatDateHeader(dateStr: string): string {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return 'Earlier';
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

// Automatically batch-persist messages directly into the Firestore database
async function persistMessagesToFirestore(rawMessages: SMSMessage[], currentUserId?: string, isAdminUser?: boolean) {
  if (!rawMessages || !Array.isArray(rawMessages) || rawMessages.length === 0) return;
  try {
    const chunkSize = 400;
    for (let i = 0; i < rawMessages.length; i += chunkSize) {
      const chunk = rawMessages.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      chunk.forEach((msg) => {
        if (!msg.id) return;
        const ref = doc(db, 'messages', msg.id);
        const docData: any = {
          id: msg.id,
          phoneNumber: msg.phoneNumber || 'Unknown',
          assignedNumber: msg.assignedNumber || '',
          contactName: msg.contactName || 'Twilio Contact',
          companyName: msg.companyName || '',
          direction: msg.direction || 'inbound',
          timestamp: msg.timestamp || new Date().toISOString(),
          text: msg.text || '',
          status: msg.status || 'received',
          userId: (!isAdminUser && currentUserId) ? currentUserId : (msg.userId || currentUserId || 'unassigned'),
          source: msg.source || 'Twilio Direct Sync',
        };
        batch.set(ref, docData, { merge: true });
      });
      await batch.commit();
    }
  } catch (err: any) {
    console.warn('[Messages] Firestore batch write note:', err?.message);
  }
}

// ── Component ────────────────────────────────────────────────────────────────
export default function Messages() {
  const { user } = useAuth();
  const { isAdmin } = useRole();
  const { openDialer } = useDialer();
  const { markNotificationsByActionUrl } = useNotifications();
  const [searchParams, setSearchParams] = useSearchParams();

  const userEmail = (user?.email || '').toLowerCase();
  const userConfig = TEAM_CONFIG[userEmail];
  // assignedNumber is authoritative from the Firestore user doc; TEAM_CONFIG is
  // only a bootstrap fallback. COMPANY_FALLBACK_NUMBER is intentionally NOT used
  // here — a user with no assigned number must not see the shared main-office inbox.
  const [myAssignedNumber, setMyAssignedNumber] = useState<string>(formatToE164(userConfig?.assignedNumber || ''));
  useEffect(() => {
    const configNum = formatToE164(userConfig?.assignedNumber || '');
    if (configNum && !myAssignedNumber) {
      setMyAssignedNumber(configNum);
    }
  }, [userConfig?.assignedNumber, myAssignedNumber]);
  useEffect(() => {
    if (!user?.uid) return;
    const unsub = onSnapshot(doc(db, 'users', user.uid), (snap) => {
      if (snap.exists()) {
        const num = formatToE164((snap.data() as any).assignedNumber || '');
        if (num) setMyAssignedNumber(num);
      }
    });
    return () => unsub();
  }, [user?.uid]);
  const myDisplayName = userConfig?.name || user?.displayName || (user?.email ? (user.email.split('@')[0].charAt(0).toUpperCase() + user.email.split('@')[0].slice(1)) : 'Sales Rep');

  // State
  const [messages, setMessages] = useState<SMSMessage[]>(() => {
    try {
      const cached = localStorage.getItem(`crm_messages_${user?.uid || 'active'}`);
      if (cached) return JSON.parse(cached);
    } catch {
      // ignore
    }
    return [];
  });
  const [contacts, setContacts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unread' | 'inbound' | 'outbound'>('all');
  const [lineFilter, setLineFilter] = useState<string>('all');
  const [selectedPhone, setSelectedPhone] = useState<string | null>(() => {
    return localStorage.getItem('crm_selected_sms_thread') || null;
  });

  // Composer State
  const [inputText, setInputText] = useState('');
  const [selectedSenderLine, setSelectedSenderLine] = useState<string>(() => myAssignedNumber);
  // Keep the composer line in sync once the authoritative number resolves
  useEffect(() => {
    if (myAssignedNumber && (!isAdmin || !selectedSenderLine)) {
      setSelectedSenderLine(myAssignedNumber);
    }
  }, [myAssignedNumber, isAdmin, selectedSenderLine]);
  const [isSending, setIsSending] = useState(false);
  const [showPane3, setShowPane3] = useState(true);
  const [showNewMessageModal, setShowNewMessageModal] = useState(false);
  const [showSaveContactModal, setShowSaveContactModal] = useState(false);
  const [newMsgTarget, setNewMsgTarget] = useState('');
  const [newMsgInitialText, setNewMsgInitialText] = useState('');

  // Unread tracker (persisted client-side)
  const [readThreads, setReadThreads] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem('crm_read_sms_threads') || '[]'));
    } catch {
      return new Set();
    }
  });

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // ── 1. Real-time Firestore Listeners & Backend Hydration ───────────────────
  useEffect(() => {
    let isMounted = true;

    // Wait until user authentication state is resolved to avoid undefined where() query errors
    if (!user) {
      setLoading(false);
      return;
    }

    // Safety timeout: stop spinner after 700ms even if Firestore is slow
    const safetyTimer = setTimeout(() => {
      if (isMounted) setLoading(false);
    }, 700);

    // 1a. Messages collection listener — scoped, never the whole collection.
    // Non-admins see their own docs (userId, primary) plus docs on their
    // assigned line. Admins see everything (paginated).
    let qMessages;
    if (isAdmin) {
      qMessages = query(collection(db, 'messages'), orderBy('timestamp', 'desc'), limit(500));
    } else if (myAssignedNumber) {
      qMessages = query(
        collection(db, 'messages'),
        or(where('userId', '==', user?.uid), where('assignedNumber', '==', formatToE164(myAssignedNumber))),
        orderBy('timestamp', 'desc'),
        limit(500)
      );
    } else {
      qMessages = query(collection(db, 'messages'), where('userId', '==', user?.uid), orderBy('timestamp', 'desc'), limit(500));
    }
    const unsubMessages = onSnapshot(
      qMessages,
      (snapshot) => {
        if (!isMounted) return;
        const msgs = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        })) as SMSMessage[];
        setMessages((prev) => {
          const map = new Map<string, SMSMessage>();
          prev.forEach((m) => { if (m.id) map.set(m.id, m); });
          msgs.forEach((m) => { if (m.id) map.set(m.id, m); });
          const merged = Array.from(map.values());
          if (user?.uid) {
            try { localStorage.setItem(`crm_messages_${user.uid}`, JSON.stringify(merged)); } catch {}
          }
          return merged;
        });
        setLoading(false);
      },
      (err) => {
        console.error('[Messages] Firestore error:', err);
        if (isMounted) setLoading(false);
      }
    );

    // 1b. Backend API direct Twilio live sync & historical persistence hydration
    apiFetch('/api/twilio/messages?sync=true')
      .then((res) => res.json())
      .then(async (data) => {
        if (!isMounted) return;
        if (data.messages && Array.isArray(data.messages) && data.messages.length > 0) {
          setMessages((prev) => {
            const map = new Map<string, SMSMessage>();
            prev.forEach((m) => { if (m.id) map.set(m.id, m); });
            data.messages.forEach((m: SMSMessage) => { if (m.id) map.set(m.id, m); });
            const merged = Array.from(map.values());
            if (user?.uid) {
              try { localStorage.setItem(`crm_messages_${user.uid}`, JSON.stringify(merged)); } catch {}
            }
            return merged;
          });

          // Automatically persist all live Twilio messages to the Firestore database
          try {
            await persistMessagesToFirestore(data.messages, user?.uid, isAdmin);
          } catch (pErr) {
            console.warn('[Messages] Firestore auto-persist note:', pErr);
          }
        }
        setLoading(false);
      })
      .catch((e) => {
        console.warn('[Messages] Backend fetch note:', e.message);
        if (isMounted) setLoading(false);
      });

    // 1c. Contacts collection listener for instant profile enrichment
    const qContacts = query(collection(db, 'contacts'));
    const unsubContacts = onSnapshot(qContacts, (snapshot) => {
      if (!isMounted) return;
      const list = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      setContacts(list);
    });

    return () => {
      isMounted = false;
      clearTimeout(safetyTimer);
      unsubMessages();
      unsubContacts();
    };
  }, [user?.uid, isAdmin, myAssignedNumber]);

  // ── 2. Listen to Live Webhook/SSE SMS Events ────────────────────────────────
  useEffect(() => {
    const handleLiveSMS = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!detail) return;
      playSound('messageReceived');

      // Immediate state insertion for seamless zero-latency display
      if (detail.smsId || detail.id) {
        const incomingMsg: SMSMessage = {
          id: detail.smsId || detail.id,
          phoneNumber: detail.number || detail.phoneNumber || 'Unknown',
          assignedNumber: detail.assignedNumber || '',
          contactName: detail.contactName || 'Twilio Contact',
          companyName: detail.companyName || '',
          direction: (detail.direction as any) || 'inbound',
          timestamp: detail.timestamp || new Date().toISOString(),
          text: detail.text || '',
          status: detail.status || 'received',
          source: 'Live Twilio Event',
        };
        setMessages((prev) => {
          const map = new Map<string, SMSMessage>();
          prev.forEach((m) => { if (m.id) map.set(m.id, m); });
          map.set(incomingMsg.id, incomingMsg);
          return Array.from(map.values());
        });

        // Real-time persist to Firestore database
        try {
          const docRef = doc(db, 'messages', incomingMsg.id);
          setDoc(docRef, incomingMsg, { merge: true }).catch(() => {});
        } catch {}
      }

      // If user is currently looking at this thread, auto-mark read; otherwise mark unread
      const incomingNumber = formatE164(detail.number || detail.phoneNumber || '');
      if (selectedPhone && formatE164(selectedPhone) === incomingNumber) {
        setReadThreads((prev) => {
          const next = new Set(prev);
          next.add(incomingNumber);
          try {
            localStorage.setItem('crm_read_sms_threads', JSON.stringify([...next]));
          } catch {}
          return next;
        });
      } else if (incomingNumber && detail.direction !== 'outbound') {
        setReadThreads((prev) => {
          if (!prev.has(incomingNumber)) return prev;
          const next = new Set(prev);
          next.delete(incomingNumber);
          try {
            localStorage.setItem('crm_read_sms_threads', JSON.stringify([...next]));
          } catch {}
          return next;
        });
      }
    };

    window.addEventListener('twilio_sms_received', handleLiveSMS);
    return () => window.removeEventListener('twilio_sms_received', handleLiveSMS);
  }, [selectedPhone]);

  // ── 3. Contact Phone Lookup Map ─────────────────────────────────────────────
  const contactLookup = useMemo(() => {
    const map = new Map<string, any>();
    contacts.forEach((c) => {
      const phone = (c.phone || c.mobile || '').replace(/[^\d]/g, '');
      if (phone.length >= 8) {
        map.set(phone.slice(-8), c);
      }
    });
    return map;
  }, [contacts]);

  // ── 3b. User Scoped Messages (Strict Role-Based Scoping) ────────────────────
  const userScopedMessages = useMemo(() => {
    if (isAdmin) return messages;
    const cleanMyPhone = myAssignedNumber.replace(/[^\d]/g, '').slice(-9); // Phase B5: last-9, aligned with server cleanDigits

    return messages.filter(msg => {
      if (msg.userId && msg.userId === user?.uid) return true;
      if (cleanMyPhone) {
        // Phase B5: last-9 fuzzy width, aligned with server cleanDigits
        // (cleanMyPhone is already last-9).
        const cleanAssigned = (msg.assignedNumber || '').replace(/[^\d]/g, '').slice(-9);
        const cleanTo = ((msg as any).to || '').replace(/[^\d]/g, '').slice(-9);
        const cleanFrom = ((msg as any).from || '').replace(/[^\d]/g, '').slice(-9);
        if (cleanAssigned === cleanMyPhone || cleanTo === cleanMyPhone || cleanFrom === cleanMyPhone) {
          return true;
        }
      }
      return false;
    });
  }, [messages, isAdmin, myAssignedNumber, user?.uid]);

  // ── 4. Group Messages into Rich Conversation Threads ────────────────────────
  const threads = useMemo(() => {
    const groups: Record<string, SMSMessage[]> = {};

    userScopedMessages.forEach((msg) => {
      const clean = formatE164(msg.phoneNumber);
      if (!clean) return;
      if (!groups[clean]) groups[clean] = [];
      groups[clean].push(msg);
    });

    const threadList: ConversationThread[] = Object.keys(groups).map((phone) => {
      const msgs = groups[phone].sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      );
      const lastMsg = msgs[msgs.length - 1];

      // Resolve contact record
      const cleanDigits = phone.replace(/[^\d]/g, '').slice(-8);
      const matchedContact = contactLookup.get(cleanDigits);

      // Contact name precedence: CRM contact > message property > fallback
      const contactName =
        matchedContact?.name ||
        (lastMsg.contactName !== 'Twilio Contact' && lastMsg.contactName
          ? lastMsg.contactName
          : '');

      const companyName =
        matchedContact?.company ||
        matchedContact?.companyName ||
        lastMsg.companyName ||
        '';

      // Assigned company line used
      const assignedNumber =
        lastMsg.assignedNumber ||
        msgs.slice().reverse().find((m) => m.assignedNumber)?.assignedNumber ||
        '';

      // Calculate unread count (inbound messages since last read)
      const isRead = readThreads.has(phone);
      const unreadCount = isRead
        ? 0
        : msgs.filter((m) => m.direction === 'inbound').length > 0
        ? 1
        : 0;

      return {
        phoneNumber: phone,
        contactName: contactName || formatAustralianDisplay(phone),
        companyName,
        assignedNumber,
        lastMessage: lastMsg,
        messages: msgs,
        unreadCount,
        updatedAt: new Date(lastMsg.timestamp).getTime(),
        contactRecord: matchedContact,
      };
    });

    // Sort by latest message timestamp descending
    return threadList.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [userScopedMessages, contactLookup, readThreads]);

  // ── 5. Filtered Threads ─────────────────────────────────────────────────────
  const filteredThreads = useMemo(() => {
    return threads.filter((t) => {
      // 1. Line filter
      if (lineFilter !== 'all') {
        const lineMatch =
          t.assignedNumber === lineFilter ||
          t.messages.some((m) => m.assignedNumber === lineFilter);
        if (!lineMatch) return false;
      }

      // 2. Status filter
      if (statusFilter === 'unread' && t.unreadCount === 0) return false;
      if (statusFilter === 'inbound' && t.lastMessage.direction !== 'inbound') return false;
      if (statusFilter === 'outbound' && t.lastMessage.direction !== 'outbound') return false;

      // 3. Search query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase().trim();
        const matchesName = t.contactName.toLowerCase().includes(query);
        const matchesCompany = t.companyName.toLowerCase().includes(query);
        const matchesPhone = t.phoneNumber.replace(/[^\d]/g, '').includes(query.replace(/[^\d]/g, ''));
        const matchesText = t.messages.some((m) => (m.text || '').toLowerCase().includes(query));
        return matchesName || matchesCompany || matchesPhone || matchesText;
      }

      return true;
    });
  }, [threads, lineFilter, statusFilter, searchQuery]);

  // ── 6. Active Thread Resolution ─────────────────────────────────────────────
  const activeThread = useMemo(() => {
    if (!selectedPhone && filteredThreads.length > 0) {
      return filteredThreads[0];
    }
    if (selectedPhone) {
      const existing = threads.find((t) => t.phoneNumber === selectedPhone || isPhoneMatching(t.phoneNumber, selectedPhone));
      if (existing) return existing;

      // Synthetic draft thread for a new conversation target
      const cleanTarget = selectedPhone.replace(/[^\d]/g, '');
      const contactRec = contactLookup.get(cleanTarget) ||
        contacts.find((c) => {
          const cp = (c.phone || c.mobile || '').replace(/[^\d]/g, '');
          return cp && (cp === cleanTarget || (cleanTarget.length >= 8 && cp.endsWith(cleanTarget.slice(-8))) || (cp.length >= 8 && cleanTarget.endsWith(cp.slice(-8))));
        });

      const contactName = contactRec?.name || formatAustralianDisplay(selectedPhone);
      const companyName = contactRec?.company || '';

      const effectiveOwnLine = myAssignedNumber || formatToE164(userConfig?.assignedNumber || '');

      return {
        phoneNumber: selectedPhone,
        contactName,
        companyName,
        assignedNumber: effectiveOwnLine,
        lastMessage: {
          id: 'draft',
          phoneNumber: selectedPhone,
          assignedNumber: effectiveOwnLine,
          contactName,
          companyName,
          direction: 'outbound' as const,
          timestamp: new Date().toISOString(),
          text: '',
          status: 'draft',
          userId: user?.uid
        },
        messages: [],
        unreadCount: 0,
        updatedAt: Date.now(),
        contactRecord: contactRec
      };
    }
    return null;
  }, [threads, filteredThreads, selectedPhone, contactLookup, contacts, myAssignedNumber, userConfig?.assignedNumber, user?.uid]);

  // Open conversation requested via ?phone= query parameter (e.g. from notification click)
  useEffect(() => {
    const phoneParam = searchParams.get('phone');
    if (phoneParam) {
      const formatted = formatE164(phoneParam) || phoneParam;
      setSelectedPhone(formatted);
    }
  }, [searchParams]);

  // Mark thread and matching bell notifications as read when selected
  useEffect(() => {
    if (activeThread) {
      const phone = activeThread.phoneNumber;
      const activeUrl = `/messages?phone=${encodeURIComponent(phone)}`;
      try { sessionStorage.setItem('crm_active_chat_url', activeUrl); } catch {}
      void markNotificationsByActionUrl(activeUrl);

      localStorage.setItem('crm_selected_sms_thread', phone);
      setReadThreads((prev) => {
        if (prev.has(phone)) return prev;
        const next = new Set(prev);
        next.add(phone);
        try {
          localStorage.setItem('crm_read_sms_threads', JSON.stringify([...next]));
        } catch {}
        return next;
      });

      // Also set default sender line: admins follow thread line; non-admins always use their own assigned line
      if (isAdmin && activeThread.assignedNumber) {
        setSelectedSenderLine(activeThread.assignedNumber);
      } else if (!isAdmin && myAssignedNumber) {
        setSelectedSenderLine(myAssignedNumber);
      }
    }
    return () => {
      try { sessionStorage.removeItem('crm_active_chat_url'); } catch {}
    };
  }, [activeThread, isAdmin, myAssignedNumber, markNotificationsByActionUrl]);

  // Auto-scroll chat to bottom
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeThread?.messages.length, activeThread?.phoneNumber]);

  // ── 7. Send Outbound SMS ───────────────────────────────────────────────────
  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeThread || !inputText.trim() || isSending) return;

    const bodyText = inputText.trim();
    const targetPhone = activeThread.phoneNumber;
    const effectiveOwnLine = myAssignedNumber || formatToE164(userConfig?.assignedNumber || '');
    const fromLine = isAdmin ? (selectedSenderLine || effectiveOwnLine) : (effectiveOwnLine || selectedSenderLine);
    // Idempotency key for this send intent — the server dedupes retries /
    // double-clicks on it and returns the original SID instead of sending twice.
    const messageKey = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `key_${Date.now()}_${Math.random().toString(36).slice(2)}`;

    setIsSending(true);

    // Optimistic UI ID
    const tempId = `temp_${Date.now()}`;
    const optimisticMessage: SMSMessage = {
      id: tempId,
      phoneNumber: targetPhone,
      // Phase B7: normalize the sender's line to E.164 so the assignedNumber
      // OR-branch matches it against server docs.
      assignedNumber: formatToE164(fromLine),
      contactName: activeThread.contactName,
      companyName: activeThread.companyName,
      direction: 'outbound',
      timestamp: new Date().toISOString(),
      text: bodyText,
      status: 'sending',
      userId: user?.uid || 'current',
      source: 'CRM Outbound SMS',
    };

    // Append optimistic message locally
    setMessages((prev) => [...prev, optimisticMessage]);
    setInputText('');

    try {
      const res = await apiFetch('/api/twilio/send-sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: targetPhone,
          body: bodyText,
          fromNumber: fromLine,
          messageKey,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        playSound('messageSent');
        toast.success('SMS delivered to carrier', { icon: '📨' });

        const finalSid = data.sid || data.message?.id || tempId;
        const persistedMsg: SMSMessage = {
          ...optimisticMessage,
          ...(data.message || {}),
          id: finalSid,
          status: 'sent',
          userId: user?.uid || optimisticMessage.userId,
        };

        // Update optimistic item status to sent
        setMessages((prev) =>
          prev.map((m) => (m.id === tempId ? persistedMsg : m))
        );

        // Also persist directly to Firestore from the authenticated client
        if (finalSid && !finalSid.startsWith('temp_')) {
          try {
            setDoc(doc(db, 'messages', finalSid), persistedMsg, { merge: true }).catch(() => {});
          } catch {}
        }
      } else {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to send SMS');
      }
    } catch (err: any) {
      console.error('[Messages] Send error:', err);
      toast.error(err.message || 'Error sending SMS');
      // Rollback or mark failed
      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...m, status: 'failed' } : m))
      );
    } finally {
      setIsSending(false);
      textareaRef.current?.focus();
    }
  };

  // Keyboard shortcut: Cmd+Enter or Ctrl+Enter to send
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSendMessage();
    }
  };

  // ── 8. Start New SMS Thread ────────────────────────────────────────────────
  const handleStartNewThread = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMsgTarget.trim()) {
      toast.error('Please enter a phone number or select a contact');
      return;
    }

    const formatted = formatE164(newMsgTarget);
    if (!formatted || formatted.length < 9) {
      toast.error('Invalid phone number format. Please enter a valid Australian mobile number');
      return;
    }

    setSelectedPhone(formatted);
    setShowNewMessageModal(false);

    if (newMsgInitialText.trim()) {
      setInputText(newMsgInitialText.trim());
    }

    setNewMsgTarget('');
    setNewMsgInitialText('');
  };

  // Quick template insertion helper
  const handleApplyTemplate = (templateText: string) => {
    const contactName = activeThread?.contactName || 'there';
    const resolved = templateText.replace(/{{name}}/g, contactName);
    setInputText((prev) => (prev ? `${prev} ${resolved}` : resolved));
    textareaRef.current?.focus();
  };

  // Character and segment calculation
  const charCount = inputText.length;
  const segmentCount = charCount <= 160 ? 1 : Math.ceil(charCount / 153);

  // Group messages by date for active conversation
  const groupedMessages = useMemo(() => {
    if (!activeThread) return [];
    const groups: { dateHeader: string; msgs: SMSMessage[] }[] = [];
    let currentHeader = '';

    activeThread.messages.forEach((msg) => {
      const header = formatDateHeader(msg.timestamp);
      if (header !== currentHeader) {
        currentHeader = header;
        groups.push({ dateHeader: header, msgs: [msg] });
      } else {
        groups[groups.length - 1].msgs.push(msg);
      }
    });

    return groups;
  }, [activeThread]);

  return (
    <div className="flex flex-col h-[calc(100vh-64px)] bg-slate-100/60 overflow-hidden font-sans">
      {/* ── TOP HEADER / FILTER BAR ─────────────────────────────────────── */}
      <header className="h-14 bg-white border-b border-slate-200/80 px-4 md:px-6 flex items-center justify-between flex-shrink-0 z-20 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-blue-600/10 text-blue-600 flex items-center justify-center font-bold">
            <MessageSquare className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold text-slate-800 tracking-tight">Messages Hub</h1>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/60">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Active
              </span>
            </div>
            <p className="text-[11px] text-slate-500 hidden md:block">
              Send and receive SMS across all assigned sales & dispatch numbers in real time
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowNewMessageModal(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs transition-all active:scale-95"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Message</span>
          </button>
        </div>
      </header>

      {/* ── 3-PANE MAIN WORKSPACE ────────────────────────────────────────── */}
      <div className="flex flex-1 overflow-hidden">
        {/* ── PANE 1: THREAD LIST (LEFT) ─────────────────────────────────── */}
        <aside className="w-80 lg:w-[360px] flex-shrink-0 bg-white border-r border-slate-200 flex flex-col h-full z-10">
          {/* Search Box */}
          <div className="p-3 border-b border-slate-100">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search conversations, names, text..."
                className="w-full pl-9 pr-8 py-2 bg-slate-50 hover:bg-slate-100/80 focus:bg-white text-xs text-slate-800 placeholder-slate-400 rounded-lg border border-slate-200 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-hidden transition-all"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Line Filter */}
            {isAdmin ? (
              <div className="mt-2.5 flex items-center gap-2">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider shrink-0">Line:</span>
                <select
                  value={lineFilter}
                  onChange={(e) => setLineFilter(e.target.value)}
                  className="flex-1 bg-slate-50 hover:bg-slate-100/80 border border-slate-200 rounded-lg py-1 px-2.5 text-xs font-semibold text-slate-700 outline-hidden focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer transition-colors"
                >
                  <option value="all">All Lines ({threads.length})</option>
                  {COMPANY_LINES.map((cl) => {
                    const count = threads.filter((t) => t.assignedNumber === cl.phone).length;
                    return (
                      <option key={cl.phone} value={cl.phone}>
                        {cl.label} ({count})
                      </option>
                    );
                  })}
                </select>
              </div>
            ) : (
              <div className="mt-2.5 flex items-center gap-2 text-xs">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider shrink-0">Line:</span>
                <span className="px-2.5 py-1 rounded-lg bg-orange-50 border border-orange-200/80 text-orange-700 font-bold flex items-center gap-1.5 truncate">
                  <span className="w-2 h-2 rounded-full bg-orange-500 shrink-0" />
                  {formatAustralianDisplay(myAssignedNumber)} ({myDisplayName})
                </span>
              </div>
            )}

            {/* Filter Tabs */}
            <div className="mt-2 flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg text-xs font-semibold text-slate-600">
              {(['all', 'unread', 'inbound', 'outbound'] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setStatusFilter(tab)}
                  className={`flex-1 py-1 rounded-md capitalize text-center transition-all ${
                    statusFilter === tab
                      ? 'bg-white text-slate-800 shadow-xs font-bold'
                      : 'hover:text-slate-800'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          {/* Thread List Items */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 custom-scrollbar">
            {loading ? (
              <div className="p-8 text-center text-slate-400 text-xs">
                <RefreshCw className="w-5 h-5 mx-auto mb-2 animate-spin text-blue-500" />
                Loading conversations...
              </div>
            ) : filteredThreads.length === 0 ? (
              <div className="p-8 text-center text-slate-400">
                <MessageSquare className="w-8 h-8 mx-auto mb-2 text-slate-300 stroke-[1.5]" />
                <p className="text-xs font-semibold text-slate-600">No messages found</p>
                <p className="text-[11px] text-slate-400 mt-1">
                  {searchQuery ? 'Try another search term' : 'Click "New Message" to start an SMS conversation'}
                </p>
              </div>
            ) : (
              filteredThreads.map((thread) => {
                const isSelected = activeThread?.phoneNumber === thread.phoneNumber;
                const avatarBg = getAvatarColor(thread.contactName);
                const assignedLineInfo = COMPANY_LINES.find((l) => l.phone === thread.assignedNumber);

                return (
                  <div
                    key={thread.phoneNumber}
                    onClick={() => setSelectedPhone(thread.phoneNumber)}
                    className={`p-3.5 cursor-pointer transition-all flex items-start gap-3 relative ${
                      isSelected
                        ? 'bg-blue-50/70 border-l-4 border-blue-600'
                        : 'hover:bg-slate-50/80 bg-white'
                    }`}
                  >
                    {/* Avatar */}
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center text-white font-bold text-sm shadow-xs flex-shrink-0"
                      style={{ backgroundColor: avatarBg }}
                    >
                      {thread.contactName.charAt(0).toUpperCase() || 'U'}
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1 mb-0.5">
                        <span className="text-xs font-bold text-slate-800 truncate">
                          {thread.contactName}
                        </span>
                        <span className="text-[10px] text-slate-400 flex-shrink-0 font-medium">
                          {formatRelativeTime(thread.lastMessage.timestamp)}
                        </span>
                      </div>

                      {/* Company & Line Badges */}
                      <div className="flex items-center gap-1 mb-1 flex-wrap">
                        {thread.companyName && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-medium bg-slate-100 text-slate-600 truncate max-w-[130px]">
                            <Building2 className="w-2.5 h-2.5 text-slate-400" />
                            {thread.companyName}
                          </span>
                        )}
                        {assignedLineInfo && (
                          <span
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9px] font-bold text-white uppercase tracking-wider"
                            style={{ backgroundColor: assignedLineInfo.color }}
                            title={`Assigned company line: ${assignedLineInfo.phone}`}
                          >
                            {assignedLineInfo.short}
                          </span>
                        )}
                      </div>

                      {/* Last Message Snippet */}
                      <div className="flex items-center gap-1 text-[11px] text-slate-500">
                        {thread.lastMessage.direction === 'outbound' ? (
                          <ArrowUpRight className="w-3 h-3 text-blue-500 flex-shrink-0" />
                        ) : (
                          <ArrowDownLeft className="w-3 h-3 text-emerald-500 flex-shrink-0" />
                        )}
                        <span className="truncate">{thread.lastMessage.text || 'No text content'}</span>
                      </div>
                    </div>

                    {/* Unread Pill */}
                    {thread.unreadCount > 0 && (
                      <div className="w-2.5 h-2.5 rounded-full bg-blue-600 flex-shrink-0 self-center" />
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* ── PANE 2: ACTIVE CONVERSATION STREAM (CENTER) ──────────────────── */}
        <main className="flex-1 flex flex-col bg-slate-50/50 min-w-0 h-full relative">
          {activeThread ? (
            <>
              {/* Conversation Top Header */}
              {(() => {
                const formattedPhone = formatAustralianDisplay(activeThread.phoneNumber);
                const isNamedContact = Boolean(
                  activeThread.contactRecord?.name ||
                  (activeThread.contactName &&
                    activeThread.contactName !== formattedPhone &&
                    activeThread.contactName !== activeThread.phoneNumber &&
                    !activeThread.contactName.startsWith('+') &&
                    !activeThread.contactName.startsWith('04'))
                );
                const displayName = isNamedContact
                  ? (activeThread.contactRecord?.name || activeThread.contactName)
                  : formattedPhone;
                const assignedLine = COMPANY_LINES.find((l) => l.phone === activeThread.assignedNumber);

                return (
                  <div className="min-h-[64px] bg-white border-b border-slate-200 px-3 sm:px-4 md:px-6 py-2.5 flex items-center justify-between gap-2.5 sm:gap-4 flex-shrink-0 z-10 shadow-xs">
                    <div className="flex items-center gap-3 min-w-0 flex-1 overflow-hidden">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center text-white font-bold text-sm shadow-xs shrink-0"
                        style={{ backgroundColor: getAvatarColor(displayName) }}
                      >
                        {displayName.charAt(0).toUpperCase() || 'U'}
                      </div>
                      <div className="min-w-0 flex-1 overflow-hidden">
                        {/* Primary Name / Number */}
                        <div className="flex items-center gap-2 min-w-0">
                          <h2 className="text-sm font-bold text-slate-800 truncate whitespace-nowrap">
                            {displayName}
                          </h2>
                          {activeThread.companyName ? (
                            <span className="hidden sm:inline-flex items-center gap-1 text-xs text-slate-500 font-normal truncate whitespace-nowrap">
                              • {activeThread.companyName}
                            </span>
                          ) : !activeThread.contactRecord?.id ? (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 font-bold shrink-0 whitespace-nowrap">
                              Unsaved
                            </span>
                          ) : null}
                        </div>

                        {/* Secondary Details: Phone & Line */}
                        <div className="flex items-center gap-2 text-[11px] text-slate-500 min-w-0 mt-0.5">
                          {isNamedContact && (
                            <span className="font-mono text-slate-600 whitespace-nowrap truncate shrink-0">
                              {formattedPhone}
                            </span>
                          )}
                          {activeThread.assignedNumber && (
                            <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium whitespace-nowrap shrink-0">
                              Line: {assignedLine?.short || 'Hume Line'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Header Action Shortcuts */}
                    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                      {/* Call via WebRTC Dialer */}
                      <button
                        onClick={() => openDialer(activeThread.phoneNumber, displayName)}
                        title={`Call ${displayName} via Twilio Softphone`}
                        className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition-all active:scale-95 whitespace-nowrap shrink-0"
                      >
                        <PhoneCall className="w-3.5 h-3.5" />
                        <span>Call</span>
                      </button>

                      {/* Save / Edit Contact in CRM */}
                      <button
                        onClick={() => setShowSaveContactModal(true)}
                        title={activeThread.contactRecord?.id ? 'Edit Contact in CRM' : 'Save Contact in CRM'}
                        className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-xs transition-all active:scale-95 whitespace-nowrap shrink-0"
                      >
                        <UserPlus className="w-3.5 h-3.5 text-blue-600" />
                        <span>{activeThread.contactRecord?.id ? 'Edit Contact' : 'Save Contact'}</span>
                      </button>

                      {/* Copy Number */}
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(activeThread.phoneNumber);
                          toast.success('Phone number copied to clipboard', { icon: '📋' });
                        }}
                        title="Copy phone number"
                        className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-800 transition-colors shrink-0"
                      >
                        <Copy className="w-4 h-4" />
                      </button>

                      {/* Open CRM Profile if exists */}
                      {activeThread.contactRecord?.id && (
                        <Link
                          to={`/contacts/${activeThread.contactRecord.id}`}
                          title="Open full contact record in CRM"
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-800 transition-colors shrink-0"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </Link>
                      )}

                      {/* Toggle Context Sidebar */}
                      <button
                        onClick={() => setShowPane3(!showPane3)}
                        title={showPane3 ? 'Hide contact context' : 'Show contact context'}
                        className={`p-1.5 rounded-lg border border-slate-200 transition-colors shrink-0 ${
                          showPane3 ? 'bg-slate-100 text-blue-600' : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        <FileText className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Message Bubble Stream */}
              <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6 custom-scrollbar">
                {groupedMessages.length === 0 ? (
                  <div className="h-full min-h-[220px] flex flex-col items-center justify-center p-8 text-center text-slate-400">
                    <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mb-3 shadow-xs">
                      <MessageSquare className="w-6 h-6 stroke-[1.8]" />
                    </div>
                    <h4 className="text-sm font-bold text-slate-700">New SMS with {activeThread.contactName}</h4>
                    <p className="text-xs text-slate-500 max-w-xs mt-1">
                      No prior messages in this thread. Type your message below to send via your Hume Twilio line.
                    </p>
                  </div>
                ) : (
                  groupedMessages.map((group, gIdx) => (
                    <div key={gIdx} className="space-y-4">
                      {/* Date Divider */}
                      <div className="flex items-center justify-center">
                        <span className="px-3 py-1 rounded-full text-[11px] font-semibold bg-slate-200/70 text-slate-600 uppercase tracking-wider shadow-2xs">
                          {group.dateHeader}
                        </span>
                      </div>

                    {/* Messages in Group */}
                    {group.msgs.map((msg) => {
                      const isOutbound = msg.direction === 'outbound';
                      const assignedLine = COMPANY_LINES.find((l) => l.phone === msg.assignedNumber);

                      return (
                        <div
                          key={msg.id}
                          className={`flex items-end gap-2.5 max-w-[85%] md:max-w-[70%] ${
                            isOutbound ? 'ml-auto flex-row-reverse' : 'mr-auto'
                          }`}
                        >
                          {/* Inbound Avatar */}
                          {!isOutbound && (
                            <div
                              className="w-7 h-7 rounded-lg flex items-center justify-center text-white text-xs font-bold flex-shrink-0 mb-1"
                              style={{ backgroundColor: getAvatarColor(activeThread.contactName) }}
                            >
                              {activeThread.contactName.charAt(0).toUpperCase()}
                            </div>
                          )}

                          <div className={`flex flex-col ${isOutbound ? 'items-end' : 'items-start'}`}>
                            {/* Line tag on inbound to know which company DID received it */}
                            {!isOutbound && assignedLine && (
                              <span className="text-[10px] text-slate-400 mb-0.5 ml-1">
                                To: {assignedLine.label}
                              </span>
                            )}

                            {/* Bubble Container */}
                            <div
                              className={`p-3.5 rounded-2xl text-xs leading-relaxed shadow-xs break-words max-w-full ${
                                isOutbound
                                  ? 'bg-blue-600 text-white rounded-br-xs font-medium'
                                  : 'bg-white text-slate-800 rounded-bl-xs border border-slate-200/80'
                              }`}
                            >
                              <p className="whitespace-pre-wrap">{msg.text}</p>
                            </div>

                            {/* Timestamp & Status Metadata */}
                            <div className="flex items-center gap-1.5 mt-1 text-[10px] text-slate-400 px-1">
                              <span>
                                {new Date(msg.timestamp).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                              {isOutbound && (
                                <span className="flex items-center gap-0.5">
                                  {msg.status === 'sending' ? (
                                    <Clock className="w-2.5 h-2.5 animate-spin text-slate-400" />
                                  ) : msg.status === 'failed' ? (
                                    <AlertCircle className="w-2.5 h-2.5 text-rose-500" />
                                  ) : (
                                    <CheckCheck className="w-3 h-3 text-blue-500" />
                                  )}
                                  <span className="capitalize">{msg.status || 'Delivered'}</span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    </div>
                  ))
                )}
                <div ref={chatEndRef} />
              </div>

              {/* ── RICH COMPOSER (BOTTOM) ─────────────────────────────────── */}
              <div className="p-3 md:p-4 bg-white border-t border-slate-200 flex-shrink-0 z-10 shadow-xs">
                {/* Template Chips */}
                <div className="mb-2 flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                  <span className="text-[11px] text-slate-400 font-medium flex items-center gap-1 whitespace-nowrap">
                    <Sparkles className="w-3 h-3 text-amber-500" /> Quick Replies:
                  </span>
                  {TEMPLATES.map((tmpl, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleApplyTemplate(tmpl.text)}
                      className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-600 transition-colors whitespace-nowrap border border-slate-200/60"
                    >
                      {tmpl.title}
                    </button>
                  ))}
                </div>

                {/* Input Container */}
                <form
                  onSubmit={handleSendMessage}
                  className="rounded-xl border border-slate-300 focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-100 transition-all bg-white overflow-hidden"
                >
                  <textarea
                    ref={textareaRef}
                    rows={2}
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={`Type your reply to ${activeThread.contactName}... (Cmd+Enter to send)`}
                    className="w-full p-3 text-xs text-slate-800 placeholder-slate-400 border-none resize-none focus:outline-hidden focus:ring-0 leading-relaxed"
                  />

                  {/* Composer Footer: Line Selector, Char Counter & Send Button */}
                  <div className="px-3 py-2 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-3 text-xs">
                    {/* Sender Line Selector */}
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-slate-500 font-medium whitespace-nowrap">Send from:</span>
                      <select
                        value={selectedSenderLine}
                        onChange={(e) => setSelectedSenderLine(e.target.value)}
                        className="bg-white border border-slate-200 rounded-md py-1 px-2 text-[11px] font-semibold text-slate-700 focus:outline-hidden focus:ring-1 focus:ring-blue-500"
                      >
                        {/* Non-admins may only send from their own assigned line */}
                        {(isAdmin
                          ? COMPANY_LINES
                          : [{ phone: myAssignedNumber, label: myDisplayName ? `${myDisplayName} — My Line` : 'My Line' }]
                        ).map((line) => (
                          <option key={line.phone || 'unassigned'} value={line.phone}>
                            {line.label}{line.phone ? ` (${line.phone})` : ' — no line assigned'}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-3">
                      {/* Character & Segment Counter */}
                      <span
                        className={`text-[11px] font-mono ${
                          charCount > 160 ? 'text-amber-600 font-bold' : 'text-slate-400'
                        }`}
                        title="SMS standard: 160 characters per segment"
                      >
                        {charCount} / 160 • {segmentCount} {segmentCount === 1 ? 'seg' : 'segs'}
                      </span>

                      {/* Send Button */}
                      <button
                        type="submit"
                        disabled={!inputText.trim() || isSending}
                        className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-semibold shadow-xs transition-all active:scale-95 text-xs"
                      >
                        <span>{isSending ? 'Sending...' : 'Send'}</span>
                        <Send className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-400">
              <div className="w-16 h-16 rounded-2xl bg-blue-50 flex items-center justify-center text-blue-500 mb-4 shadow-xs">
                <MessageSquare className="w-8 h-8 stroke-[1.5]" />
              </div>
              <h3 className="text-base font-bold text-slate-700">Select a Conversation</h3>
              <p className="text-xs text-slate-500 max-w-sm mt-1">
                Choose a customer thread from the left to read and send messages, or click &quot;New Message&quot; to reach a client.
              </p>
              <button
                onClick={() => setShowNewMessageModal(true)}
                className="mt-4 flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition-all shadow-xs"
              >
                <Plus className="w-4 h-4" />
                Start New Message
              </button>
            </div>
          )}
        </main>

        {/* ── PANE 3: CONTACT CONTEXT SIDEBAR (RIGHT) ──────────────────────── */}
        {showPane3 && activeThread && (
          <aside className="w-80 flex-shrink-0 bg-white border-l border-slate-200 flex flex-col h-full overflow-y-auto custom-scrollbar z-10">
            {/* Header */}
            <div className="p-4 border-b border-slate-100 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-blue-600" /> Contact Profile
              </span>
              <button
                onClick={() => setShowPane3(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Profile Card */}
            <div className="p-5 flex flex-col items-center text-center border-b border-slate-100">
              <div
                className="w-16 h-16 rounded-2xl flex items-center justify-center text-white text-xl font-bold mb-3 shadow-md"
                style={{ backgroundColor: getAvatarColor(activeThread.contactName) }}
              >
                {activeThread.contactName.charAt(0).toUpperCase() || 'U'}
              </div>
              {(() => {
                const formatted = formatAustralianDisplay(activeThread.phoneNumber);
                const isNamed = Boolean(
                  activeThread.contactRecord?.name ||
                  (activeThread.contactName &&
                    activeThread.contactName !== formatted &&
                    activeThread.contactName !== activeThread.phoneNumber &&
                    !activeThread.contactName.startsWith('+') &&
                    !activeThread.contactName.startsWith('04'))
                );
                const title = isNamed ? (activeThread.contactRecord?.name || activeThread.contactName) : formatted;

                return (
                  <>
                    <h3 className="text-sm font-bold text-slate-800">{title}</h3>
                    {activeThread.companyName && (
                      <p className="text-xs font-medium text-slate-500 flex items-center gap-1 mt-0.5">
                        <Building2 className="w-3 h-3 text-slate-400" /> {activeThread.companyName}
                      </p>
                    )}
                    {isNamed ? (
                      <span className="mt-2 text-xs font-mono font-medium text-slate-600 bg-slate-100 px-2.5 py-0.5 rounded-full">
                        {formatted}
                      </span>
                    ) : (
                      <span className="mt-2 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200/80 px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                        Unsaved Contact
                      </span>
                    )}
                  </>
                );
              })()}

              {/* Action Buttons */}
              <div className="grid grid-cols-3 gap-2 w-full mt-4">
                <button
                  onClick={() => openDialer(activeThread.phoneNumber, activeThread.contactName)}
                  className="flex items-center justify-center gap-1 py-2 px-2 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold transition-colors"
                  title={`Call ${activeThread.contactName}`}
                >
                  <Phone className="w-3.5 h-3.5" /> Call
                </button>
                <button
                  onClick={() => setShowSaveContactModal(true)}
                  className="flex items-center justify-center gap-1 py-2 px-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 text-xs font-bold transition-colors shadow-2xs"
                  title={activeThread.contactRecord?.id ? 'Edit contact details in CRM' : 'Save phone number as a CRM contact'}
                >
                  <UserPlus className="w-3.5 h-3.5" /> {activeThread.contactRecord?.id ? 'Edit' : 'Save'}
                </button>
                <Link
                  to={`/quotes?phone=${encodeURIComponent(activeThread.phoneNumber)}`}
                  className="flex items-center justify-center gap-1 py-2 px-2 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold transition-colors"
                  title="Create freight quote"
                >
                  <FileText className="w-3.5 h-3.5" /> Quote
                </Link>
              </div>
            </div>

            {/* Detailed Info */}
            <div className="p-4 space-y-4 text-xs">
              <div>
                <span className="text-slate-400 font-medium block text-[11px] mb-1">Company Details</span>
                <p className="font-semibold text-slate-700">{activeThread.companyName || 'Not linked to company'}</p>
                {activeThread.contactRecord?.address && (
                  <p className="text-slate-500 text-[11px] mt-0.5">{activeThread.contactRecord.address}</p>
                )}
              </div>

              <div>
                <span className="text-slate-400 font-medium block text-[11px] mb-1">Active Line Routing</span>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-500">Last Received On:</span>
                    <span className="font-bold text-slate-700">
                      {COMPANY_LINES.find((l) => l.phone === activeThread.assignedNumber)?.short || 'Hume Line'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-500">DID Number:</span>
                    <span className="font-mono text-slate-600">{activeThread.assignedNumber || '+61361635013'}</span>
                  </div>
                </div>
              </div>

              <div>
                <span className="text-slate-400 font-medium block text-[11px] mb-1">Communication Summary</span>
                <div className="grid grid-cols-2 gap-2 text-center">
                  <div className="p-2 bg-slate-50 rounded-lg border border-slate-100">
                    <span className="text-[10px] text-slate-400 block">Total Messages</span>
                    <span className="text-sm font-bold text-slate-800">{activeThread.messages.length}</span>
                  </div>
                  <div className="p-2 bg-slate-50 rounded-lg border border-slate-100">
                    <span className="text-[10px] text-slate-400 block">Inbound</span>
                    <span className="text-sm font-bold text-emerald-600">
                      {activeThread.messages.filter((m) => m.direction === 'inbound').length}
                    </span>
                  </div>
                </div>
              </div>

              {activeThread.contactRecord?.id && (
                <div className="pt-2">
                  <Link
                    to={`/contacts/${activeThread.contactRecord.id}`}
                    className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 font-bold transition-colors"
                  >
                    <span>View Full CRM Record</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* ── NEW MESSAGE MODAL ─────────────────────────────────────────────── */}
      {showNewMessageModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-100 animate-in fade-in zoom-in duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center font-bold">
                  <MessageSquare className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-bold text-slate-800">Start New SMS Conversation</h3>
              </div>
              <button
                onClick={() => setShowNewMessageModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleStartNewThread} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Recipient Phone Number or Contact
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 0412 345 678 or +61412345678"
                  value={newMsgTarget}
                  onChange={(e) => setNewMsgTarget(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-hidden font-mono"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Supports Australian mobiles: 04XX XXX XXX or international +614XX XXX XXX
                </p>
              </div>

              {/* CRM Contact Quick Select */}
              {contacts.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">
                    Or select from CRM Contacts:
                  </label>
                  <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 custom-scrollbar">
                    {contacts
                      .filter((c) => c.phone || c.mobile)
                      .slice(0, 8)
                      .map((c) => (
                        <div
                          key={c.id}
                          onClick={() => setNewMsgTarget(c.phone || c.mobile)}
                          className="p-2 hover:bg-blue-50 cursor-pointer flex items-center justify-between text-xs"
                        >
                          <div>
                            <span className="font-bold text-slate-800">{c.name}</span>
                            {c.company && <span className="text-slate-400 ml-1">({c.company})</span>}
                          </div>
                          <span className="text-slate-500 font-mono text-[11px]">
                            {c.phone || c.mobile}
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Initial Message (Optional)
                </label>
                <textarea
                  rows={3}
                  placeholder="Type your message..."
                  value={newMsgInitialText}
                  onChange={(e) => setNewMsgInitialText(e.target.value)}
                  className="w-full p-2.5 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-hidden resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowNewMessageModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors shadow-xs"
                >
                  Open Thread
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── SAVE / EDIT CONTACT MODAL ─────────────────────────────────────── */}
      {showSaveContactModal && activeThread && (
        <CreateContactModal
          onClose={() => setShowSaveContactModal(false)}
          contactToEdit={
            activeThread.contactRecord || {
              phone: activeThread.phoneNumber,
              name:
                activeThread.contactName !== formatAustralianDisplay(activeThread.phoneNumber) &&
                activeThread.contactName !== activeThread.phoneNumber
                  ? activeThread.contactName
                  : '',
              company: activeThread.companyName || '',
            }
          }
          onSaved={(savedContact) => {
            setShowSaveContactModal(false);
            if (savedContact) {
              setContacts((prev) => {
                const idx = prev.findIndex(
                  (c) => c.id === savedContact.id || (c.phone && isPhoneMatching(c.phone, savedContact.phone))
                );
                if (idx >= 0) {
                  const updated = [...prev];
                  updated[idx] = { ...updated[idx], ...savedContact };
                  return updated;
                }
                return [...prev, savedContact];
              });
            }
            toast.success(`Contact ${savedContact?.name || 'record'} saved in CRM!`, { icon: '✅' });
          }}
        />
      )}
    </div>
  );
}
