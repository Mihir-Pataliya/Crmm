import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2, Search, Filter, ArrowUpDown, Plus, MoreHorizontal,
  Phone, Globe, Users, Trash2, Pencil, Download, RefreshCw,
  Calendar, CheckSquare, Square, ChevronDown, ExternalLink,
  ChevronLeft, ChevronRight, X, Mail, ShieldCheck
} from 'lucide-react';
import { db, collection, query, onSnapshot, doc, deleteDoc, setDoc } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import { toast } from '../lib/toast';
import { apiFetch } from '../lib/api';
import CreateCompanyModal from '../components/companies/CreateCompanyModal';
import OutboundCallModal from '../components/OutboundCallModal';
import ConnectEmailModal from '../components/ConnectEmailModal';
import ReviewRatingDropdown from '../components/common/ReviewRatingDropdown';
import LastContactedLine from '../components/LastContactedLine';
import type { Company } from '../lib/schemas';
import { doesContactMatchCompany } from '../lib/domainMatcher';

// ── Company Logo / Avatar Component ─────────────────────────────
function CompanyLogo({ domain, name }: { domain?: string; name: string }) {
  const [hasError, setHasError] = useState(false);

  const cleanDomain = domain?.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0].trim();
  const initial = (name || 'C').charAt(0).toUpperCase();

  const colors = ['#f97316', '#3b82f6', '#8b5cf6', '#22c55e', '#ec4899', '#06b6d4', '#f59e0b', '#6366f1'];
  const color = colors[(name || '').charCodeAt(0) % colors.length];

  if (cleanDomain && !hasError) {
    return (
      <img
        src={`https://logo.clearbit.com/${cleanDomain}?size=80`}
        alt={name}
        onError={() => setHasError(true)}
        className="w-8 h-8 rounded-lg object-contain bg-white border border-slate-200 p-0.5 flex-shrink-0 shadow-xs"
      />
    );
  }

  return (
    <div
      style={{ background: `${color}15`, borderColor: `${color}35`, color }}
      className="w-8 h-8 rounded-lg border flex items-center justify-center font-bold text-xs flex-shrink-0"
    >
      {initial}
    </div>
  );
}

export default function Companies() {
  const { user } = useAuth();
  const { canSeeAllData, isAdmin } = useRole();
  const navigate = useNavigate();

  const [companies, setCompanies] = useState<Company[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Modals
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [callTarget, setCallTarget] = useState<{ number: string; name: string } | null>(null);
  const [isEmailModalOpen, setIsEmailModalOpen] = useState(false);

  // Tabs & Filters
  const [activeTab, setActiveTab] = useState<'all' | 'my'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [industryFilter, setIndustryFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'name' | 'createdAt' | 'recent'>('name');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  // Multi-select
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Banner dismiss state
  const [bannerDismissed, setBannerDismissed] = useState(() => localStorage.getItem('companies_banner_dismissed') === 'true');

  // Load Companies real-time from Firestore
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'companies'));
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as Company));
        setCompanies(list);
        setLoading(false);
      },
      (err) => {
        console.error('[Companies] Error fetching companies:', err);
        setLoading(false);
      }
    );
    return () => unsubscribe();
  }, [user]);

  // Load Contacts to calculate linked contacts
  useEffect(() => {
    if (!user) return;

    // 1. Fetch from Backend API (includes all 300 Apex contacts)
    apiFetch('/api/contacts')
      .then(res => res.json())
      .then(data => {
        if (data?.contacts && Array.isArray(data.contacts)) {
          setContacts(prev => {
            const map = new Map<string, any>();
            data.contacts.forEach((c: any) => map.set(c.id, c));
            prev.forEach((c: any) => map.set(c.id, c));
            return Array.from(map.values());
          });
        }
      })
      .catch(err => console.warn('[Companies] Contacts API notice:', err));

    // 2. Also listen to Firestore contacts
    const q = query(collection(db, 'contacts'));
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        setContacts(prev => {
          const map = new Map<string, any>();
          prev.forEach((c: any) => map.set(c.id, c));
          list.forEach((c: any) => map.set(c.id, c));
          return Array.from(map.values());
        });
      },
      (err) => console.warn('[Companies] Contacts fetch warning:', err)
    );
    return () => unsubscribe();
  }, [user]);

  // Load Twilio Call History to match and verify calls on companies
  const [callLogs, setCallLogs] = useState<any[]>([]);

  useEffect(() => {
    if (!user) return;
    apiFetch('/api/twilio/call-logs?scope=all&limit=5000')
      .then(res => res.json())
      .then(data => {
        if (data?.calls && Array.isArray(data.calls)) {
          setCallLogs(data.calls);
        }
      })
      .catch(err => console.warn('[Companies] Call logs fetch notice:', err));
  }, [user]);

  const callHistoryMap = useMemo(() => {
    const map = new Map<string, any[]>();
    const clean = (p: string) => String(p || '').replace(/[^\d]/g, '').slice(-8);
    for (const call of callLogs) {
      const d1 = clean(call.phoneNumber);
      const d2 = clean(call.from);
      const d3 = clean(call.to);
      const d4 = clean(call.number);
      [d1, d2, d3, d4].forEach(d => {
        if (d && d.length >= 8) {
          if (!map.has(d)) map.set(d, []);
          map.get(d)!.push(call);
        }
      });
    }
    return map;
  }, [callLogs]);

  // Compute map of companyId -> array of linked contact objects (including corporate domain matching)
  const companyContactsMap = useMemo(() => {
    const map = new Map<string, any[]>();
    companies.forEach(comp => {
      if (comp.id) {
        const matched = contacts.filter(contact => doesContactMatchCompany(contact, comp));
        map.set(comp.id, matched);
      }
    });
    return map;
  }, [contacts, companies]);

  // Filter companies
  const filteredCompanies = useMemo(() => {
    return companies.filter(comp => {
      // 1. Tab filter (All vs My)
      if (activeTab === 'my') {
        const isOwner = comp.companyOwner?.toLowerCase() === (user?.displayName || user?.email || '').toLowerCase() ||
                        comp.companyOwnerId === user?.uid ||
                        comp.userId === user?.uid;
        if (!isOwner) return false;
      }

      // 2. Search query (matches name, domain, city, phone, or any associated number)
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const nameMatch = comp.name?.toLowerCase().includes(q);
        const domainMatch = comp.domain?.toLowerCase().includes(q) || comp.website?.toLowerCase().includes(q);
        const cityMatch = comp.city?.toLowerCase().includes(q);
        const phoneMatch = comp.phone?.toLowerCase().includes(q);
        const anyNumberMatch = comp.phoneNumbers?.some(p => p.number.toLowerCase().includes(q) || p.label.toLowerCase().includes(q));
        const industryMatch = comp.industry?.toLowerCase().includes(q);
        if (!nameMatch && !domainMatch && !cityMatch && !phoneMatch && !anyNumberMatch && !industryMatch) {
          return false;
        }
      }

      // 3. Owner filter
      if (ownerFilter !== 'all') {
        if (ownerFilter === 'no_owner') {
          if (comp.companyOwner && comp.companyOwner !== 'No owner') return false;
        } else if (comp.companyOwner !== ownerFilter) {
          return false;
        }
      }

      // 4. Status filter
      if (statusFilter !== 'all' && comp.leadStatus !== statusFilter) {
        return false;
      }

      // 5. Industry filter
      if (industryFilter !== 'all' && comp.industry !== industryFilter) {
        return false;
      }

      return true;
    }).sort((a, b) => {
      if (sortBy === 'name') {
        const comparison = (a.name || '').localeCompare(b.name || '');
        return sortOrder === 'asc' ? comparison : -comparison;
      }
      if (sortBy === 'createdAt') {
        const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return sortOrder === 'asc' ? tA - tB : tB - tA;
      }
      return 0;
    });
  }, [companies, activeTab, searchQuery, ownerFilter, statusFilter, industryFilter, sortBy, sortOrder, user]);

  // Paginated records
  const totalRecords = filteredCompanies.length;
  const totalPages = Math.ceil(totalRecords / pageSize) || 1;
  const paginatedCompanies = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredCompanies.slice(start, start + pageSize);
  }, [filteredCompanies, currentPage, pageSize]);

  // Unique owners list for filter dropdown
  const uniqueOwners = useMemo(() => {
    const set = new Set<string>();
    companies.forEach(c => {
      if (c.companyOwner && c.companyOwner !== 'No owner') set.add(c.companyOwner);
    });
    return Array.from(set);
  }, [companies]);

  // Selection handlers
  const handleSelectAll = () => {
    if (selectedIds.size === paginatedCompanies.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(paginatedCompanies.map(c => c.id!).filter(Boolean)));
    }
  };

  const handleToggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Bulk delete
  const handleDeleteSelected = async () => {
    if (selectedIds.size === 0) return;
    const count = selectedIds.size;
    if (!window.confirm(`Are you sure you want to delete ${count} selected company record(s)?`)) return;

    try {
      for (const id of selectedIds) {
        await deleteDoc(doc(db, 'companies', id));
      }
      setSelectedIds(new Set());
      toast.success(`Deleted ${count} companies`);
    } catch (err: any) {
      toast.error(`Failed to delete: ${err.message}`);
    }
  };

  const handleCompanyRatingChange = async (company: Company, newRating: string | null) => {
    if (!company.id) return;
    const finalRating = newRating || 'unrated';
    const now = new Date().toISOString();

    // 1. Instant local update
    setCompanies(prev => prev.map(c => c.id === company.id ? {
      ...c,
      rating: finalRating,
      updatedAt: now
    } : c));

    toast.success(`Review set to ${finalRating.charAt(0).toUpperCase() + finalRating.slice(1)}`);

    // 2. Persist to Firestore
    try {
      await setDoc(doc(db, 'companies', company.id), {
        rating: finalRating,
        updatedAt: now
      }, { merge: true });
    } catch (err: any) {
      console.error('[Companies] Error updating rating:', err);
      toast.error('Failed to update company review rating');
    }
  };

  // Export CSV
  const handleExportCsv = () => {
    if (filteredCompanies.length === 0) {
      toast.error('No companies to export');
      return;
    }

    const headers = ['Company Name', 'Domain', 'Primary Phone', 'Associated Numbers', 'Owner', 'City', 'State', 'Industry', 'Lead Status', 'Review', 'Created At'];
    const rows = filteredCompanies.map(c => [
      `"${c.name || ''}"`,
      `"${c.domain || ''}"`,
      `"${c.phone || ''}"`,
      `"${(c.phoneNumbers || []).map(p => `${p.label}: ${p.number}`).join(' | ')}"`,
      `"${c.companyOwner || 'No owner'}"`,
      `"${c.city || ''}"`,
      `"${c.state || ''}"`,
      `"${c.industry || ''}"`,
      `"${c.leadStatus || ''}"`,
      `"${c.rating || 'unrated'}"`,
      `"${c.createdAt || ''}"`
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `growthcrm_companies_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('Companies exported to CSV');
  };

  return (
    <div className="min-h-screen bg-slate-50/50">
      <div className="max-w-[1400px] mx-auto px-6 py-6 pb-24 space-y-6">
        {/* ── Top Integration Banner ── */}
      {!bannerDismissed && (
        <div className="bg-gradient-to-r from-slate-900 to-slate-800 text-white rounded-2xl p-4 sm:p-5 shadow-sm relative overflow-hidden border border-slate-700/50">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="space-y-1 pr-6">
              <h3 className="font-bold text-sm sm:text-base text-white flex items-center gap-2">
                <Building2 size={18} className="text-orange-400" />
                Organizations & Multi-Number Company Management
              </h3>
              <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
                Organize company accounts with multiple associated numbers (HQ, Dispatch, Accounts, Reception). Link team contacts and initiate 1-click calls directly from the CRM.
              </p>
            </div>
            <div className="flex items-center gap-2.5 flex-shrink-0">
              <button
                onClick={() => setIsEmailModalOpen(true)}
                className="px-3.5 py-1.5 bg-white text-slate-900 hover:bg-slate-100 rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Mail size={13} className="text-orange-500" />
                Connect Gmail / Outlook
              </button>
              <button
                onClick={() => {
                  setBannerDismissed(true);
                  localStorage.setItem('companies_banner_dismissed', 'true');
                }}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Header Title & Actions ── */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-1">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-orange-500/10 border border-orange-500/20 flex items-center justify-center text-orange-600 shadow-xs">
            <Building2 size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-black text-slate-900 tracking-tight">Companies</h1>
              <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-bold border border-slate-200">
                {totalRecords}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Manage accounts, multi-line office numbers, and associated contacts.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          {selectedIds.size > 0 && (
            <button
              onClick={handleDeleteSelected}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-rose-50 text-rose-600 border border-rose-200 hover:bg-rose-100 rounded-xl text-xs font-bold transition-all cursor-pointer"
            >
              <Trash2 size={13} />
              Delete ({selectedIds.size})
            </button>
          )}

          <button
            onClick={handleExportCsv}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
          >
            <Download size={13} className="text-slate-400" />
            Export
          </button>

          <button
            onClick={() => {
              setEditingCompany(null);
              setIsCreateModalOpen(true);
            }}
            className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 bg-orange-500 hover:bg-orange-600 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-orange-500/20 hover:shadow-orange-500/30 cursor-pointer active:scale-95"
          >
            <Plus size={15} />
            Add company
          </button>
        </div>
      </div>

      {/* ── View Tabs & Filters ── */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
        {/* Top View Tabs */}
        <div className="flex items-center justify-between border-b border-slate-100 px-4 pt-3">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
            <button
              onClick={() => { setActiveTab('all'); setCurrentPage(1); }}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-t-xl text-xs font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'all'
                  ? 'border-orange-500 text-orange-600 bg-orange-50/40'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Building2 size={13} />
              All companies ({companies.length})
            </button>

            <button
              onClick={() => { setActiveTab('my'); setCurrentPage(1); }}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-t-xl text-xs font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'my'
                  ? 'border-orange-500 text-orange-600 bg-orange-50/40'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Users size={13} />
              My companies
            </button>
          </div>
        </div>

        {/* Filter Controls Bar */}
        <div className="p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 bg-slate-50/50 border-b border-slate-100">
          {/* Search Box */}
          <div className="relative flex-1 max-w-md">
            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search by company, domain, number, or city..."
              value={searchQuery}
              onChange={e => { setSearchQuery(e.target.value); setCurrentPage(1); }}
              className="w-full pl-9 pr-3.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all shadow-2xs"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Quick Filter Pills */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar flex-shrink-0">
            {/* Owner Filter */}
            <select
              value={ownerFilter}
              onChange={e => { setOwnerFilter(e.target.value); setCurrentPage(1); }}
              className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 hover:border-slate-300 focus:outline-none focus:ring-1 focus:ring-orange-500 cursor-pointer shadow-2xs"
            >
              <option value="all">Company owner: All</option>
              <option value="no_owner">No owner</option>
              {uniqueOwners.map(owner => (
                <option key={owner} value={owner}>{owner}</option>
              ))}
            </select>

            {/* Status Filter */}
            <select
              value={statusFilter}
              onChange={e => { setStatusFilter(e.target.value); setCurrentPage(1); }}
              className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 hover:border-slate-300 focus:outline-none focus:ring-1 focus:ring-orange-500 cursor-pointer shadow-2xs"
            >
              <option value="all">Lead status: All</option>
              <option value="New">New</option>
              <option value="Open">Open</option>
              <option value="In Progress">In Progress</option>
              <option value="Connected">Connected</option>
              <option value="Open Deal">Open Deal</option>
            </select>

            {/* Sort Filter */}
            <button
              onClick={() => {
                setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc');
              }}
              className="flex items-center gap-1 px-3 py-1.5 bg-white border border-slate-200 hover:border-slate-300 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer shadow-2xs"
              title="Toggle sort direction"
            >
              <ArrowUpDown size={12} className="text-slate-400" />
              {sortOrder === 'asc' ? 'A-Z' : 'Z-A'}
            </button>

            {(searchQuery || ownerFilter !== 'all' || statusFilter !== 'all') && (
              <button
                onClick={() => {
                  setSearchQuery('');
                  setOwnerFilter('all');
                  setStatusFilter('all');
                  setIndustryFilter('all');
                }}
                className="text-xs text-orange-600 hover:underline font-bold px-2 py-1 cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* ── Table Container ── */}
        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-12 text-center text-slate-400 text-sm">
              Loading companies...
            </div>
          ) : paginatedCompanies.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-orange-50 border border-orange-100 flex items-center justify-center text-orange-500 mx-auto">
                <Building2 size={24} />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-800">No companies found</p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  {searchQuery || ownerFilter !== 'all' || statusFilter !== 'all'
                    ? 'No companies matched your current search filters.'
                    : 'Start organizing your business contacts by adding your first company.'}
                </p>
              </div>
              <button
                onClick={() => {
                  setEditingCompany(null);
                  setIsCreateModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-orange-500 hover:bg-orange-600 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
              >
                <Plus size={13} /> Add company
              </button>
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  <th className="py-3 px-4 w-10">
                    <button
                      onClick={handleSelectAll}
                      className="text-slate-400 hover:text-slate-600 flex items-center cursor-pointer"
                    >
                      {selectedIds.size === paginatedCompanies.length && paginatedCompanies.length > 0 ? (
                        <CheckSquare size={16} className="text-orange-500" />
                      ) : (
                        <Square size={16} />
                      )}
                    </button>
                  </th>
                  <th className="py-3 px-4">Company Name</th>
                  <th className="py-3 px-4">Company Owner</th>
                  <th className="py-3 px-4">Create Date</th>
                  <th className="py-3 px-4">Primary Phone</th>
                  <th className="py-3 px-4">Status & Calls</th>
                  <th className="py-3 px-4">Review</th>
                  <th className="py-3 px-4">Associated Numbers</th>
                  <th className="py-3 px-4">Contacts</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {paginatedCompanies.map(comp => {
                  const isSelected = selectedIds.has(comp.id!);
                  const linkedContacts = companyContactsMap.get(comp.id!) || [];
                  const numbers = comp.phoneNumbers || [];
                  const primaryPhone = comp.phone || numbers.find(n => n.isPrimary)?.number || numbers[0]?.number || '';

                  // Check all company & contact phone numbers against Twilio Call History
                  const allCompPhoneDigits = [
                    primaryPhone,
                    ...numbers.map(n => n.number),
                    ...linkedContacts.map(c => c.phone || c.mobile || '')
                  ].map(p => String(p || '').replace(/[^\d]/g, '').slice(-8)).filter(d => d.length >= 8);

                  let verifiedCompanyCalls = 0;
                  allCompPhoneDigits.forEach(d => {
                    if (callHistoryMap.has(d)) {
                      verifiedCompanyCalls += callHistoryMap.get(d)!.length;
                    }
                  });

                  const displayStatus = comp.leadStatus || (verifiedCompanyCalls > 0 ? 'Connected' : 'New');

                  return (
                    <tr
                      key={comp.id}
                      className={`hover:bg-orange-50/20 transition-colors group cursor-pointer ${
                        isSelected ? 'bg-orange-50/40' : ''
                      }`}
                      onClick={() => navigate(`/companies/${comp.id}`)}
                    >
                      {/* Checkbox */}
                      <td className="py-3.5 px-4" onClick={e => e.stopPropagation()}>
                        <button
                          onClick={() => handleToggleSelect(comp.id!)}
                          className="text-slate-300 hover:text-slate-600 flex items-center cursor-pointer"
                        >
                          {isSelected ? (
                            <CheckSquare size={16} className="text-orange-500" />
                          ) : (
                            <Square size={16} />
                          )}
                        </button>
                      </td>

                      {/* Company Name & Domain */}
                      <td className="py-3.5 px-4 font-medium">
                        <div className="flex items-center gap-3">
                          <CompanyLogo domain={comp.domain || comp.website} name={comp.name} />
                          <div>
                            <div className="font-bold text-slate-900 group-hover:text-orange-600 transition-colors flex items-center gap-1.5">
                              {comp.name}
                            </div>
                            {comp.domain ? (
                              <div className="text-[11px] text-slate-400 flex items-center gap-1">
                                <Globe size={10} />
                                {comp.domain}
                              </div>
                            ) : comp.city ? (
                              <div className="text-[11px] text-slate-400">
                                {comp.city} {comp.state ? `, ${comp.state}` : ''}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </td>

                      {/* Owner */}
                      <td className="py-3.5 px-4 text-slate-600">
                        {comp.companyOwner && comp.companyOwner !== 'No owner' ? (
                          <span className="font-medium text-slate-800">{comp.companyOwner}</span>
                        ) : (
                          <span className="text-slate-400 italic">No owner</span>
                        )}
                      </td>

                      {/* Create Date */}
                      <td className="py-3.5 px-4 text-slate-500">
                        {comp.createdAt ? (
                          <span>{new Date(comp.createdAt).toLocaleDateString('en-AU', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                        ) : (
                          <span className="text-slate-400">--</span>
                        )}
                      </td>

                      {/* Primary Phone */}
                      <td className="py-3.5 px-4" onClick={e => e.stopPropagation()}>
                        {primaryPhone ? (
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-slate-700">{primaryPhone}</span>
                            <button
                              onClick={() => setCallTarget({ number: primaryPhone, name: comp.name })}
                              className="p-1 rounded-lg text-orange-500 hover:text-orange-600 hover:bg-orange-50 transition-colors cursor-pointer"
                              title={`Call ${comp.name}`}
                            >
                              <Phone size={13} />
                            </button>
                          </div>
                        ) : (
                          <span className="text-slate-400">--</span>
                        )}
                      </td>

                      {/* Status & Calls Column */}
                      <td className="py-3.5 px-4" onClick={e => e.stopPropagation()}>
                        <div className="space-y-1">
                          <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                            displayStatus === 'Connected' || displayStatus === 'Contacted' || verifiedCompanyCalls > 0
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : displayStatus === 'Open Deal'
                              ? 'bg-purple-50 text-purple-800 border-purple-200'
                              : displayStatus === 'In Progress'
                              ? 'bg-blue-50 text-blue-800 border-blue-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${
                              displayStatus === 'Connected' || displayStatus === 'Contacted' || verifiedCompanyCalls > 0
                                ? 'bg-emerald-500'
                                : displayStatus === 'Open Deal'
                                ? 'bg-purple-500'
                                : displayStatus === 'In Progress'
                                ? 'bg-blue-500'
                                : 'bg-slate-400'
                            }`} />
                            {displayStatus}
                          </span>

                          {verifiedCompanyCalls > 0 && (
                            <div className="flex items-center gap-1 text-[10px] text-emerald-700 font-semibold">
                              <ShieldCheck size={11} className="text-emerald-600" />
                              <span>{verifiedCompanyCalls} {verifiedCompanyCalls === 1 ? 'call' : 'calls'} recorded</span>
                            </div>
                          )}
                          <LastContactedLine record={comp} />
                        </div>
                      </td>

                      {/* Review Rating */}
                      <td className="py-3.5 px-4" onClick={e => e.stopPropagation()}>
                        <ReviewRatingDropdown
                          currentRating={comp.rating}
                          onSelectRating={(r) => handleCompanyRatingChange(comp, r)}
                          size="sm"
                          showStars
                        />
                      </td>

                      {/* Associated Numbers Count Badge */}
                      <td className="py-3.5 px-4" onClick={e => e.stopPropagation()}>
                        {numbers.length > 0 ? (
                          <div className="relative group/popover inline-block">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 group-hover/popover:bg-orange-100 text-slate-700 group-hover/popover:text-orange-800 font-bold text-[11px] border border-slate-200 transition-colors cursor-pointer">
                              <Phone size={11} className="text-orange-500" />
                              {numbers.length} {numbers.length === 1 ? 'number' : 'numbers'}
                            </span>

                            {/* Hover Popover showing all numbers */}
                            <div className="absolute left-0 top-full mt-1.5 hidden group-hover/popover:block z-30 w-64 p-3 bg-white rounded-xl shadow-xl border border-slate-200 text-xs animate-fadeIn">
                              <div className="font-bold text-slate-900 mb-2 pb-1 border-b border-slate-100">
                                {comp.name} Numbers
                              </div>
                              <div className="space-y-2">
                                {numbers.map((n, i) => (
                                  <div key={n.id || i} className="flex items-center justify-between gap-2">
                                    <div>
                                      <div className="text-[10px] uppercase font-bold text-slate-400">{n.label}</div>
                                      <div className="font-mono text-slate-800">{n.number}</div>
                                    </div>
                                    <button
                                      onClick={() => setCallTarget({ number: n.number, name: `${comp.name} (${n.label})` })}
                                      className="p-1 text-orange-600 hover:bg-orange-50 rounded-md"
                                      title="Call"
                                    >
                                      <Phone size={12} />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">0 numbers</span>
                        )}
                      </td>

                      {/* Contacts Count */}
                      <td className="py-3.5 px-4 text-slate-600">
                        {linkedContacts.length > 0 ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 font-bold text-[11px] border border-blue-200">
                            <Users size={11} />
                            {linkedContacts.length} {linkedContacts.length === 1 ? 'contact' : 'contacts'}
                          </span>
                        ) : (
                          <span className="text-slate-400">0 contacts</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => {
                              setEditingCompany(comp);
                              setIsCreateModalOpen(true);
                            }}
                            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                            title="Edit company"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            onClick={() => navigate(`/companies/${comp.id}`)}
                            className="p-1.5 text-slate-400 hover:text-orange-600 hover:bg-orange-50 rounded-lg transition-colors cursor-pointer"
                            title="View company details"
                          >
                            <ExternalLink size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* ── Table Footer: Pagination & Records Info ── */}
        <div className="p-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 bg-slate-50/50">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-700">{totalRecords}</span>
            <span>{totalRecords === 1 ? 'company' : 'companies'}</span>
          </div>

          <div className="flex items-center gap-4">
            {/* Per page dropdown */}
            <div className="flex items-center gap-1.5">
              <span>Show:</span>
              <select
                value={pageSize}
                onChange={e => { setPageSize(Number(e.target.value)); setCurrentPage(1); }}
                className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-700 focus:outline-none cursor-pointer"
              >
                <option value={10}>10 per page</option>
                <option value={25}>25 per page</option>
                <option value={50}>50 per page</option>
                <option value={100}>100 per page</option>
              </select>
            </div>

            {/* Prev / Next buttons */}
            <div className="flex items-center gap-1">
              <button
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage <= 1}
                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-white disabled:opacity-40 disabled:hover:bg-transparent cursor-pointer"
                title="Previous page"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="px-2 font-bold text-slate-700">
                Page {currentPage} of {totalPages}
              </span>
              <button
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage >= totalPages}
                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-white disabled:opacity-40 disabled:hover:bg-transparent cursor-pointer"
                title="Next page"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ── Create / Edit Company Modal ── */}
      {isCreateModalOpen && (
        <CreateCompanyModal
          onClose={() => {
            setIsCreateModalOpen(false);
            setEditingCompany(null);
          }}
          companyToEdit={editingCompany}
          onSaved={() => {
            // Firestore real-time listener updates state automatically
          }}
        />
      )}

      {/* ── Twilio Outbound Call Modal ── */}
      {callTarget && (
        <OutboundCallModal
          toNumber={callTarget.number}
          toName={callTarget.name}
          onClose={() => setCallTarget(null)}
        />
      )}

      {/* ── Connect Gmail / Outlook Modal ── */}
      <ConnectEmailModal
        isOpen={isEmailModalOpen}
        onClose={() => setIsEmailModalOpen(false)}
        onSuccess={() => {
          setIsEmailModalOpen(false);
          toast.success('Email account connected successfully!');
        }}
      />
      </div>
    </div>
  );
}
