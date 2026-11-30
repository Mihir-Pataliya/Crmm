import React, { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  Building2, ArrowLeft, Phone, Mail, Globe, MapPin, Plus, Trash2,
  Pencil, Star, ExternalLink, Copy, Check, Users, Clock, FileText,
  Calendar, CheckSquare, MessageSquare, ChevronDown, ChevronRight,
  AlertCircle, DollarSign, Briefcase, Share2, MoreHorizontal, UserPlus,
  RefreshCw, Play, Volume2, ShieldCheck, X
} from 'lucide-react';
import {
  db, doc, onSnapshot, setDoc, updateDoc, deleteDoc, collection, query,
  where, getDocs, addDoc, orderBy, limit
} from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import { toast } from '../lib/toast';
import type { Company, CompanyNumber } from '../lib/schemas';
import ClickToCall from '../components/ClickToCall';
import OutboundCallModal from '../components/OutboundCallModal';
import CreateCompanyModal from '../components/companies/CreateCompanyModal';
import CreateContactModal from '../components/CreateContactModal';
import ComposeModal from '../components/mailbox/ComposeModal';
import TimelineViewer from '../components/TimelineViewer';
import LastContactedLine from '../components/LastContactedLine';
import FollowUpModal from '../components/FollowUpModal';
import { integrationService } from '../lib/integrations';
import { logActivity } from '../lib/activityTracker';
import { apiFetch } from '../lib/api';
import { doesContactMatchCompany, extractDomain, isDomainMatch } from '../lib/domainMatcher';
import LeadStageDropdown, { type LeadStatus } from '../components/telephony/LeadStageDropdown';
import ReviewRatingDropdown from '../components/common/ReviewRatingDropdown';

// ── Common Phone Labels ──────────────────────────────────────────
const PHONE_LABELS = [
  'Main Office',
  'Reception',
  'Dispatch / Operations',
  'Accounts / Billing',
  'Sales',
  'Customer Support',
  'After Hours',
  'Mobile',
  'Toll-Free',
  'Direct Line'
];

// ── Label Colors ────────────────────────────────────────────────
const LABEL_COLORS: Record<string, { bg: string; text: string; border: string }> = {
  'Main Office': { bg: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-200' },
  'Reception': { bg: 'bg-teal-50', text: 'text-teal-700', border: 'border-teal-200' },
  'Dispatch / Operations': { bg: 'bg-orange-50', text: 'text-orange-700', border: 'border-orange-200' },
  'Accounts / Billing': { bg: 'bg-purple-50', text: 'text-purple-700', border: 'border-purple-200' },
  'Sales': { bg: 'bg-blue-50', text: 'text-blue-700', border: 'border-blue-200' },
  'Customer Support': { bg: 'bg-cyan-50', text: 'text-cyan-700', border: 'border-cyan-200' },
  'After Hours': { bg: 'bg-amber-50', text: 'text-amber-700', border: 'border-amber-200' },
  'Mobile': { bg: 'bg-indigo-50', text: 'text-indigo-700', border: 'border-indigo-200' },
  'Toll-Free': { bg: 'bg-rose-50', text: 'text-rose-700', border: 'border-rose-200' },
  'Direct Line': { bg: 'bg-slate-100', text: 'text-slate-700', border: 'border-slate-200' },
};

function getLabelBadge(label: string) {
  const style = LABEL_COLORS[label] || { bg: 'bg-gray-100', text: 'text-gray-700', border: 'border-gray-200' };
  return style;
}

// ── Company Logo / Avatar ───────────────────────────────────────
function CompanyLogoLarge({ domain, name }: { domain?: string; name: string }) {
  const [hasError, setHasError] = useState(false);
  const cleanDomain = domain?.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0].trim();
  const initial = (name || 'C').charAt(0).toUpperCase();

  const colors = ['#f97316', '#3b82f6', '#8b5cf6', '#22c55e', '#ec4899', '#06b6d4', '#f59e0b', '#6366f1'];
  const color = colors[(name || '').charCodeAt(0) % colors.length];

  if (cleanDomain && !hasError) {
    return (
      <img
        src={`https://logo.clearbit.com/${cleanDomain}?size=160`}
        alt={name}
        onError={() => setHasError(true)}
        className="w-16 h-16 rounded-2xl object-contain bg-white border border-slate-200 p-2 shadow-sm flex-shrink-0"
      />
    );
  }

  return (
    <div
      style={{ background: `${color}15`, borderColor: `${color}35`, color }}
      className="w-16 h-16 rounded-2xl border-2 flex items-center justify-center font-bold text-2xl flex-shrink-0 shadow-sm"
    >
      {initial}
    </div>
  );
}

export default function CompanyDetails() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { isAdmin } = useRole();
  const connectedAccount = integrationService.getAccount('microsoft') || integrationService.getAccount('google');

  // Core Company State
  const [company, setCompany] = useState<Company | null>(null);
  const [loading, setLoading] = useState(true);

  // Associated Data
  const [associatedContacts, setAssociatedContacts] = useState<any[]>([]);
  const [allCrmContacts, setAllCrmContacts] = useState<any[]>([]);
  const [callLogs, setCallLogs] = useState<any[]>([]);
  const [savedQuotes, setSavedQuotes] = useState<any[]>([]);
  const [companyNotes, setCompanyNotes] = useState<any[]>([]);

  // Modals & View Controls
  const [isEditCompanyModalOpen, setIsEditCompanyModalOpen] = useState(false);
  const [isCreateContactModalOpen, setIsCreateContactModalOpen] = useState(false);
  const [isAttachContactModalOpen, setIsAttachContactModalOpen] = useState(false);
  const [outboundCallTarget, setOutboundCallTarget] = useState<{ number: string; name: string } | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'calls' | 'notes' | 'quotes' | 'timeline'>('overview');

  // All company phone numbers + associated contact phones for the unified timeline
  const timelinePhones = useMemo(() => {
    const set = new Set<string>();
    if (company?.phone) set.add(company.phone);
    (company?.phoneNumbers || []).forEach((n: any) => { if (n?.number) set.add(n.number); });
    associatedContacts.forEach((c: any) => { if (c?.phone) set.add(c.phone); });
    return Array.from(set);
  }, [company, associatedContacts]);

  // Inline "Add Phone Number" State
  const [isAddingNumber, setIsAddingNumber] = useState(false);
  const [showFollowUp, setShowFollowUp] = useState(false);
  const [newNumLabel, setNewNumLabel] = useState('Main Office');
  const [newNumValue, setNewNumValue] = useState('');
  const [newNumNotes, setNewNumNotes] = useState('');
  const [newNumIsPrimary, setNewNumIsPrimary] = useState(false);
  const [isSavingNumber, setIsSavingNumber] = useState(false);

  // Inline Note State
  const [quickNoteText, setQuickNoteText] = useState('');
  const [isSavingNote, setIsSavingNote] = useState(false);

  // Accordion collapses for Left Column
  const [aboutCollapsed, setAboutCollapsed] = useState(false);

  // Contact search in attach modal
  const [contactSearch, setContactSearch] = useState('');

  // 1. Subscribe to Company Document
  useEffect(() => {
    if (!id) return;
    const unsub = onSnapshot(doc(db, 'companies', id), (docSnap) => {
      if (docSnap.exists()) {
        setCompany({ id: docSnap.id, ...docSnap.data() } as Company);
      } else {
        setCompany(null);
      }
      setLoading(false);
    }, (err) => {
      console.error('[CompanyDetails] Error loading company:', err);
      setLoading(false);
    });
    return () => unsub();
  }, [id]);

  // 2. Load CRM Contacts from API & subscribe to Firestore
  useEffect(() => {
    if (!user) return;

    // 1. Fetch from backend API (includes all 300 Apex contacts)
    apiFetch('/api/contacts')
      .then(res => res.json())
      .then(data => {
        if (data?.contacts && Array.isArray(data.contacts)) {
          setAllCrmContacts(prev => {
            const map = new Map<string, any>();
            data.contacts.forEach((c: any) => map.set(c.id, c));
            prev.forEach((c: any) => map.set(c.id, c));
            return Array.from(map.values());
          });
        }
      })
      .catch(err => console.warn('[CompanyDetails] Contacts API notice:', err));

    // 2. Also listen to Firestore contacts
    const q = query(collection(db, 'contacts'));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setAllCrmContacts(prev => {
        const map = new Map<string, any>();
        prev.forEach((c: any) => map.set(c.id, c));
        list.forEach((c: any) => map.set(c.id, c));
        return Array.from(map.values());
      });
    });
    return () => unsub();
  }, [user]);

  // Filter linked contacts for this company (via ID, name, or corporate email domain)
  useEffect(() => {
    if (!company) {
      setAssociatedContacts([]);
      return;
    }
    const linked = allCrmContacts.filter(c => doesContactMatchCompany(c, company));
    setAssociatedContacts(linked);
  }, [company, allCrmContacts]);

  const handleContactStageChange = async (contactId: string, newStatus: LeadStatus) => {
    setAssociatedContacts(prev => prev.map(c => c.id === contactId ? { ...c, leadStage: newStatus, status: newStatus } : c));
    setAllCrmContacts(prev => prev.map(c => c.id === contactId ? { ...c, leadStage: newStatus, status: newStatus } : c));

    try {
      await apiFetch(`/api/contacts/${contactId}`, {
        method: 'PATCH',
        body: JSON.stringify({ leadStage: newStatus, status: newStatus })
      });
      toast.success('Contact lead stage updated');
    } catch (err) {
      console.warn('[CompanyDetails] Contact stage update warning:', err);
    }

    try {
      await setDoc(doc(db, 'contacts', contactId), {
        leadStage: newStatus,
        status: newStatus,
        updatedAt: new Date().toISOString()
      }, { merge: true });
    } catch (e) {}
  };

  const handleCompanyRatingChange = async (newRating: string | null) => {
    if (!company?.id) return;
    const finalRating = newRating || 'unrated';
    const now = new Date().toISOString();

    setCompany(prev => prev ? { ...prev, rating: finalRating, updatedAt: now } : null);
    toast.success(`Company review set to ${finalRating.charAt(0).toUpperCase() + finalRating.slice(1)}`);

    try {
      await setDoc(doc(db, 'companies', company.id), {
        rating: finalRating,
        updatedAt: now
      }, { merge: true });
    } catch (err: any) {
      console.error('[CompanyDetails] Rating update error:', err);
      toast.error('Failed to update company review rating');
    }
  };

  const handleContactRatingChange = async (contactId: string, newRating: string | null) => {
    const finalRating = newRating || 'unrated';
    const now = new Date().toISOString();
    setAssociatedContacts(prev => prev.map(c => c.id === contactId ? { ...c, rating: finalRating, reviewRating: finalRating } : c));
    setAllCrmContacts(prev => prev.map(c => c.id === contactId ? { ...c, rating: finalRating, reviewRating: finalRating } : c));
    toast.success(`Contact review set to ${finalRating.charAt(0).toUpperCase() + finalRating.slice(1)}`);

    try {
      await apiFetch(`/api/contacts/${contactId}`, {
        method: 'PATCH',
        body: JSON.stringify({ rating: finalRating, reviewRating: finalRating, updatedAt: now })
      });
    } catch (e) {
      console.warn('[CompanyDetails] Backend contact rating sync warning:', e);
    }

    try {
      await setDoc(doc(db, 'contacts', contactId), {
        rating: finalRating,
        reviewRating: finalRating,
        updatedAt: now
      }, { merge: true });
    } catch (e) {}
  };

  // 3. Load Real-time Call Logs Matching Company Numbers or Contact Numbers
  useEffect(() => {
    if (!company) return;

    // Collect all phone numbers associated with this company
    const numbersToMatch = new Set<string>();
    if (company.phone) numbersToMatch.add(company.phone.replace(/[^\d]/g, ''));
    (company.phoneNumbers || []).forEach(p => {
      if (p.number) numbersToMatch.add(p.number.replace(/[^\d]/g, ''));
    });
    associatedContacts.forEach(c => {
      if (c.phone) numbersToMatch.add(c.phone.replace(/[^\d]/g, ''));
    });

    const q = isAdmin
      ? query(collection(db, 'call_logs'), orderBy('timestamp', 'desc'), limit(150))
      : (user?.uid
          ? query(collection(db, 'call_logs'), where('userId', '==', user.uid), orderBy('timestamp', 'desc'), limit(150))
          : null);

    if (!q) return;

    const unsub = onSnapshot(q, (snap) => {
      const allCalls = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      
      const filtered = allCalls.filter((call: any) => {
        const rawCallPhone = (call.phoneNumber || call.to || call.from || '').replace(/[^\d]/g, '');
        if (!rawCallPhone) return false;
        
        // Match last 8-9 digits against our known company numbers
        for (const num of numbersToMatch) {
          if (!num) continue;
          if (rawCallPhone === num || rawCallPhone.endsWith(num.slice(-8)) || num.endsWith(rawCallPhone.slice(-8))) {
            return true;
          }
        }
        return false;
      });

      setCallLogs(filtered);
    }, (err) => {
      console.warn('[CompanyDetails] call_logs query warning:', err);
    });

    return () => unsub();
  }, [company, associatedContacts, user?.uid, isAdmin]);

  // 4. Load Quotes Associated with Company
  useEffect(() => {
    if (!company) return;
    const q = query(collection(db, 'quotes'), orderBy('createdAt', 'desc'), limit(50));
    const unsub = onSnapshot(q, (snap) => {
      const allQuotes = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      const matched = allQuotes.filter((q: any) => {
        const compName = (q.company || q.customerCompany || q.shipperCompany || '').toLowerCase().trim();
        const contactEmail = (q.customerEmail || q.contactEmail || '').toLowerCase().trim();
        const contactPhone = (q.customerPhone || q.contactPhone || '').replace(/[^\d]/g, '');

        if (compName && compName === company.name.toLowerCase().trim()) return true;
        if (company.email && contactEmail && contactEmail === company.email.toLowerCase().trim()) return true;
        
        // Check if matching any associated contact
        return associatedContacts.some(c => 
          (c.email && c.email.toLowerCase().trim() === contactEmail) ||
          (c.phone && c.phone.replace(/[^\d]/g, '') === contactPhone)
        );
      });
      setSavedQuotes(matched);
    }, (err) => {
      console.warn('[CompanyDetails] quotes error:', err);
    });
    return () => unsub();
  }, [company, associatedContacts]);

  // ── Actions ─────────────────────────────────────────────────────

  // Copy Domain
  const handleCopyDomain = () => {
    if (!company?.domain) return;
    navigator.clipboard.writeText(company.domain);
    setCopiedDomain(true);
    setTimeout(() => setCopiedDomain(false), 2000);
    toast.success('Domain copied to clipboard');
  };

  // Add Associated Phone Number
  const handleAddPhoneNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !id) return;
    if (!newNumValue.trim()) {
      toast.error('Please enter a phone number');
      return;
    }

    setIsSavingNumber(true);
    try {
      const currentList: CompanyNumber[] = [...(company.phoneNumbers || [])];
      
      // If marked primary, unmark others
      if (newNumIsPrimary) {
        currentList.forEach(n => n.isPrimary = false);
      }

      const newEntry: CompanyNumber = {
        id: `num_${Date.now()}`,
        label: newNumLabel,
        number: newNumValue.trim(),
        isPrimary: newNumIsPrimary || currentList.length === 0,
        notes: newNumNotes.trim()
      };

      const updatedList = [...currentList, newEntry];
      const primaryNumber = updatedList.find(n => n.isPrimary)?.number || updatedList[0]?.number || company.phone;

      await updateDoc(doc(db, 'companies', id), {
        phoneNumbers: updatedList,
        phone: primaryNumber,
        updatedAt: new Date().toISOString()
      });

      logActivity('company_updated', `Added ${newNumLabel} phone number (${newNumValue.trim()}) to ${company.name}`);
      toast.success(`Added ${newNumLabel} number`);

      // Reset form
      setNewNumValue('');
      setNewNumNotes('');
      setNewNumIsPrimary(false);
      setIsAddingNumber(false);
    } catch (err: any) {
      console.error('Error adding phone number:', err);
      toast.error(err.message || 'Failed to add phone number');
    } finally {
      setIsSavingNumber(false);
    }
  };

  // Delete Phone Number
  const handleDeletePhoneNumber = async (numId: string, label: string) => {
    if (!company || !id) return;
    if (!window.confirm(`Are you sure you want to remove this ${label} number?`)) return;

    try {
      const updatedList = (company.phoneNumbers || []).filter(n => (n.id || n.number) !== numId);
      
      // If deleted number was primary, designate the first remaining as primary
      let primaryNumber = company.phone;
      if (updatedList.length > 0 && !updatedList.some(n => n.isPrimary)) {
        updatedList[0].isPrimary = true;
        primaryNumber = updatedList[0].number;
      } else if (updatedList.length === 0) {
        primaryNumber = '';
      }

      await updateDoc(doc(db, 'companies', id), {
        phoneNumbers: updatedList,
        phone: primaryNumber,
        updatedAt: new Date().toISOString()
      });

      toast.success(`Removed ${label} number`);
    } catch (err: any) {
      console.error('Error removing phone number:', err);
      toast.error('Failed to remove phone number');
    }
  };

  // Set Phone Number as Primary
  const handleSetPrimaryNumber = async (targetNumber: string) => {
    if (!company || !id) return;
    try {
      const updatedList = (company.phoneNumbers || []).map(n => ({
        ...n,
        isPrimary: n.number === targetNumber
      }));

      await updateDoc(doc(db, 'companies', id), {
        phoneNumbers: updatedList,
        phone: targetNumber,
        updatedAt: new Date().toISOString()
      });

      toast.success('Set as primary company number');
    } catch (err: any) {
      console.error('Error setting primary phone:', err);
      toast.error('Failed to update primary number');
    }
  };

  // Quick Note Submission
  const handleAddQuickNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickNoteText.trim() || !company || !id) return;

    setIsSavingNote(true);
    try {
      const noteEntry = {
        companyId: id,
        text: quickNoteText.trim(),
        authorName: user?.displayName || user?.email || 'Agent',
        authorId: user?.uid || '',
        createdAt: new Date().toISOString()
      };

      await addDoc(collection(db, 'company_notes'), noteEntry);
      
      // Also append to company's notes summary field if empty
      if (!company.notes) {
        await updateDoc(doc(db, 'companies', id), {
          notes: quickNoteText.trim(),
          updatedAt: new Date().toISOString()
        });
      }

      setQuickNoteText('');
      toast.success('Note added successfully');
    } catch (err: any) {
      console.error('Error adding note:', err);
      toast.error('Failed to save note');
    } finally {
      setIsSavingNote(false);
    }
  };

  // Associate an Existing Contact
  const handleAttachExistingContact = async (contact: any) => {
    if (!company || !id) return;
    try {
      // 1. Update contact to point to this company
      await updateDoc(doc(db, 'contacts', contact.id), {
        companyId: id,
        company: company.name,
        updatedAt: new Date().toISOString()
      });

      // 2. Update company's contactIds array
      const currentContactIds = new Set(company.contactIds || []);
      currentContactIds.add(contact.id);

      await updateDoc(doc(db, 'companies', id), {
        contactIds: Array.from(currentContactIds),
        updatedAt: new Date().toISOString()
      });

      toast.success(`Attached ${contact.name} to ${company.name}`);
      setIsAttachContactModalOpen(false);
    } catch (err: any) {
      console.error('Error linking contact:', err);
      toast.error('Failed to associate contact');
    }
  };

  // Unlink Contact
  const handleUnlinkContact = async (contactId: string, contactName: string) => {
    if (!company || !id) return;
    if (!window.confirm(`Are you sure you want to unlink ${contactName} from this company?`)) return;

    try {
      await updateDoc(doc(db, 'contacts', contactId), {
        companyId: '',
        company: '',
        updatedAt: new Date().toISOString()
      });

      const updatedIds = (company.contactIds || []).filter(cId => cId !== contactId);
      await updateDoc(doc(db, 'companies', id), {
        contactIds: updatedIds,
        updatedAt: new Date().toISOString()
      });

      toast.success(`Unlinked ${contactName}`);
    } catch (err: any) {
      console.error('Error unlinking contact:', err);
      toast.error('Failed to unlink contact');
    }
  };

  // Delete Company
  const handleDeleteCompany = async () => {
    if (!company || !id) return;
    if (!window.confirm(`Are you sure you want to delete ${company.name}? This cannot be undone.`)) return;

    try {
      await deleteDoc(doc(db, 'companies', id));
      toast.success(`Deleted company ${company.name}`);
      navigate('/companies');
    } catch (err: any) {
      console.error('Error deleting company:', err);
      toast.error('Failed to delete company');
    }
  };

  // Loading Skeleton
  if (loading) {
    return (
      <div className="p-8 max-w-7xl mx-auto space-y-6 animate-pulse">
        <div className="h-6 w-36 bg-slate-200 rounded-md"></div>
        <div className="grid grid-cols-12 gap-6">
          <div className="col-span-12 lg:col-span-3 h-96 bg-slate-200 rounded-2xl"></div>
          <div className="col-span-12 lg:col-span-6 h-96 bg-slate-200 rounded-2xl"></div>
          <div className="col-span-12 lg:col-span-3 h-96 bg-slate-200 rounded-2xl"></div>
        </div>
      </div>
    );
  }

  // Not Found
  if (!company) {
    return (
      <div className="p-12 text-center max-w-md mx-auto">
        <div className="w-16 h-16 rounded-2xl bg-orange-100 text-orange-600 flex items-center justify-center mx-auto mb-4">
          <Building2 size={32} />
        </div>
        <h2 className="text-2xl font-bold text-slate-900 mb-2">Company Not Found</h2>
        <p className="text-slate-500 text-sm mb-6">The company record you are looking for may have been deleted or moved.</p>
        <button
          onClick={() => navigate('/companies')}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-orange-500 hover:bg-orange-600 text-white rounded-xl font-bold text-sm transition-all shadow-md"
        >
          <ArrowLeft size={16} />
          Back to Companies
        </button>
      </div>
    );
  }

  const primaryPhone = company.phoneNumbers?.find(p => p.isPrimary)?.number || company.phone || '';
  const domainUrl = company.domain ? (company.domain.startsWith('http') ? company.domain : `https://${company.domain}`) : '';

  return (
    <>
      <div className="min-h-screen bg-[#f8fafc] text-slate-800 pb-16">
        
        {/* ── TOP BREADCRUMB & HEADER BAR ────────────────────────── */}
        <header className="bg-white border-b border-slate-200 sticky top-0 z-20 px-6 py-3.5 shadow-xs">
          <div className="max-w-7xl mx-auto flex items-center justify-between">
            <div className="flex items-center gap-3">
              <button
                onClick={() => navigate('/companies')}
                className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-orange-600 transition-colors p-1.5 -ml-1.5 rounded-lg hover:bg-slate-100"
              >
                <ArrowLeft size={16} />
                <span>Companies</span>
              </button>
              <span className="text-slate-300">/</span>
              <span className="text-sm font-bold text-slate-900 truncate max-w-xs">{company.name}</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsEditCompanyModalOpen(true)}
                className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 hover:border-slate-300 rounded-lg shadow-xs transition-all"
              >
                <Pencil size={13} className="text-slate-500" />
                <span>Actions / Edit</span>
              </button>
              {isAdmin && (
                <button
                  onClick={handleDeleteCompany}
                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                  title="Delete Company"
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* ── 3-COLUMN MAIN CONTAINER ──────────────── */}
        <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-6">
          <div className="grid grid-cols-12 gap-6">

            {/* ═════════════════════════════════════════════════════════
                COLUMN 1: LEFT SIDEBAR (Header, Quick Actions, Info)
            ═════════════════════════════════════════════════════════ */}
            <div className="col-span-12 lg:col-span-4 xl:col-span-3 space-y-5">
              
              {/* Profile Card */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
                {/* Logo & Name */}
                <div className="flex items-start gap-3.5 mb-4">
                  <CompanyLogoLarge domain={company.domain || company.website} name={company.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <h1 className="text-xl font-bold text-slate-900 tracking-tight leading-snug truncate" title={company.name}>
                        {company.name}
                      </h1>
                      <button
                        onClick={() => setIsEditCompanyModalOpen(true)}
                        className="text-slate-400 hover:text-orange-500 p-0.5 rounded hover:bg-slate-100 transition-colors"
                        title="Edit name"
                      >
                        <Pencil size={13} />
                      </button>
                    </div>

                    {/* Domain / Website link */}
                    {company.domain ? (
                      <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-1">
                        <Globe size={13} className="text-slate-400 flex-shrink-0" />
                        <a
                          href={domainUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:text-orange-600 hover:underline truncate"
                        >
                          {company.domain}
                        </a>
                        <button
                          onClick={handleCopyDomain}
                          className="text-slate-400 hover:text-slate-600 p-0.5"
                          title="Copy domain"
                        >
                          {copiedDomain ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => setIsEditCompanyModalOpen(true)}
                        className="text-xs text-orange-600 hover:underline mt-1 block"
                      >
                        + Add company domain
                      </button>
                    )}

                    {/* Review / Quality Rating */}
                    <div className="mt-2.5 flex items-center gap-2">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Review:</span>
                      <ReviewRatingDropdown
                        currentRating={company.rating}
                        onSelectRating={handleCompanyRatingChange}
                        size="md"
                        showStars
                      />
                    </div>
                  </div>
                </div>

                {/* ── Circular Quick Action Buttons ─────────── */}
                <div className="grid grid-cols-5 gap-2 py-4 border-y border-slate-100 my-4">
                  
                  {/* Note */}
                  <button
                    onClick={() => setActiveTab('notes')}
                    className="flex flex-col items-center gap-1 group text-center"
                    title="Add Note"
                  >
                    <div className="w-10 h-10 rounded-full bg-slate-50 group-hover:bg-orange-50 border border-slate-200 group-hover:border-orange-200 flex items-center justify-center text-slate-600 group-hover:text-orange-600 transition-all shadow-xs group-active:scale-95">
                      <FileText size={17} />
                    </div>
                    <span className="text-[11px] font-medium text-slate-600 group-hover:text-orange-600">Note</span>
                  </button>

                  {/* Email */}
                  <button
                    onClick={() => {
                      if (company.email) {
                        setComposeOpen(true);
                      } else {
                        toast.info('No email set. Opening composer.');
                        setComposeOpen(true);
                      }
                    }}
                    className="flex flex-col items-center gap-1 group text-center"
                    title="Send Email"
                  >
                    <div className="w-10 h-10 rounded-full bg-slate-50 group-hover:bg-orange-50 border border-slate-200 group-hover:border-orange-200 flex items-center justify-center text-slate-600 group-hover:text-orange-600 transition-all shadow-xs group-active:scale-95">
                      <Mail size={17} />
                    </div>
                    <span className="text-[11px] font-medium text-slate-600 group-hover:text-orange-600">Email</span>
                  </button>

                  {/* Call */}
                  <button
                    onClick={() => {
                      if (primaryPhone) {
                        setOutboundCallTarget({ number: primaryPhone, name: company.name });
                      } else {
                        toast.error('No phone number saved for this company yet');
                        setIsAddingNumber(true);
                      }
                    }}
                    className="flex flex-col items-center gap-1 group text-center"
                    title="Make Call"
                  >
                    <div className="w-10 h-10 rounded-full bg-slate-50 group-hover:bg-emerald-50 border border-slate-200 group-hover:border-emerald-200 flex items-center justify-center text-slate-600 group-hover:text-emerald-600 transition-all shadow-xs group-active:scale-95">
                      <Phone size={17} />
                    </div>
                    <span className="text-[11px] font-medium text-slate-600 group-hover:text-emerald-600">Call</span>
                  </button>

                  {/* Task */}
                  <button
                    onClick={() => setShowFollowUp(true)}
                    className="flex flex-col items-center gap-1 group text-center"
                    title="Set follow-up"
                  >
                    <div className="w-10 h-10 rounded-full bg-slate-50 group-hover:bg-blue-50 border border-slate-200 group-hover:border-blue-200 flex items-center justify-center text-slate-600 group-hover:text-blue-600 transition-all shadow-xs group-active:scale-95">
                      <CheckSquare size={17} />
                    </div>
                    <span className="text-[11px] font-medium text-slate-600 group-hover:text-blue-600">Task</span>
                  </button>

                  {/* Meeting */}
                  <button
                    onClick={() => {
                      navigate('/teams');
                    }}
                    className="flex flex-col items-center gap-1 group text-center"
                    title="Schedule Meeting"
                  >
                    <div className="w-10 h-10 rounded-full bg-slate-50 group-hover:bg-purple-50 border border-slate-200 group-hover:border-purple-200 flex items-center justify-center text-slate-600 group-hover:text-purple-600 transition-all shadow-xs group-active:scale-95">
                      <Calendar size={17} />
                    </div>
                    <span className="text-[11px] font-medium text-slate-600 group-hover:text-purple-600">Meeting</span>
                  </button>

                </div>

                {/* ── About this company Accordion ────────── */}
                <div>
                  <button
                    onClick={() => setAboutCollapsed(!aboutCollapsed)}
                    className="flex items-center justify-between w-full text-left font-bold text-xs text-slate-700 uppercase tracking-wider mb-3 hover:text-slate-900"
                  >
                    <span>About this company</span>
                    {aboutCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                  </button>

                  {!aboutCollapsed && (
                    <div className="space-y-3.5 text-xs">
                      
                      {/* Company domain */}
                      <div>
                        <span className="text-slate-400 block font-medium mb-0.5">Company domain name</span>
                        <span className="text-slate-800 font-medium">{company.domain || '—'}</span>
                      </div>

                      {/* Company owner */}
                      <div>
                        <span className="text-slate-400 block font-medium mb-0.5">Company owner</span>
                        <div className="flex items-center gap-1.5 font-medium text-slate-800">
                          <div className="w-5 h-5 rounded-full bg-orange-100 text-orange-700 text-[10px] font-bold flex items-center justify-center">
                            {(company.companyOwner || 'N').charAt(0).toUpperCase()}
                          </div>
                          <span>{company.companyOwner || 'No owner'}</span>
                        </div>
                      </div>

                      {/* Primary phone */}
                      <div>
                        <span className="text-slate-400 block font-medium mb-0.5">Primary phone number</span>
                        {primaryPhone ? (
                          <div className="flex items-center gap-2">
                            <ClickToCall number={primaryPhone} contactName={company.name} />
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">No phone number</span>
                        )}
                      </div>

                      {/* City & State */}
                      <div>
                        <span className="text-slate-400 block font-medium mb-0.5">City / State</span>
                        <span className="text-slate-800 font-medium">
                          {[company.city, company.state].filter(Boolean).join(', ') || '—'}
                        </span>
                      </div>

                      {/* Lifecycle Stage */}
                      <div>
                        <span className="text-slate-400 block font-medium mb-0.5">Lifecycle stage</span>
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {company.lifecycleStage || 'Lead'}
                        </span>
                      </div>

                      {/* Lead Status */}
                      <div>
                        <span className="text-slate-400 block font-medium mb-0.5">Lead status</span>
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-orange-50 text-orange-700 border border-orange-200">
                          {company.leadStatus || 'New'}
                        </span>
                      </div>

                      {/* Industry */}
                      <div>
                        <span className="text-slate-400 block font-medium mb-0.5">Industry</span>
                        <span className="text-slate-800 font-medium">{company.industry || 'Freight & Logistics'}</span>
                      </div>

                      {/* ABN */}
                      {company.abn && (
                        <div>
                          <span className="text-slate-400 block font-medium mb-0.5">ABN</span>
                          <span className="text-slate-800 font-mono">{company.abn}</span>
                        </div>
                      )}

                      {/* Annual revenue */}
                      {company.annualRevenue && (
                        <div>
                          <span className="text-slate-400 block font-medium mb-0.5">Annual revenue</span>
                          <span className="text-slate-800 font-medium">{company.annualRevenue}</span>
                        </div>
                      )}

                    </div>
                  )}
                </div>

              </div>

              {/* Quick Actions / Link Bar */}
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex items-center justify-between text-xs text-slate-500">
                <span>Created: {new Date(company.createdAt || Date.now()).toLocaleDateString()}</span>
                <Link to="/quotes" className="text-orange-600 font-semibold hover:underline flex items-center gap-1">
                  <span>Create Quote</span>
                  <ExternalLink size={12} />
                </Link>
              </div>

            </div>

            {/* ═════════════════════════════════════════════════════════
                COLUMN 2: CENTER (Overview, Associated Numbers, Feed)
            ═════════════════════════════════════════════════════════ */}
            <div className="col-span-12 lg:col-span-8 xl:col-span-6 space-y-6">

              {/* Tab Navigation */}
              <div className="bg-white rounded-2xl border border-slate-200 p-1 shadow-xs flex items-center gap-1">
                <button
                  onClick={() => setActiveTab('overview')}
                  className={`flex-1 py-2 px-3 text-xs font-bold rounded-xl transition-all ${
                    activeTab === 'overview'
                      ? 'bg-orange-500 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  Overview & Numbers
                </button>
                <button
                  onClick={() => setActiveTab('calls')}
                  className={`flex-1 py-2 px-3 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-1.5 ${
                    activeTab === 'calls'
                      ? 'bg-orange-500 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <Phone size={13} />
                  <span>Calls ({callLogs.length})</span>
                </button>
                <button
                  onClick={() => setActiveTab('notes')}
                  className={`flex-1 py-2 px-3 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-1.5 ${
                    activeTab === 'notes'
                      ? 'bg-orange-500 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <FileText size={13} />
                  <span>Notes</span>
                </button>
                <button
                  onClick={() => setActiveTab('timeline')}
                  className={`flex-1 py-2 px-3 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-1.5 ${
                    activeTab === 'timeline'
                      ? 'bg-orange-500 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <Clock size={13} />
                  <span>Timeline</span>
                </button>
                <button
                  onClick={() => setActiveTab('quotes')}
                  className={`flex-1 py-2 px-3 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-1.5 ${
                    activeTab === 'quotes'
                      ? 'bg-orange-500 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <Briefcase size={13} />
                  <span>Quotes ({savedQuotes.length})</span>
                </button>
              </div>

              {/* ────────────────────────────────────────────────────────
                  OVERVIEW TAB CONTENT
              ──────────────────────────────────────────────────────── */}
              {activeTab === 'overview' && (
                <div className="space-y-6">

                  {/* ── CARD: ALL ASSOCIATED COMPANY NUMBERS (CORE USER FEATURE) ── */}
                  <div className="bg-white rounded-2xl border-2 border-orange-200/80 shadow-sm overflow-hidden">
                    <div className="bg-gradient-to-r from-orange-50/80 via-white to-orange-50/40 px-5 py-4 border-b border-orange-100 flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-xl bg-orange-500 text-white flex items-center justify-center shadow-xs">
                          <Phone size={16} />
                        </div>
                        <div>
                          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                            <span>Associated Company Numbers</span>
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-orange-100 text-orange-700">
                              {(company.phoneNumbers || []).length}
                            </span>
                          </h2>
                          <p className="text-[11px] text-slate-500">
                            Saved departmental lines, dispatch, accounts, and after-hours numbers for this company
                          </p>
                        </div>
                      </div>

                      <button
                        onClick={() => setIsAddingNumber(!isAddingNumber)}
                        className="flex items-center gap-1 px-3 py-1.5 bg-orange-500 hover:bg-orange-600 text-white rounded-xl text-xs font-bold transition-all shadow-xs active:scale-95"
                      >
                        <Plus size={14} />
                        <span>Add Number</span>
                      </button>
                    </div>

                    {/* Inline Form to Add Number */}
                    {isAddingNumber && (
                      <form onSubmit={handleAddPhoneNumber} className="p-4 bg-orange-50/40 border-b border-orange-100 space-y-3">
                        <div className="font-bold text-xs text-orange-950 flex items-center justify-between">
                          <span>Add New Associated Phone Number</span>
                          <button
                            type="button"
                            onClick={() => setIsAddingNumber(false)}
                            className="text-slate-400 hover:text-slate-600"
                          >
                            <X size={14} />
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Department / Label</label>
                            <select
                              value={newNumLabel}
                              onChange={(e) => setNewNumLabel(e.target.value)}
                              className="w-full text-xs px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                            >
                              {PHONE_LABELS.map(lbl => (
                                <option key={lbl} value={lbl}>{lbl}</option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Phone Number *</label>
                            <input
                              type="tel"
                              required
                              placeholder="+61 2 9876 5432 or 0412..."
                              value={newNumValue}
                              onChange={(e) => setNewNumValue(e.target.value)}
                              className="w-full text-xs px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Notes / Extension (Optional)</label>
                          <input
                            type="text"
                            placeholder="e.g. Direct line to John in operations / Ext. 402"
                            value={newNumNotes}
                            onChange={(e) => setNewNumNotes(e.target.value)}
                            className="w-full text-xs px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                          />
                        </div>

                        <div className="flex items-center justify-between pt-1">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={newNumIsPrimary}
                              onChange={(e) => setNewNumIsPrimary(e.target.checked)}
                              className="rounded border-slate-300 text-orange-500 focus:ring-orange-500"
                            />
                            <span className="text-xs text-slate-700 font-medium">Set as primary company number</span>
                          </label>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setIsAddingNumber(false)}
                              className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-800 rounded-lg hover:bg-slate-100"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={isSavingNumber}
                              className="px-4 py-1.5 text-xs font-bold text-white bg-orange-500 hover:bg-orange-600 rounded-lg shadow-xs transition-all disabled:opacity-50"
                            >
                              {isSavingNumber ? 'Saving...' : 'Save Number'}
                            </button>
                          </div>
                        </div>
                      </form>
                    )}

                    {/* Numbers List */}
                    <div className="divide-y divide-slate-100">
                      {(!company.phoneNumbers || company.phoneNumbers.length === 0) ? (
                        <div className="p-8 text-center">
                          <Phone size={28} className="mx-auto text-slate-300 mb-2" />
                          <p className="text-sm font-semibold text-slate-700">No phone numbers saved yet</p>
                          <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                            Save multiple numbers such as Main Office, Dispatch, Accounts, or Mobile to enable 1-click calling.
                          </p>
                          <button
                            onClick={() => setIsAddingNumber(true)}
                            className="mt-3.5 inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-orange-50 border border-orange-200 hover:bg-orange-100 text-orange-700 rounded-xl text-xs font-bold transition-all"
                          >
                            <Plus size={13} />
                            <span>Add First Number</span>
                          </button>
                        </div>
                      ) : (
                        company.phoneNumbers.map((num, idx) => {
                          const badge = getLabelBadge(num.label);
                          const isPrimary = num.isPrimary || (idx === 0 && !company.phoneNumbers?.some(n => n.isPrimary));

                          return (
                            <div
                              key={num.id || `${num.number}-${idx}`}
                              className="p-4 flex items-center justify-between hover:bg-slate-50/70 transition-colors group"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center flex-shrink-0 group-hover:bg-orange-100 group-hover:text-orange-600 transition-colors">
                                  <Phone size={15} />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${badge.bg} ${badge.text} ${badge.border}`}>
                                      {num.label}
                                    </span>
                                    {isPrimary && (
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 flex items-center gap-1">
                                        <Star size={10} className="fill-amber-500 text-amber-500" />
                                        <span>PRIMARY</span>
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 mt-1">
                                    <span className="font-mono text-sm font-semibold text-slate-900">{num.number}</span>
                                    {num.notes && (
                                      <span className="text-xs text-slate-400 truncate max-w-xs">({num.notes})</span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 flex-shrink-0">
                                {/* Twilio Click-to-Call */}
                                <button
                                  onClick={() => setOutboundCallTarget({ number: num.number, name: `${company.name} (${num.label})` })}
                                  className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-lg text-xs font-bold transition-all shadow-xs active:scale-95"
                                  title={`Call ${num.label} (${num.number})`}
                                >
                                  <Phone size={12} />
                                  <span>Call</span>
                                </button>

                                {!isPrimary && (
                                  <button
                                    onClick={() => handleSetPrimaryNumber(num.number)}
                                    className="p-1.5 text-slate-400 hover:text-amber-500 rounded-lg hover:bg-amber-50 transition-colors"
                                    title="Make primary"
                                  >
                                    <Star size={15} />
                                  </button>
                                )}

                                <button
                                  onClick={() => handleDeletePhoneNumber(num.id || num.number, num.label)}
                                  className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors"
                                  title="Delete number"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* ── CARD: RECORD SUMMARY / DESCRIPTION ──────────── */}
                  <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Record Summary</h3>
                      <button
                        onClick={() => setIsEditCompanyModalOpen(true)}
                        className="text-xs text-orange-600 hover:underline font-medium"
                      >
                        Edit
                      </button>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">
                      {company.description || company.notes || 'No description or summary provided for this company yet. Click edit to record operational notes, freight profiles, and customer details.'}
                    </p>
                  </div>

                  {/* ── CARD: COMPANY PROFILE & ADDRESS ─────────────── */}
                  <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
                    <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Company Profile</h3>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                      <div>
                        <span className="text-slate-400 block font-medium mb-1">Street Address</span>
                        <div className="flex items-start gap-1.5 text-slate-800">
                          <MapPin size={14} className="text-slate-400 flex-shrink-0 mt-0.5" />
                          <span>{company.streetAddress || '—'}</span>
                        </div>
                      </div>

                      <div>
                        <span className="text-slate-400 block font-medium mb-1">Location</span>
                        <span className="text-slate-800 font-medium">
                          {[company.city, company.state, company.postalCode, company.country].filter(Boolean).join(', ') || '—'}
                        </span>
                      </div>

                      <div>
                        <span className="text-slate-400 block font-medium mb-1">Official Email</span>
                        <span className="text-slate-800 font-medium">
                          {company.email ? (
                            <a href={`mailto:${company.email}`} className="text-orange-600 hover:underline">
                              {company.email}
                            </a>
                          ) : '—'}
                        </span>
                      </div>

                      <div>
                        <span className="text-slate-400 block font-medium mb-1">Website URL</span>
                        <span className="text-slate-800 font-medium">
                          {company.website || company.domain ? (
                            <a href={domainUrl} target="_blank" rel="noreferrer" className="text-orange-600 hover:underline flex items-center gap-1">
                              <span>{company.website || company.domain}</span>
                              <ExternalLink size={11} />
                            </a>
                          ) : '—'}
                        </span>
                      </div>
                    </div>
                  </div>

                </div>
              )}

              {/* ────────────────────────────────────────────────────────
                  CALLS TAB CONTENT
              ──────────────────────────────────────────────────────── */}
              {activeTab === 'calls' && (
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">Call History</h3>
                      <p className="text-xs text-slate-500">
                        All calls connected to {company.name} across all saved numbers
                      </p>
                    </div>
                    {primaryPhone && (
                      <button
                        onClick={() => setOutboundCallTarget({ number: primaryPhone, name: company.name })}
                        className="flex items-center gap-1 px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold transition-all shadow-xs"
                      >
                        <Phone size={12} />
                        <span>Dial Now</span>
                      </button>
                    )}
                  </div>

                  {callLogs.length === 0 ? (
                    <div className="p-8 text-center text-slate-400 text-xs">
                      <Phone size={28} className="mx-auto text-slate-300 mb-2" />
                      <p className="font-semibold text-slate-600">No calls recorded yet</p>
                      <p className="mt-1">Calls made to or received from any associated numbers will automatically appear here 24/7.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {callLogs.map((log) => {
                        const isOutbound = log.direction === 'outbound-api' || log.direction === 'outbound';
                        const dur = log.duration ? `${Math.floor(log.duration / 60)}m ${log.duration % 60}s` : '0s';
                        const dateStr = log.timestamp ? new Date(log.timestamp).toLocaleString() : '—';

                        return (
                          <div key={log.id} className="py-3 flex items-center justify-between text-xs">
                            <div className="flex items-center gap-3">
                              <div className={`w-8 h-8 rounded-full flex items-center justify-center ${
                                isOutbound ? 'bg-blue-50 text-blue-600' : 'bg-emerald-50 text-emerald-600'
                              }`}>
                                <Phone size={14} />
                              </div>
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-slate-900">
                                    {isOutbound ? 'Outbound Call' : 'Inbound Call'}
                                  </span>
                                  <span className="font-mono text-slate-600">
                                    {log.phoneNumber || log.to || log.from}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                                  <span>{dateStr}</span>
                                  <span>&bull;</span>
                                  <span>{dur}</span>
                                  {log.userName && <span>&bull; by {log.userName}</span>}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              {log.recordingUrl && (
                                <audio controls src={log.recordingUrl} className="h-7 w-36" />
                              )}
                              <button
                                onClick={() => setOutboundCallTarget({ number: log.phoneNumber || log.to || log.from, name: company.name })}
                                className="p-1.5 text-slate-400 hover:text-emerald-600 rounded-lg hover:bg-slate-100"
                                title="Call back"
                              >
                                <Phone size={14} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* ────────────────────────────────────────────────────────
                  NOTES TAB CONTENT
              ──────────────────────────────────────────────────────── */}
              {activeTab === 'notes' && (
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
                  <h3 className="text-sm font-bold text-slate-900">Company Notes & Log</h3>

                  {/* Add Note Form */}
                  <form onSubmit={handleAddQuickNote} className="space-y-2.5">
                    <textarea
                      rows={3}
                      placeholder="Write a note about this company, freight terms, or recent conversation..."
                      value={quickNoteText}
                      onChange={(e) => setQuickNoteText(e.target.value)}
                      className="w-full text-xs p-3 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500 resize-none"
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={isSavingNote || !quickNoteText.trim()}
                        className="px-4 py-1.5 text-xs font-bold text-white bg-orange-500 hover:bg-orange-600 rounded-xl shadow-xs transition-all disabled:opacity-50"
                      >
                        {isSavingNote ? 'Saving...' : 'Save Note'}
                      </button>
                    </div>
                  </form>

                  {/* Existing Notes Display */}
                  <div className="pt-2">
                    {company.notes ? (
                      <div className="p-4 bg-amber-50/50 border border-amber-200/60 rounded-xl text-xs text-slate-800">
                        <div className="font-semibold text-amber-900 mb-1">Company Note:</div>
                        <p className="whitespace-pre-line">{company.notes}</p>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400 text-center py-6">No notes added yet.</p>
                    )}
                  </div>
                </div>
              )}

              {/* ────────────────────────────────────────────────────────
                  TIMELINE TAB CONTENT — calls, SMS, follow-ups for every company number
              ──────────────────────────────────────────────────────── */}
              {activeTab === 'timeline' && company && (
                <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">Activity Timeline</h3>
                      <p className="text-xs text-slate-500">Calls, SMS and follow-ups across all {company.name} numbers</p>
                    </div>
                    <LastContactedLine record={company} />
                  </div>
                  <div style={{ height: 520 }}>
                    <TimelineViewer
                      contactId=""
                      contactPhone=""
                      contactName={company.name}
                      extraPhones={timelinePhones}
                      taskLinkId={company.id}
                    />
                  </div>
                </div>
              )}

              {/* ────────────────────────────────────────────────────────
                  QUOTES TAB CONTENT
              ──────────────────────────────────────────────────────── */}
              {activeTab === 'quotes' && (
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">Quotes & Freight Jobs</h3>
                      <p className="text-xs text-slate-500">Freight calculations and quotes saved for this company</p>
                    </div>
                    <Link
                      to="/quotes"
                      className="flex items-center gap-1 px-3 py-1.5 bg-orange-500 hover:bg-orange-600 text-white rounded-xl text-xs font-bold transition-all shadow-xs"
                    >
                      <Plus size={12} />
                      <span>New Quote</span>
                    </Link>
                  </div>

                  {savedQuotes.length === 0 ? (
                    <div className="p-8 text-center text-slate-400 text-xs">
                      <Briefcase size={28} className="mx-auto text-slate-300 mb-2" />
                      <p className="font-semibold text-slate-600">No quotes saved yet</p>
                      <p className="mt-1">Use Live Quoting to calculate pricing and assign it to this company.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {savedQuotes.map((q) => (
                        <div key={q.id} className="py-3 flex items-center justify-between text-xs">
                          <div>
                            <div className="font-bold text-slate-900">
                              {q.originSuburb || q.pickup} &rarr; {q.destinationSuburb || q.delivery}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2">
                              <span>Carrier: {q.carrier || q.selectedCarrier || 'Direct'}</span>
                              <span>&bull;</span>
                              <span>Weight: {q.totalWeight || q.weight || '—'} kg</span>
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="font-bold text-sm text-emerald-600">
                              ${Number(q.totalPrice || q.price || 0).toFixed(2)}
                            </div>
                            <span className="text-[10px] text-slate-400">
                              {new Date(q.createdAt || Date.now()).toLocaleDateString()}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

            </div>

            {/* ═════════════════════════════════════════════════════════
                COLUMN 3: RIGHT SIDEBAR (Associated Contacts & Deals)
            ═════════════════════════════════════════════════════════ */}
            <div className="col-span-12 lg:col-span-12 xl:col-span-3 space-y-5">

              {/* ── CARD: ASSOCIATED CONTACTS ─────────────────────── */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Users size={16} className="text-orange-500" />
                    <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                      Contacts ({associatedContacts.length})
                    </h3>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setIsAttachContactModalOpen(true)}
                      className="text-xs font-bold text-orange-600 hover:text-orange-700 flex items-center gap-0.5 hover:underline"
                    >
                      <Plus size={13} />
                      <span>Add</span>
                    </button>
                  </div>
                </div>

                {associatedContacts.length === 0 ? (
                  <div className="p-6 text-center border border-dashed border-slate-200 rounded-xl">
                    <p className="text-xs text-slate-400 font-medium">No contacts associated yet</p>
                    <button
                      onClick={() => setIsAttachContactModalOpen(true)}
                      className="mt-2 text-xs text-orange-600 hover:underline font-bold"
                    >
                      + Associate a contact
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {associatedContacts.map((c) => (
                      <div
                        key={c.id}
                        className="p-3 bg-slate-50/70 border border-slate-200/80 rounded-xl hover:bg-slate-50 transition-colors group"
                      >
                        <div className="flex items-start justify-between">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-full bg-orange-100 text-orange-700 font-bold text-xs flex items-center justify-center flex-shrink-0">
                              {c.initials || (c.name ? c.name.charAt(0).toUpperCase() : 'C')}
                            </div>
                            <div className="min-w-0">
                              <Link
                                to={`/contacts/${c.id}`}
                                className="font-bold text-xs text-slate-900 hover:text-orange-600 hover:underline block truncate"
                              >
                                {c.name}
                              </Link>
                              <span className="text-[11px] text-slate-500 block truncate">{c.role || c.contactType || 'Contact'}</span>
                            </div>
                          </div>

                          <button
                            onClick={() => handleUnlinkContact(c.id, c.name)}
                            className="text-slate-400 hover:text-rose-600 p-1 rounded transition-colors opacity-0 group-hover:opacity-100"
                            title="Unlink contact"
                          >
                            <X size={13} />
                          </button>
                        </div>

                        {/* Lead Stage Dropdown & Review & Domain Match Badge */}
                        <div className="mt-2 flex items-center justify-between gap-1 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <LeadStageDropdown
                              currentStatus={c.leadStage || c.status}
                              onSelectStage={(newSt) => handleContactStageChange(c.id, newSt)}
                              size="sm"
                            />
                            <ReviewRatingDropdown
                              currentRating={c.rating || c.reviewRating}
                              onSelectRating={(r) => handleContactRatingChange(c.id, r)}
                              size="sm"
                              showStars
                            />
                          </div>
                          {extractDomain(c.email) && isDomainMatch(company.domain || company.website, c.email) && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-medium border border-emerald-200">
                              Domain Matched
                            </span>
                          )}
                        </div>

                        {/* Contact Phone & Email */}
                        <div className="mt-2.5 pt-2 border-t border-slate-200/60 flex items-center justify-between text-xs">
                          {c.phone ? (
                            <ClickToCall number={c.phone} contactName={c.name} />
                          ) : (
                            <span className="text-slate-400 text-[11px]">No phone</span>
                          )}

                          {c.email && (
                            <a
                              href={`mailto:${c.email}`}
                              className="text-slate-400 hover:text-orange-600 p-1"
                              title={`Email ${c.email}`}
                            >
                              <Mail size={13} />
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* ── CARD: DEALS & FREIGHT JOBS ─────────────────────── */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <DollarSign size={16} className="text-emerald-500" />
                    <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                      Deals ({savedQuotes.length})
                    </h3>
                  </div>
                  <Link
                    to="/quotes"
                    className="text-xs font-bold text-orange-600 hover:underline flex items-center gap-0.5"
                  >
                    <Plus size={13} />
                    <span>Add</span>
                  </Link>
                </div>

                {savedQuotes.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-4 border border-dashed border-slate-200 rounded-xl">
                    No active freight deals
                  </p>
                ) : (
                  <div className="space-y-2">
                    {savedQuotes.slice(0, 3).map((sq) => (
                      <div key={sq.id} className="p-2.5 bg-slate-50 rounded-lg text-xs flex items-center justify-between">
                        <div className="truncate mr-2">
                          <span className="font-semibold text-slate-800 block truncate">
                            {sq.originSuburb || sq.pickup} &rarr; {sq.destinationSuburb || sq.delivery}
                          </span>
                          <span className="text-[10px] text-slate-400">{sq.carrier || 'Freight Quote'}</span>
                        </div>
                        <span className="font-bold text-emerald-600 flex-shrink-0">
                          ${Number(sq.totalPrice || sq.price || 0).toFixed(0)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

            </div>

          </div>
        </main>

        {/* ── MODAL: EDIT COMPANY ────────────────────────────────── */}
        {isEditCompanyModalOpen && (
          <CreateCompanyModal
            companyToEdit={company}
            onClose={() => setIsEditCompanyModalOpen(false)}
            onSaved={(updated) => {
              setCompany(updated);
              setIsEditCompanyModalOpen(false);
            }}
          />
        )}

        {/* ── MODAL: CREATE NEW CONTACT PRE-LINKED ───────────────── */}
        {isCreateContactModalOpen && (
          <CreateContactModal
            onClose={() => setIsCreateContactModalOpen(false)}
            contactToEdit={{
              company: company.name,
              companyId: company.id
            }}
            onSaved={() => {
              setIsCreateContactModalOpen(false);
              toast.success('Contact created and linked');
            }}
          />
        )}

        {/* ── MODAL: ATTACH EXISTING CONTACT ─────────────────────── */}
        {isAttachContactModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-5 space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                <h3 className="font-bold text-sm text-slate-900">Add / Link Contact to {company.name}</h3>
                <button
                  onClick={() => setIsAttachContactModalOpen(false)}
                  className="text-slate-400 hover:text-slate-600"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="flex gap-2">
                <button
                  onClick={() => {
                    setIsAttachContactModalOpen(false);
                    setIsCreateContactModalOpen(true);
                  }}
                  className="w-full py-2 bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <UserPlus size={14} />
                  <span>Create New Contact</span>
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">Or choose existing contact:</label>
                <input
                  type="text"
                  placeholder="Search contacts by name or phone..."
                  value={contactSearch}
                  onChange={(e) => setContactSearch(e.target.value)}
                  className="w-full text-xs p-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500 mb-2"
                />

                <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {allCrmContacts
                    .filter(c => 
                      !associatedContacts.some(ac => ac.id === c.id) &&
                      (!contactSearch || (c.name || '').toLowerCase().includes(contactSearch.toLowerCase()) || (c.phone || '').includes(contactSearch))
                    )
                    .slice(0, 15)
                    .map(c => (
                      <div
                        key={c.id}
                        onClick={() => handleAttachExistingContact(c)}
                        className="p-2.5 hover:bg-orange-50 cursor-pointer flex items-center justify-between transition-colors"
                      >
                        <div>
                          <div className="font-bold text-xs text-slate-900">{c.name}</div>
                          <div className="text-[11px] text-slate-400">{c.role || 'No role'} &bull; {c.phone || 'No phone'}</div>
                        </div>
                        <span className="text-xs font-bold text-orange-600">+ Link</span>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── MODAL: TWILIO OUTBOUND CALL ────────────────────────── */}
        {outboundCallTarget && (
          <OutboundCallModal
            toNumber={outboundCallTarget.number}
            toName={outboundCallTarget.name}
            onClose={() => setOutboundCallTarget(null)}
          />
        )}

        {/* ── MODAL: FOLLOW-UP ───────────────────────────────────── */}
        {showFollowUp && company && (
          <FollowUpModal
            onClose={() => setShowFollowUp(false)}
            linkedType="company"
            linkedId={company.id}
            linkedName={company.name}
          />
        )}

        {/* ── MODAL: COMPOSE EMAIL ───────────────────────────────── */}
        <ComposeModal
          isOpen={composeOpen}
          defaultTo={company.email || ''}
          token={connectedAccount?.accessToken || ''}
          provider={connectedAccount?.provider === 'google' ? 'google' : 'microsoft'}
          onClose={() => setComposeOpen(false)}
        />

      </div>
    </>
  );
}
