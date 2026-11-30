import { useState, useEffect, useRef, useCallback } from 'react';
import CreateContactModal from '../components/CreateContactModal';
import ImportContactsModal from '../components/ImportContactsModal';
import { Search, Plus, Upload, Phone, Mail, Trash2, ChevronRight, Users, Building2, Filter, MoreHorizontal, Pencil, CalendarClock } from 'lucide-react';
import LastContactedLine from '../components/LastContactedLine';
import FollowUpModal from '../components/FollowUpModal';
import { db, collection, query, where, onSnapshot, doc, deleteDoc } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import { useSearchParams, useNavigate } from 'react-router-dom';
import OutboundCallModal from '../components/OutboundCallModal';
import { useDialer } from '../contexts/DialerContext';
import { toast } from '../lib/toast';
import ComposeModal from '../components/mailbox/ComposeModal';
import { integrationService } from '../lib/integrations';
import { apiFetch } from '../lib/api';
import LeadStageDropdown, { type LeadStatus } from '../components/telephony/LeadStageDropdown';
import ReviewRatingDropdown, { type ReviewRating } from '../components/common/ReviewRatingDropdown';
import { setDoc, updateDoc } from 'firebase/firestore';
import { isContactAssignedToUser } from '../lib/userScope';

// ── Contact Avatar with company logo fetch ─────────────────────────
function Avatar({ contact }: { contact: any }) {
  const [err, setErr] = useState(false);

  const domain = (() => {
    let url = contact.website || '';
    if (!url && contact.email?.includes('@')) {
      const d = contact.email.split('@')[1];
      if (!['gmail.com','yahoo.com','hotmail.com','outlook.com','icloud.com','me.com'].includes(d?.toLowerCase())) url = d;
    }
    if (!url) return null;
    try { return new URL(url.startsWith('http') ? url : `https://${url}`).hostname.replace('www.', ''); }
    catch { return null; }
  })();

  const initials = (contact.name || contact.company || '?').charAt(0).toUpperCase();
  const colors = ['#f97316','#3b82f6','#8b5cf6','#22c55e','#ec4899','#06b6d4','#f59e0b','#6366f1'];
  const color = colors[(contact.name || '').charCodeAt(0) % colors.length];

  if (domain && !err) {
    return (
      <img
        src={`https://logo.clearbit.com/${domain}?size=80`}
        alt={contact.name}
        onError={() => setErr(true)}
        style={{ width: 38, height: 38, borderRadius: 10, objectFit: 'cover', border: '1px solid rgba(0,0,0,0.08)', background: '#fff', flexShrink: 0 }}
      />
    );
  }

  return (
    <div style={{
      width: 38, height: 38, borderRadius: 10, flexShrink: 0,
      background: `${color}18`,
      border: `1.5px solid ${color}30`,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: 15, fontWeight: 800, color,
    }}>
      {initials}
    </div>
  );
}

// ── Type badge ──────────────────────────────────────────────────────
function TypeBadge({ contact }: { contact: any }) {
  const type = contact.contactType || contact.type || 'contact';
  const map: Record<string, { label: string; bg: string; color: string; border?: string }> = {
    Carrier:  { label: 'Carrier',  bg: '#fafaf9', color: '#57534e', border: '#e7e5e4' },
    Shipper:  { label: 'Shipper',  bg: '#f8fafc', color: '#475569', border: '#e2e8f0' },
    carrier:  { label: 'Carrier',  bg: '#fafaf9', color: '#57534e', border: '#e7e5e4' },
    lead:     { label: 'Lead',     bg: '#fdf4ff', color: '#86198f', border: '#fae8ff' },
    client:   { label: 'Client',   bg: '#f0fdfa', color: '#0f766e', border: '#ccfbf1' },
    contact:  { label: 'Contact',  bg: '#f8fafc', color: '#475569', border: '#e2e8f0' },
  };
  const { label, bg, color, border } = map[type] || map.contact;
  return (
    <span style={{
      fontSize: 11, fontWeight: 600, padding: '2px 8px',
      borderRadius: 6, background: bg, color,
      border: `1px solid ${border || '#e2e8f0'}`,
      letterSpacing: '-0.01em'
    }}>
      {label}
    </span>
  );
}

export default function Contacts() {
  const { user } = useAuth();
  const { canSeeAllData, myTeamMemberIds, isAdmin } = useRole();
  const { openDialer } = useDialer();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const [contacts, setContacts]     = useState<any[]>(() => {
    try {
      const cached = localStorage.getItem(`crm_contacts_${user?.uid || 'active'}`);
      if (cached) return JSON.parse(cached);
    } catch (e) {}
    return [];
  });
  const backendContactsRef = useRef<any[]>([]);
  const [isModalOpen, setIsModalOpen]   = useState(false);
  const [editingContact, setEditingContact] = useState<any | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [searchQuery, setSearchQuery]   = useState(() => {
    const urlVal = searchParams.get('search');
    if (urlVal !== null) return urlVal;
    return sessionStorage.getItem('crm_contacts_search') || '';
  });
  const [callTarget, setCallTarget]     = useState<{ number: string; name: string } | null>(null);
  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());
  const [activeTypeFilter, setActiveTypeFilter] = useState<string>(() => {
    const urlType = searchParams.get('type');
    if (urlType !== null) return urlType;
    return sessionStorage.getItem('crm_contacts_type_filter') || 'all';
  });
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeDefaultTo, setComposeDefaultTo] = useState('');
  const [followUpContact, setFollowUpContact] = useState<any | null>(null);
  const [activeView, setActiveView] = useState<'all' | 'never' | 'week' | 'nofollowup' | 'quiet'>('all');
  const [openTaskContactIds, setOpenTaskContactIds] = useState<Set<string>>(new Set());

  // Open follow-ups per contact — powers the "No follow-up set" smart view.
  useEffect(() => {
    const unsub = onSnapshot(
      query(collection(db, 'tasks'), where('status', '==', 'open')),
      (snap) => {
        const ids = new Set<string>();
        snap.docs.forEach((d: any) => {
          const t = d.data();
          if (t.linkedType === 'contact' && t.linkedId) ids.add(t.linkedId);
        });
        setOpenTaskContactIds(ids);
      },
      () => {}
    );
    return unsub;
  }, []);

  const scrollRestoredRef = useRef(false);

  const connectedAccount = integrationService.getAccount('microsoft') || integrationService.getAccount('google');

  const handleEmailClick = (e: React.MouseEvent, email: string) => {
    e.stopPropagation();
    if (!connectedAccount) {
      toast.error('Please connect an email account in Mailbox first.');
      return;
    }
    setComposeDefaultTo(email);
    setComposeOpen(true);
  };

  const handleSearchChange = (val: string) => {
    setSearchQuery(val);
    sessionStorage.setItem('crm_contacts_search', val);
  };

  const handleTypeFilterChange = (filterKey: string) => {
    setActiveTypeFilter(filterKey);
    sessionStorage.setItem('crm_contacts_type_filter', filterKey);
  };

  const handleContactRowClick = (contact: any) => {
    const mainElem = document.querySelector('main');
    const scrollPos = mainElem ? mainElem.scrollTop : window.scrollY;
    sessionStorage.setItem('crm_contacts_scroll_top', String(scrollPos));
    sessionStorage.setItem('crm_last_viewed_contact_id', contact.id);
    navigate(`/contacts/${contact.id}`, { state: { contact } });
  };

  const handleStageChange = async (contact: any, newStatus: LeadStatus) => {
    if (!contact?.id) return;

    // 1. Optimistic UI update in component state
    setContacts(prev => prev.map(c => c.id === contact.id ? { ...c, leadStage: newStatus, status: newStatus } : c));

    // 2. Synchronously update backendContactsRef to prevent onSnapshot from reverting state
    backendContactsRef.current = backendContactsRef.current.map(c => 
      c.id === contact.id ? { ...c, leadStage: newStatus, status: newStatus } : c
    );

    // 3. Update localStorage cache
    try {
      const storageKey = `crm_contacts_${user?.uid || 'active'}`;
      const cached = localStorage.getItem(storageKey);
      if (cached) {
        const list = JSON.parse(cached);
        const updatedList = list.map((c: any) => c.id === contact.id ? { ...c, leadStage: newStatus, status: newStatus } : c);
        localStorage.setItem(storageKey, JSON.stringify(updatedList));
      }
      localStorage.setItem('crm_cached_contact_' + contact.id, JSON.stringify({ ...contact, leadStage: newStatus, status: newStatus }));
    } catch (e) {}

    // 4. Update backend API (which automatically syncs to cold calling leads)
    try {
      const res = await apiFetch(`/api/contacts/${contact.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ leadStage: newStatus, status: newStatus })
      });
      if (res.ok) {
        toast.success(`Lead stage updated`);
      } else {
        console.warn('[Contacts] Backend PATCH status:', res.status);
      }
    } catch (err) {
      console.warn('[Contacts] Stage update warning:', err);
    }

    // 5. Update Firestore with setDoc merge: true
    try {
      await setDoc(doc(db, 'contacts', contact.id), {
        ...contact,
        leadStage: newStatus,
        status: newStatus,
        updatedAt: new Date().toISOString()
      }, { merge: true });
    } catch (e) {
      console.warn('[Contacts] Firestore setDoc error:', e);
    }
  };

  const handleRatingChange = async (contact: any, newRating: ReviewRating | null) => {
    if (!contact?.id) return;

    // 1. Optimistic UI update in component state
    setContacts(prev => prev.map(c => c.id === contact.id ? { ...c, rating: newRating, reviewRating: newRating } : c));

    // 2. Synchronously update backendContactsRef to prevent onSnapshot from reverting state
    backendContactsRef.current = backendContactsRef.current.map(c => 
      c.id === contact.id ? { ...c, rating: newRating, reviewRating: newRating } : c
    );

    // 3. Update localStorage cache
    try {
      const storageKey = `crm_contacts_${user?.uid || 'active'}`;
      const cached = localStorage.getItem(storageKey);
      if (cached) {
        const list = JSON.parse(cached);
        const updatedList = list.map((c: any) => c.id === contact.id ? { ...c, rating: newRating, reviewRating: newRating } : c);
        localStorage.setItem(storageKey, JSON.stringify(updatedList));
      }
      localStorage.setItem('crm_cached_contact_' + contact.id, JSON.stringify({ ...contact, rating: newRating, reviewRating: newRating }));
    } catch (e) {}

    // 4. Update backend API (which automatically syncs to cold calling leads)
    try {
      const res = await apiFetch(`/api/contacts/${contact.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ rating: newRating, reviewRating: newRating })
      });
      if (res.ok) {
        toast.success(`Contact review updated`);
      } else {
        console.warn('[Contacts] Backend rating PATCH status:', res.status);
      }
    } catch (err) {
      console.warn('[Contacts] Rating update warning:', err);
    }

    // 5. Update Firestore with setDoc merge: true
    try {
      await setDoc(doc(db, 'contacts', contact.id), {
        ...contact,
        rating: newRating,
        reviewRating: newRating,
        updatedAt: new Date().toISOString()
      }, { merge: true });
    } catch (e) {
      console.warn('[Contacts] Firestore rating setDoc error:', e);
    }
  };

  useEffect(() => {
    const urlQuery = searchParams.get('search');
    if (urlQuery !== null) {
      const timer = setTimeout(() => {
        setSearchQuery(urlQuery);
        sessionStorage.setItem('crm_contacts_search', urlQuery);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [searchParams]);

  // Robust merger function to ensure backend leads and Firestore contacts are preserved
  const mergeContacts = useCallback((backendList: any[], firestoreList: any[]) => {
    const map = new Map<string, any>();
    // 1. First add backend leads/contacts
    backendList.forEach((c: any) => {
      if (c && c.id) map.set(c.id, c);
    });
    // 2. Overlay Firestore contacts
    firestoreList.forEach((c: any) => {
      if (c && c.id) {
        if (isAdmin) {
          map.set(c.id, c);
        } else {
          const isForam = user?.uid === 'gy9cThP0Y3O4lENZjY45fdM2KG32' || (user?.email || '').toLowerCase() === 'foram@humefreight.com.au';
          const isMeshwa = user?.uid === 'mEshWa7yAsbVzcS7MQoe4CciHE32' || (user?.email || '').toLowerCase() === 'meshwa@humefreight.com.au';
          const isCarrier = (c.contactType || c.type || '').toLowerCase() === 'carrier';
          // Never assign carrier contacts to Foram or Meshwa's lead list
          if ((isForam || isMeshwa) && isCarrier) return;

          const isAssigned = c.userId === user?.uid || 
                             c.assignedTo === user?.uid || 
                             (user?.email && c.assignedToEmail?.toLowerCase() === user.email.toLowerCase()) ||
                             isContactAssignedToUser(c, user);
          if (isAssigned) {
            map.set(c.id, c);
          }
        }
      }
    });
    return Array.from(map.values());
  }, [user, isAdmin]);

  // Real-time Firestore sync that merges seamlessly without clearing out contacts
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'contacts'));
    return onSnapshot(q, 
      snap => {
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as any));
        setContacts(prev => {
          const base = backendContactsRef.current.length > 0 ? backendContactsRef.current : prev;
          return mergeContacts(base, list);
        });
      },
      err => console.error("Contacts onSnapshot error:", err)
    );
  }, [user, canSeeAllData, isAdmin, mergeContacts]);

  // Dual-layer hydration from backend API for instant guaranteed 100 leads availability
  useEffect(() => {
    if (!user) return;
    apiFetch('/api/contacts')
      .then(res => res.json())
      .then(data => {
        if (data?.contacts && Array.isArray(data.contacts)) {
          backendContactsRef.current = data.contacts;
          try {
            localStorage.setItem(`crm_contacts_${user.uid}`, JSON.stringify(data.contacts));
          } catch (e) {}
          setContacts(prev => mergeContacts(data.contacts, prev));
        }
      })
      .catch(err => console.warn('[Contacts] Backend contacts fetch notice:', err));
  }, [user, isAdmin, mergeContacts]);

  const visibleContacts = contacts.filter(c => {
    if (!isAdmin) {
      const isForam = user?.uid === 'gy9cThP0Y3O4lENZjY45fdM2KG32' || (user?.email || '').toLowerCase() === 'foram@humefreight.com.au';
      const isMeshwa = user?.uid === 'mEshWa7yAsbVzcS7MQoe4CciHE32' || (user?.email || '').toLowerCase() === 'meshwa@humefreight.com.au';
      const isCarrier = (c.contactType || c.type || '').toLowerCase() === 'carrier';
      // Explicit requirement: Remove carrier contacts from Foram and Meshwa accounts; only their assigned leads should be there
      if ((isForam || isMeshwa) && isCarrier) return false;

      return (
        c.userId === user?.uid ||
        c.assignedTo === user?.uid ||
        (user?.email && c.assignedToEmail?.toLowerCase() === user.email.toLowerCase()) ||
        isContactAssignedToUser(c, user)
      );
    }
    return true;
  });

  const DAY_MS = 24 * 3600 * 1000;
  const filtered = visibleContacts.filter(c => {
    if (activeTypeFilter !== 'all') {
      const t = (c.contactType || c.type || '').toLowerCase();
      if (t !== activeTypeFilter.toLowerCase()) return false;
    }
    // Smart views (HubSpot-style pipeline hygiene)
    if (activeView !== 'all') {
      const lastMs = c.lastContactedAt ? new Date(c.lastContactedAt).getTime() : 0;
      if (activeView === 'never') { if (lastMs) return false; }
      else if (activeView === 'week') { if (!lastMs || Date.now() - lastMs > 7 * DAY_MS) return false; }
      else if (activeView === 'nofollowup') { if (!lastMs || openTaskContactIds.has(c.id)) return false; }
      else if (activeView === 'quiet') { if (!lastMs || Date.now() - lastMs <= 30 * DAY_MS) return false; }
    }
    if (!searchQuery.trim()) return true;
    const term = searchQuery.toLowerCase();
    const cleanTerm = term.replace(/\D/g, '');
    const cleanPhone = (c.phone || '').replace(/\D/g, '');
    return (
      (c.name || '').toLowerCase().includes(term) ||
      (c.email || '').toLowerCase().includes(term) ||
      (c.company || '').toLowerCase().includes(term) ||
      (cleanTerm && cleanPhone && cleanPhone.includes(cleanTerm))
    );
  });

  const handleDelete = async (id: string, name: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm(`Delete "${name}"?`)) return;
    try { await deleteDoc(doc(db, 'contacts', id)); toast.success(`Deleted ${name}`); }
    catch (err: any) { toast.error('Failed to delete: ' + err.message); }
  };

  // Restore scroll position and spotlight contact when navigating back
  useEffect(() => {
    if (contacts.length === 0 || scrollRestoredRef.current) return;
    const lastId = sessionStorage.getItem('crm_last_viewed_contact_id');
    const lastScrollTop = sessionStorage.getItem('crm_contacts_scroll_top');

    if (!lastId && !lastScrollTop) return;

    const timer = setTimeout(() => {
      scrollRestoredRef.current = true;
      if (lastId) {
        const el = document.getElementById(`contact-row-${lastId}`);
        if (el) {
          el.scrollIntoView({ block: 'center', behavior: 'auto' });
          el.style.transition = 'background-color 0.4s ease';
          const prevBg = el.style.backgroundColor;
          el.style.backgroundColor = '#fed7aa';
          setTimeout(() => {
            el.style.backgroundColor = prevBg;
          }, 1500);
          return;
        }
      }
      if (lastScrollTop) {
        const mainElem = document.querySelector('main');
        if (mainElem) {
          mainElem.scrollTop = parseInt(lastScrollTop, 10);
        } else {
          window.scrollTo(0, parseInt(lastScrollTop, 10));
        }
      }
    }, 80);

    return () => clearTimeout(timer);
  }, [contacts, filtered.length]);

  const typeFilters = [
    { key: 'all',    label: 'All', count: visibleContacts.length },
    ...(visibleContacts.some(c => (c.contactType || c.type || '').toLowerCase() === 'carrier') ? [
      { key: 'carrier', label: 'Carriers', count: visibleContacts.filter(c => (c.contactType || c.type || '').toLowerCase() === 'carrier').length }
    ] : []),
    ...(visibleContacts.some(c => (c.contactType || '').toLowerCase() === 'shipper') ? [
      { key: 'shipper', label: 'Shippers', count: visibleContacts.filter(c => (c.contactType || '').toLowerCase() === 'shipper').length }
    ] : []),
    ...(visibleContacts.some(c => (c.type || '').toLowerCase() === 'client') ? [
      { key: 'client', label: 'Clients', count: visibleContacts.filter(c => (c.type || '').toLowerCase() === 'client').length }
    ] : []),
    ...(visibleContacts.some(c => (c.contactType || c.type || '').toLowerCase() === 'lead') || isAdmin ? [
      { key: 'lead', label: 'Leads', count: visibleContacts.filter(c => (c.contactType || c.type || '').toLowerCase() === 'lead').length }
    ] : [])
  ];

  return (
    <div className="min-h-screen" style={{ background: 'var(--color-bg)' }}>
      <div className="max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-6 pb-24">

        {/* ── Page Header ── */}
        <div className="fade-up" style={{ marginBottom: 24, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
          <div>
            <nav style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#94a3b8', marginBottom: 6 }}>
              <span style={{ fontWeight: 600 }}>CRM</span>
              <ChevronRight size={12} />
              <span style={{ color: '#f97316', fontWeight: 700 }}>Contacts</span>
            </nav>
            <h1 style={{ fontSize: 26, fontWeight: 900, color: '#0f172a', letterSpacing: '-0.04em', margin: 0, lineHeight: 1.1 }}>
              Contacts
            </h1>
            <p style={{ color: '#64748b', fontSize: 13, marginTop: 5, fontWeight: 500 }}>
              {visibleContacts.length.toLocaleString()} total contacts
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              onClick={() => setIsImportOpen(true)}
              style={{
                display: 'flex', alignItems: 'center', gap: 7,
                padding: '8px 16px', background: '#fff',
                border: '1px solid rgba(0,0,0,0.08)', borderRadius: 10,
                fontSize: 13, fontWeight: 700, color: '#374151',
                cursor: 'pointer', boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
                transition: 'all 0.2s',
              }}
            >
              <Upload size={14} /> Import
            </button>
            <button
              onClick={() => setIsModalOpen(true)}
              className="btn-brand"
              style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '8px 18px', fontSize: 13 }}
            >
              <Plus size={15} strokeWidth={2.5} /> Create contact
            </button>
          </div>
        </div>

        {/* ── Toolbar: search + type filter tabs ── */}
        <div
          className="fade-up"
          style={{
            background: '#fff',
            border: '1px solid rgba(0,0,0,0.07)',
            borderRadius: 16,
            padding: '14px 16px',
            marginBottom: 16,
            boxShadow: '0 1px 4px rgba(0,0,0,0.04)',
            animationDelay: '0.04s',
          }}
        >
          {/* Search row */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <div style={{ position: 'relative', flex: 1, maxWidth: 380 }}>
              <Search size={14} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', pointerEvents: 'none' }} />
              <input
                type="text"
                placeholder="Search by name, email, phone, company…"
                value={searchQuery}
                onChange={e => handleSearchChange(e.target.value)}
                style={{
                  width: '100%', paddingLeft: 34, paddingRight: 14,
                  paddingTop: 8, paddingBottom: 8,
                  background: '#f8fafc', border: '1.5px solid rgba(0,0,0,0.07)',
                  borderRadius: 10, fontSize: 13, fontWeight: 500, color: '#0f172a',
                  outline: 'none', transition: 'border 0.2s, box-shadow 0.2s',
                }}
                onFocus={e => { e.currentTarget.style.borderColor = '#f97316'; e.currentTarget.style.boxShadow = '0 0 0 3px rgba(249,115,22,0.1)'; }}
                onBlur={e => { e.currentTarget.style.borderColor = 'rgba(0,0,0,0.07)'; e.currentTarget.style.boxShadow = 'none'; }}
              />
            </div>

            {selectedRows.size > 0 && (
              <span style={{ fontSize: 12, fontWeight: 700, color: '#f97316', background: '#fff7ed', padding: '4px 12px', borderRadius: 99, border: '1px solid #fed7aa' }}>
                {selectedRows.size} selected
              </span>
            )}
          </div>

          {/* Type filter tabs */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {typeFilters.map(f => (
              <button
                key={f.key}
                onClick={() => handleTypeFilterChange(f.key)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  padding: '5px 14px', borderRadius: 99,
                  fontSize: 12.5, fontWeight: 700,
                  cursor: 'pointer', transition: 'all 0.15s',
                  background: activeTypeFilter === f.key ? '#0f172a' : '#f8fafc',
                  color: activeTypeFilter === f.key ? '#fff' : '#64748b',
                  border: activeTypeFilter === f.key ? '1.5px solid #0f172a' : '1.5px solid rgba(0,0,0,0.07)',
                }}
              >
                {f.label}
                <span style={{
                  fontSize: 10.5, fontWeight: 800, minWidth: 18,
                  textAlign: 'center', lineHeight: 1,
                  background: activeTypeFilter === f.key ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.06)',
                  padding: '2px 5px', borderRadius: 99,
                }}>
                  {f.count}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Smart views */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
          {([
            { key: 'all', label: 'All activity', count: visibleContacts.length },
            { key: 'never', label: 'Never contacted', count: visibleContacts.filter(c => !c.lastContactedAt).length },
            { key: 'week', label: 'Contacted this week', count: visibleContacts.filter(c => c.lastContactedAt && Date.now() - new Date(c.lastContactedAt).getTime() <= 7 * DAY_MS).length },
            { key: 'nofollowup', label: 'No follow-up set', count: visibleContacts.filter(c => c.lastContactedAt && !openTaskContactIds.has(c.id)).length },
            { key: 'quiet', label: 'Gone quiet (30d+)', count: visibleContacts.filter(c => c.lastContactedAt && Date.now() - new Date(c.lastContactedAt).getTime() > 30 * DAY_MS).length },
          ] as const).map(v => (
            <button
              key={v.key}
              onClick={() => setActiveView(v.key)}
              style={{
                display: 'flex', alignItems: 'center', gap: 6,
                padding: '5px 14px', borderRadius: 99,
                fontSize: 12.5, fontWeight: 700,
                cursor: 'pointer', transition: 'all 0.15s',
                background: activeView === v.key ? '#4f46e5' : '#eef2ff',
                color: activeView === v.key ? '#fff' : '#4f46e5',
                border: activeView === v.key ? '1.5px solid #4f46e5' : '1.5px solid transparent',
              }}
            >
              {v.label}
              <span style={{
                fontSize: 10.5, fontWeight: 800, minWidth: 18,
                textAlign: 'center', lineHeight: 1,
                background: activeView === v.key ? 'rgba(255,255,255,0.2)' : 'rgba(79,70,229,0.12)',
                padding: '2px 5px', borderRadius: 99,
              }}>
                {v.count}
              </span>
            </button>
          ))}
        </div>

        {/* ── Contacts Table ── */}
        <div
          className="fade-up"
          style={{
            background: '#fff',
            border: '1px solid rgba(0,0,0,0.07)',
            borderRadius: 16,
            overflow: 'hidden',
            boxShadow: '0 1px 4px rgba(0,0,0,0.04)',
            animationDelay: '0.08s',
          }}
        >
          {/* Desktop Table View */}
          {filtered.length > 0 && (
            <div className="hidden md:block overflow-x-auto">
              <div style={{
                display: 'grid',
                gridTemplateColumns: '36px 1.8fr 1.3fr 1fr 1fr 1.2fr 1.2fr 104px',
                alignItems: 'center',
                padding: '10px 20px',
                borderBottom: '1px solid #f1f5f9',
                background: '#fafbfc',
              }}>
                <div>
                  <input
                    type="checkbox"
                    checked={selectedRows.size === filtered.length && filtered.length > 0}
                    onChange={() => {
                      if (selectedRows.size === filtered.length) setSelectedRows(new Set());
                      else setSelectedRows(new Set(filtered.map(c => c.id)));
                    }}
                    style={{ width: 14, height: 14, cursor: 'pointer', accentColor: '#f97316' }}
                  />
                </div>
                {['Name', 'Email', 'Phone', 'Company', 'Lead Stage', 'Review', ''].map(h => (
                  <p key={h} style={{ fontSize: 10.5, fontWeight: 800, color: '#94a3b8', letterSpacing: '0.08em', textTransform: 'uppercase', margin: 0 }}>
                    {h}
                  </p>
                ))}
              </div>

              {/* Rows */}
              {filtered.map((contact, i) => (
                <div
                  key={contact.id}
                  id={`contact-row-${contact.id}`}
                  onClick={() => handleContactRowClick(contact)}
                  className="group"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '36px 1.8fr 1.3fr 1fr 1fr 1.2fr 1.2fr 104px',
                    alignItems: 'center',
                    padding: '12px 20px',
                    borderBottom: i < filtered.length - 1 ? '1px solid #f8fafc' : 'none',
                    cursor: 'pointer',
                    transition: 'background 0.12s',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.background = '#fafbfc')}
                  onMouseLeave={e => (e.currentTarget.style.background = '')}
                >
                  {/* Checkbox */}
                  <div onClick={e => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selectedRows.has(contact.id)}
                      onChange={() => {
                        const s = new Set(selectedRows);
                        if (s.has(contact.id)) {
                          s.delete(contact.id);
                        } else {
                          s.add(contact.id);
                        }
                        setSelectedRows(s);
                      }}
                      style={{ width: 14, height: 14, cursor: 'pointer', accentColor: '#f97316' }}
                    />
                  </div>

                  {/* Name + avatar */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
                    <Avatar contact={contact} />
                    <div style={{ minWidth: 0 }}>
                      <p style={{ fontSize: 13.5, fontWeight: 700, color: '#0f172a', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {contact.name || '—'}
                      </p>
                      <TypeBadge contact={contact} />
                      <div style={{ marginTop: 2 }}>
                        <LastContactedLine record={contact} />
                      </div>
                    </div>
                  </div>

                  {/* Email */}
                  <p style={{ fontSize: 12.5, color: '#64748b', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }}>
                    {contact.email || <span style={{ color: '#d1d5db' }}>—</span>}
                  </p>

                  {/* Phone */}
                  <div onClick={e => e.stopPropagation()}>
                    {contact.phone ? (
                      user ? (
                        <button
                          onClick={() => openDialer(contact.phone, `${contact.name || 'Contact'}${contact.company ? ' (' + contact.company + ')' : ''}`, 'outbound')}
                          style={{
                            display: 'flex', alignItems: 'center', gap: 5,
                            fontSize: 12.5, fontWeight: 600, color: '#f97316',
                            background: '#fff7ed', padding: '4px 10px', borderRadius: 8,
                            border: '1px solid #fed7aa', cursor: 'pointer',
                            transition: 'all 0.15s',
                          }}
                          title={`Call ${contact.name || 'contact'} with CRM Dialer`}
                          onMouseEnter={e => { e.currentTarget.style.background = '#f97316'; e.currentTarget.style.color = '#fff'; }}
                          onMouseLeave={e => { e.currentTarget.style.background = '#fff7ed'; e.currentTarget.style.color = '#f97316'; }}
                        >
                          <Phone size={11} />
                          {contact.phone}
                        </button>
                      ) : (
                        <a
                          href={`tel:${contact.phone}`}
                          onClick={e => e.stopPropagation()}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: 5,
                            fontSize: 12.5, fontWeight: 500, color: '#475569',
                            textDecoration: 'none'
                          }}
                          title={`Phone: ${contact.phone}`}
                        >
                          <Phone size={11} className="text-slate-400" />
                          {contact.phone}
                        </a>
                      )
                    ) : (
                      <span style={{ color: '#d1d5db', fontSize: 12 }}>—</span>
                    )}
                  </div>

                  {/* Company */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    {contact.company ? (
                      <>
                        <Building2 size={11} style={{ color: '#94a3b8', flexShrink: 0 }} />
                        <span style={{ fontSize: 12.5, color: '#374151', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {contact.company}
                        </span>
                      </>
                    ) : (
                      <span style={{ color: '#d1d5db', fontSize: 12 }}>—</span>
                    )}
                  </div>

                  {/* Lead Stage */}
                  <div onClick={e => e.stopPropagation()} style={{ minWidth: 0 }}>
                    <LeadStageDropdown
                      currentStatus={contact.leadStage || contact.status}
                      onSelectStage={(newSt) => handleStageChange(contact, newSt)}
                      size="sm"
                    />
                  </div>

                  {/* Review / Rating */}
                  <div onClick={e => e.stopPropagation()} style={{ minWidth: 0 }}>
                    <ReviewRatingDropdown
                      currentRating={contact.rating || contact.reviewRating}
                      onSelectRating={(newR) => handleRatingChange(contact, newR)}
                      size="sm"
                      showStars
                    />
                  </div>

                  {/* Actions */}
                  <div
                    className="opacity-70 group-hover:opacity-100"
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4, transition: 'opacity 0.15s' }}
                    onClick={e => e.stopPropagation()}
                  >
                    <button
                      onClick={e => {
                        e.stopPropagation();
                        setFollowUpContact(contact);
                      }}
                      style={{ width: 28, height: 28, borderRadius: 7, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b', cursor: 'pointer', background: 'transparent', border: 'none', transition: 'all 0.15s' }}
                      onMouseEnter={e => { e.currentTarget.style.background = '#eef2ff'; e.currentTarget.style.color = '#4f46e5'; }}
                      onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#64748b'; }}
                      title="Set follow-up"
                    >
                      <CalendarClock size={13} />
                    </button>
                    <button
                      onClick={e => {
                        e.stopPropagation();
                        setEditingContact(contact);
                      }}
                      style={{ width: 28, height: 28, borderRadius: 7, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b', cursor: 'pointer', background: 'transparent', border: 'none', transition: 'all 0.15s' }}
                      onMouseEnter={e => { e.currentTarget.style.background = '#fff7ed'; e.currentTarget.style.color = '#f97316'; }}
                      onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#64748b'; }}
                      title="Edit contact info"
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      onClick={e => handleEmailClick(e, contact.email)}
                      style={{ width: 28, height: 28, borderRadius: 7, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8', cursor: 'pointer', background: 'transparent', border: 'none', transition: 'all 0.15s' }}
                      onMouseEnter={e => { e.currentTarget.style.background = '#eff6ff'; e.currentTarget.style.color = '#3b82f6'; }}
                      onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#94a3b8'; }}
                      title="Email"
                    >
                      <Mail size={13} />
                    </button>
                    <button
                      onClick={e => handleDelete(contact.id, contact.name, e)}
                      style={{ width: 28, height: 28, borderRadius: 7, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8', cursor: 'pointer', background: 'transparent', border: 'none', transition: 'all 0.15s' }}
                      onMouseEnter={e => { e.currentTarget.style.background = '#fef2f2'; e.currentTarget.style.color = '#ef4444'; }}
                      onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#94a3b8'; }}
                      title="Delete"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Mobile Card View */}
          {filtered.length > 0 && (
            <div className="block md:hidden divide-y divide-slate-100">
              {filtered.map(contact => (
                <div
                  key={contact.id}
                  id={`contact-row-${contact.id}`}
                  onClick={() => handleContactRowClick(contact)}
                  className="p-3.5 active:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div onClick={e => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedRows.has(contact.id)}
                          onChange={() => {
                            const s = new Set(selectedRows);
                            if (s.has(contact.id)) s.delete(contact.id);
                            else s.add(contact.id);
                            setSelectedRows(s);
                          }}
                          style={{ width: 15, height: 15, cursor: 'pointer', accentColor: '#f97316' }}
                        />
                      </div>
                      <Avatar contact={contact} />
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">
                          {contact.name || '—'}
                        </p>
                        <TypeBadge contact={contact} />
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                      <button
                        onClick={e => {
                          e.stopPropagation();
                          setEditingContact(contact);
                        }}
                        className="p-1.5 text-slate-400 hover:text-orange-500 rounded-lg"
                        title="Edit"
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        onClick={e => handleDelete(contact.id, contact.name, e)}
                        className="p-1.5 text-slate-400 hover:text-rose-500 rounded-lg"
                        title="Delete"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5 text-xs text-slate-600 pl-7">
                    {contact.company && (
                      <div className="flex items-center gap-2">
                        <Building2 size={13} className="text-slate-400 shrink-0" />
                        <span className="font-semibold text-slate-800 truncate">{contact.company}</span>
                      </div>
                    )}
                    {contact.email && (
                      <div className="flex items-center gap-2">
                        <Mail size={13} className="text-slate-400 shrink-0" />
                        <button
                          onClick={e => handleEmailClick(e, contact.email)}
                          className="text-slate-600 hover:text-blue-600 truncate underline text-left"
                        >
                          {contact.email}
                        </button>
                      </div>
                    )}
                    {contact.phone && (
                      <div className="flex items-center gap-2 pt-1" onClick={e => e.stopPropagation()}>
                        {user ? (
                          <button
                            onClick={() => openDialer(contact.phone, `${contact.name || 'Contact'}${contact.company ? ' (' + contact.company + ')' : ''}`, 'outbound')}
                            className="inline-flex items-center gap-1.5 px-3 py-1 bg-orange-50 text-orange-600 border border-orange-200 rounded-lg font-bold text-xs"
                          >
                            <Phone size={12} /> Call: {contact.phone}
                          </button>
                        ) : (
                          <a
                            href={`tel:${contact.phone}`}
                            onClick={e => e.stopPropagation()}
                            className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg font-bold text-xs"
                          >
                            <Phone size={12} /> Call: {contact.phone}
                          </a>
                        )}
                      </div>
                    )}
                    <div className="pt-2 flex items-center justify-between" onClick={e => e.stopPropagation()}>
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Stage:</span>
                      <LeadStageDropdown
                        currentStatus={contact.leadStage || contact.status}
                        onSelectStage={(newSt) => handleStageChange(contact, newSt)}
                        size="sm"
                      />
                    </div>
                    <div className="pt-1.5 flex items-center justify-between" onClick={e => e.stopPropagation()}>
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Review:</span>
                      <ReviewRatingDropdown
                        currentRating={contact.rating || contact.reviewRating}
                        onSelectRating={(newR) => handleRatingChange(contact, newR)}
                        size="sm"
                        showStars
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Footer count */}
          {filtered.length > 0 && (
            <div style={{ padding: '12px 20px', borderTop: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <p style={{ fontSize: 12, color: '#94a3b8', fontWeight: 600, margin: 0 }}>
                Showing <strong style={{ color: '#374151' }}>{filtered.length}</strong> of <strong style={{ color: '#374151' }}>{visibleContacts.length}</strong> contacts
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Modals */}
      {isModalOpen && (
        <CreateContactModal 
          onClose={() => setIsModalOpen(false)} 
          onSaved={(newC) => setContacts(prev => [newC, ...prev])}
        />
      )}
      {editingContact && (
        <CreateContactModal
          contactToEdit={editingContact}
          onClose={() => setEditingContact(null)}
          onSaved={(updatedC) => {
            setContacts(prev => prev.map(c => c.id === updatedC.id ? { ...c, ...updatedC } : c));
          }}
        />
      )}
      {isImportOpen && <ImportContactsModal onClose={() => setIsImportOpen(false)} />}
      {callTarget && <OutboundCallModal toNumber={callTarget.number} toName={callTarget.name} onClose={() => setCallTarget(null)} />}
      {followUpContact && (
        <FollowUpModal
          onClose={() => setFollowUpContact(null)}
          linkedType="contact"
          linkedId={followUpContact.id}
          linkedName={followUpContact.name}
        />
      )}
      <ComposeModal 
        isOpen={composeOpen}
        onClose={() => setComposeOpen(false)}
        token={connectedAccount?.accessToken || ''}
        provider={connectedAccount?.provider === 'google' ? 'google' : 'microsoft'}
        defaultTo={composeDefaultTo}
      />
    </div>
  );
}
