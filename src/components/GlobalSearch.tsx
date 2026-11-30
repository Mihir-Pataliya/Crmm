import { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  Search, 
  Loader2, 
  Phone, 
  Truck, 
  User as UserIcon, 
  Building2, 
  FileText, 
  MapPin, 
  ArrowRight, 
  Navigation,
  X
} from 'lucide-react';
import { db, collection, query, limit, getDocs, where } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import { isJobAssignedToUser, isContactAssignedToUser } from '../lib/userScope';
import CommandCenterModal from './CommandCenterModal';
import { useEscapeKey } from '../hooks/useEscapeKey';

interface SearchResult {
  id: string;
  type: 'job' | 'contact' | 'company' | 'quote' | 'call';
  label: string;
  sublabel: string;
  tag?: string;
  badge?: string;
  trackingNumber?: string;
  trackingLink?: string;
  route?: string;
  price?: number;
  status?: string;
  entity: any;
}

// Module-level in-memory cache to make searches feel instant (<1ms) as user types
let searchCache: {
  jobs: any[];
  contacts: any[];
  companies: any[];
  quotes: any[];
  calls: any[];
  timestamp: number;
} | null = null;

const CACHE_TTL_MS = 45000; // 45 seconds cache

export default function GlobalSearch() {
  const { user } = useAuth();
  const { isAdmin } = useRole();
  const navigate = useNavigate();
  
  const [searchTerm, setSearchTerm] = useState('');
  const [isFocused, setIsFocused] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [activeCategory, setActiveCategory] = useState<'all' | 'jobs' | 'contacts' | 'companies' | 'quotes' | 'calls'>('all');
  const [selectedIndex, setSelectedIndex] = useState(0);

  const [results, setResults] = useState<{ 
    jobs: SearchResult[];
    contacts: SearchResult[]; 
    companies: SearchResult[];
    quotes: SearchResult[];
    calls: SearchResult[]; 
  }>({ jobs: [], contacts: [], companies: [], quotes: [], calls: [] });

  const [selectedEntity, setSelectedEntity] = useState<SearchResult | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEscapeKey(() => setIsFocused(false));

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsFocused(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Fetch or retrieve cache
  const getSearchData = async () => {
    if (searchCache && Date.now() - searchCache.timestamp < CACHE_TTL_MS) {
      return searchCache;
    }

    const callsPromise = (isAdmin || !user?.uid)
      ? getDocs(query(collection(db, 'call_logs'), limit(1000)))
      : getDocs(query(collection(db, 'call_logs'), where('userId', '==', user.uid), limit(1000)));

    // Parallel fetch of all CRM data without restrictive filters so any field is searchable
    const [jSnap, cSnap, compSnap, qSnap, callSnap] = await Promise.all([
      getDocs(query(collection(db, 'freight_jobs'), limit(5000))),
      getDocs(query(collection(db, 'contacts'), limit(3000))),
      getDocs(query(collection(db, 'companies'), limit(2000))),
      getDocs(query(collection(db, 'quotes'), limit(2000))),
      callsPromise.catch(err => {
        console.warn('[GlobalSearch] Scoped call_logs fetch fallback:', err);
        return { docs: [] } as any;
      })
    ]);

    const data = {
      jobs: jSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) })),
      contacts: cSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) })),
      companies: compSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) })),
      quotes: qSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) })),
      calls: callSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() as any) })),
      timestamp: Date.now()
    };

    searchCache = data;
    return data;
  };

  // Debounced search logic
  useEffect(() => {
    if (!user || !searchTerm.trim() || searchTerm.length < 2) {
      setResults({ jobs: [], contacts: [], companies: [], quotes: [], calls: [] });
      setIsSearching(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const rawTerm = searchTerm.trim();
        const term = rawTerm.toLowerCase();
        const cleanTerm = term.replace(/[^\d]/g, '');
        const data = await getSearchData();

        const safeStr = (v: any) => (v === null || v === undefined ? '' : String(v)).toLowerCase();

        // 1. MATCH FREIGHT JOBS (Job Ref, Tracking No, Consignment, Shipper, Carrier, Route, Rep, Notes)
        const matchedJobs: SearchResult[] = data.jobs
          .filter(j => {
            if (!isAdmin && !isJobAssignedToUser(j, user)) return false;
            const mRef = safeStr(j.jobRef).includes(term) || safeStr(j.jobNumber).includes(term) || safeStr(j.jobNo).includes(term);
            const mTracking = safeStr(j.trackingNumber).includes(term);
            const mConsignment = safeStr(j.consignmentNumber || j.consignmentNo || j.connote).includes(term);
            const mShip = safeStr(j.shipper).includes(term);
            const mShipContact = cleanTerm && safeStr(j.shipperContact).replace(/[^\d]/g, '').includes(cleanTerm);
            const mCar = safeStr(j.carrier).includes(term);
            const mCarContact = cleanTerm && safeStr(j.carrierContact).replace(/[^\d]/g, '').includes(cleanTerm);
            const mPickup = safeStr(j.pickupAddress).includes(term);
            const mDeliv = safeStr(j.deliveryAddress).includes(term);
            const mAssigned = safeStr(j.assignedTo).includes(term);
            const mGoods = safeStr(j.goodsDescription).includes(term);
            const mNotes = safeStr(j.notes).includes(term);
            const mPlatform = safeStr(j.platform).includes(term);
            const mId = safeStr(j.id).includes(term);

            return mRef || mTracking || mConsignment || mShip || mShipContact || mCar || mCarContact || 
                   mPickup || mDeliv || mAssigned || mGoods || mNotes || mPlatform || mId;
          })
          .slice(0, 12)
          .map(j => {
            const pickupShort = j.pickupAddress ? String(j.pickupAddress).split(',')[0] : '';
            const delivShort = j.deliveryAddress ? String(j.deliveryAddress).split(',')[0] : '';
            const routeStr = (pickupShort || delivShort) ? `${pickupShort || 'Origin'} → ${delivShort || 'Dest'}` : '';

            return {
              id: j.id,
              type: 'job' as const,
              label: j.jobRef || `Job #${j.id.slice(0, 8)}`,
              sublabel: `${j.shipper || 'Customer'} · ${j.carrier || 'Carrier'}${j.assignedTo ? ` (${j.assignedTo})` : ''}`,
              tag: j.platform || 'B2B',
              trackingNumber: j.trackingNumber || '',
              trackingLink: j.trackingLink || '',
              route: routeStr,
              price: j.customerPrice ? Number(j.customerPrice) : undefined,
              status: j.status || 'booked',
              entity: j
            };
          });

        // 1b. DIRECT FIRESTORE FALLBACK: If query could be a jobRef or tracking number and not in cache, query directly
        if (matchedJobs.length < 3 && rawTerm.length >= 3) {
          try {
            const directPromises = [
              getDocs(query(collection(db, 'freight_jobs'), where('jobRef', '==', rawTerm), limit(5))),
              getDocs(query(collection(db, 'freight_jobs'), where('trackingNumber', '==', rawTerm), limit(5))),
            ];
            const directSnaps = await Promise.all(directPromises);
            for (const snap of directSnaps) {
              for (const docSnap of snap.docs) {
                if (!matchedJobs.some(mj => mj.id === docSnap.id)) {
                  const j = { id: docSnap.id, ...(docSnap.data() as any) };
                  if (!isAdmin && !isJobAssignedToUser(j, user)) continue;
                  const pickupShort = j.pickupAddress ? String(j.pickupAddress).split(',')[0] : '';
                  const delivShort = j.deliveryAddress ? String(j.deliveryAddress).split(',')[0] : '';
                  const routeStr = (pickupShort || delivShort) ? `${pickupShort || 'Origin'} → ${delivShort || 'Dest'}` : '';

                  matchedJobs.unshift({
                    id: j.id,
                    type: 'job' as const,
                    label: j.jobRef || `Job #${j.id.slice(0, 8)}`,
                    sublabel: `${j.shipper || 'Customer'} · ${j.carrier || 'Carrier'}${j.assignedTo ? ` (${j.assignedTo})` : ''}`,
                    tag: j.platform || 'B2B',
                    trackingNumber: j.trackingNumber || '',
                    trackingLink: j.trackingLink || '',
                    route: routeStr,
                    price: j.customerPrice ? Number(j.customerPrice) : undefined,
                    status: j.status || 'booked',
                    entity: j
                  });
                }
              }
            }
          } catch (directErr) {
            console.warn('[GlobalSearch] Direct query lookup error:', directErr);
          }
        }

        // 2. MATCH CONTACTS (Name, Email, Phone, Company)
        const matchedContacts: SearchResult[] = data.contacts
          .filter(c => {
            if (!isAdmin && !isContactAssignedToUser(c, user)) return false;
            const mName = safeStr(c.name).includes(term);
            const mEmail = safeStr(c.email).includes(term);
            const mPhone = cleanTerm && safeStr(c.phone).replace(/[^\d]/g, '').includes(cleanTerm);
            const mCompany = safeStr(c.company || c.companyName).includes(term);
            const mTitle = safeStr(c.title).includes(term);

            return mName || mEmail || mPhone || mCompany || mTitle;
          })
          .slice(0, 8)
          .map(c => ({
            id: c.id,
            type: 'contact' as const,
            label: c.name || 'Unnamed Contact',
            sublabel: [c.company || c.companyName, c.phone, c.email].filter(Boolean).join(' · ') || 'No contact details',
            tag: c.company || c.companyName || undefined,
            entity: c
          }));

        // 3. MATCH COMPANIES (Name, Suburb, Phone, Email, Address)
        const matchedCompanies: SearchResult[] = data.companies
          .filter(comp => {
            const mName = safeStr(comp.name).includes(term);
            const mSuburb = safeStr(comp.suburb || comp.state).includes(term);
            const mPhone = cleanTerm && safeStr(comp.phone).replace(/[^\d]/g, '').includes(cleanTerm);
            const mEmail = safeStr(comp.email).includes(term);
            const mAddress = safeStr(comp.address).includes(term);

            return mName || mSuburb || mPhone || mEmail || mAddress;
          })
          .slice(0, 6)
          .map(comp => ({
            id: comp.id,
            type: 'company' as const,
            label: comp.name || 'Unnamed Company',
            sublabel: [comp.suburb, comp.state, comp.phone].filter(Boolean).join(' · ') || 'Company profile',
            tag: comp.industry || undefined,
            entity: comp
          }));

        // 4. MATCH QUOTES (Reference, Customer Name, Origin/Dest, Carrier)
        const matchedQuotes: SearchResult[] = data.quotes
          .filter(q => {
            const mRef = safeStr(q.reference).includes(term);
            const mCustomer = safeStr(q.customerName || q.companyName).includes(term);
            const mOrigin = safeStr(q.origin || q.originSuburb).includes(term);
            const mDest = safeStr(q.destination || q.destinationSuburb).includes(term);
            const mCarrier = safeStr(q.carrier).includes(term);

            return mRef || mCustomer || mOrigin || mDest || mCarrier;
          })
          .slice(0, 6)
          .map(q => {
            const originStr = q.origin || q.originSuburb || '';
            const destStr = q.destination || q.destinationSuburb || '';
            const routeStr = (originStr || destStr) ? `${originStr} → ${destStr}` : '';

            return {
              id: q.id,
              type: 'quote' as const,
              label: q.reference || `Quote #${q.id.slice(0, 8)}`,
              sublabel: [q.customerName || q.companyName, q.carrier].filter(Boolean).join(' · ') || 'Quote estimate',
              route: routeStr,
              price: q.price || q.finalTotal || q.total || undefined,
              status: q.status || 'Saved',
              entity: q
            };
          });

        // 5. MATCH CALL LOGS (From, To, Direction)
        const matchedCalls: SearchResult[] = data.calls
          .filter((c: any) => {
            const fromClean = safeStr(c.from).replace(/[^\d]/g, '');
            const toClean = safeStr(c.to).replace(/[^\d]/g, '');
            const mName = safeStr(c.name).includes(term);
            const mNotes = safeStr(c.notes).includes(term);

            return (cleanTerm && (fromClean.includes(cleanTerm) || toClean.includes(cleanTerm))) || mName || mNotes;
          })
          .slice(0, 5)
          .map((c: any) => ({
            id: c.id,
            type: 'call' as const,
            label: c.direction === 'inbound' ? c.from : c.to,
            sublabel: `${c.direction || 'Call'} · ${c.status || 'Completed'}${c.name ? ` · ${c.name}` : ''}`,
            entity: c
          }));

        setResults({
          jobs: matchedJobs,
          contacts: matchedContacts,
          companies: matchedCompanies,
          quotes: matchedQuotes,
          calls: matchedCalls
        });
        setSelectedIndex(0);
      } catch (err) {
        console.error('Global search error:', err);
      } finally {
        setIsSearching(false);
      }
    }, 180);

    return () => clearTimeout(timer);
  }, [searchTerm, user]);

  // Flattened visible results based on active tab
  const visibleResults = useMemo(() => {
    let list: SearchResult[] = [];
    if (activeCategory === 'all' || activeCategory === 'jobs') list = list.concat(results.jobs);
    if (activeCategory === 'all' || activeCategory === 'contacts') list = list.concat(results.contacts);
    if (activeCategory === 'all' || activeCategory === 'companies') list = list.concat(results.companies);
    if (activeCategory === 'all' || activeCategory === 'quotes') list = list.concat(results.quotes);
    if (activeCategory === 'all' || activeCategory === 'calls') list = list.concat(results.calls);
    return list;
  }, [results, activeCategory]);

  const totalResultsCount = 
    results.jobs.length + 
    results.contacts.length + 
    results.companies.length + 
    results.quotes.length + 
    results.calls.length;

  // Handle direct navigation on click
  const handleSelect = (result: SearchResult) => {
    setIsFocused(false);
    setSearchTerm('');

    if (result.type === 'job') {
      navigate(`/jobs?jobId=${result.id}&search=${encodeURIComponent(result.entity.jobRef || '')}`);
    } else if (result.type === 'contact') {
      navigate(`/contacts/${result.id}`);
    } else if (result.type === 'company') {
      navigate(`/companies/${result.id}`);
    } else if (result.type === 'quote') {
      navigate(`/saved-quotes?search=${encodeURIComponent(result.entity.reference || result.label)}`);
    } else if (result.type === 'call') {
      setSelectedEntity(result);
    }
  };

  // Keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isFocused || visibleResults.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex(prev => (prev + 1) % visibleResults.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex(prev => (prev - 1 + visibleResults.length) % visibleResults.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (visibleResults[selectedIndex]) {
        handleSelect(visibleResults[selectedIndex]);
      }
    }
  };

  return (
    <div className="relative w-full" ref={containerRef}>
      {/* Search Input Box */}
      <div className="relative flex items-center">
        <Search
          size={15}
          className={`absolute left-3.5 top-1/2 -translate-y-1/2 transition-colors pointer-events-none ${
            isFocused ? 'text-orange-600' : 'text-slate-400'
          }`}
        />

        <input
          ref={inputRef}
          type="text"
          placeholder="Search jobs, tracking #, contacts, companies, quotes…"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          onFocus={() => setIsFocused(true)}
          onKeyDown={handleKeyDown}
          className={`w-full pl-10 pr-9 py-2 text-[13px] font-medium rounded-xl outline-none transition-all ${
            isFocused 
              ? 'bg-white border-orange-500 ring-2 ring-orange-500/15 text-slate-900 shadow-sm' 
              : 'bg-slate-100 hover:bg-slate-150 border-transparent text-slate-800'
          } border`}
        />

        {isSearching ? (
          <Loader2 size={14} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-slate-400 pointer-events-none" />
        ) : searchTerm ? (
          <button 
            onClick={() => { setSearchTerm(''); inputRef.current?.focus(); }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 rounded-md transition-colors"
          >
            <X size={13} />
          </button>
        ) : null}
      </div>

      {/* Floating Dropdown Results */}
      {isFocused && searchTerm.trim().length >= 2 && (
        <div className="absolute top-full left-1/2 -translate-x-1/2 mt-2 w-[92vw] sm:w-[500px] md:w-[600px] bg-white border border-slate-200/90 rounded-2xl shadow-2xl overflow-hidden z-[110] animate-in fade-in slide-in-from-top-2 duration-150 ring-1 ring-slate-900/10">
          
          {/* Quick Filter Category Pills */}
          <div className="flex items-center gap-1.5 p-2 bg-slate-50/90 border-b border-slate-100 overflow-x-auto scrollbar-none">
            <button
              onClick={() => setActiveCategory('all')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer shrink-0 ${
                activeCategory === 'all' ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              All ({totalResultsCount})
            </button>
            {results.jobs.length > 0 && (
              <button
                onClick={() => setActiveCategory('jobs')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
                  activeCategory === 'jobs' ? 'bg-orange-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                <Truck size={12} />
                Jobs ({results.jobs.length})
              </button>
            )}
            {results.contacts.length > 0 && (
              <button
                onClick={() => setActiveCategory('contacts')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
                  activeCategory === 'contacts' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                <UserIcon size={12} />
                Contacts ({results.contacts.length})
              </button>
            )}
            {results.companies.length > 0 && (
              <button
                onClick={() => setActiveCategory('companies')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
                  activeCategory === 'companies' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                <Building2 size={12} />
                Companies ({results.companies.length})
              </button>
            )}
            {results.quotes.length > 0 && (
              <button
                onClick={() => setActiveCategory('quotes')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
                  activeCategory === 'quotes' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                <FileText size={12} />
                Quotes ({results.quotes.length})
              </button>
            )}
            {results.calls.length > 0 && (
              <button
                onClick={() => setActiveCategory('calls')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
                  activeCategory === 'calls' ? 'bg-teal-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                <Phone size={12} />
                Calls ({results.calls.length})
              </button>
            )}
          </div>

          {/* Results List */}
          <div className="max-h-[440px] overflow-y-auto divide-y divide-slate-100 p-1.5">
            {!isSearching && totalResultsCount === 0 && (
              <div className="p-8 text-center">
                <Search size={28} className="mx-auto text-slate-300 mb-2" />
                <p className="text-sm font-bold text-slate-700">No matching records found</p>
                <p className="text-xs text-slate-400 mt-1">
                  Try searching by job number, tracking ID, shipper name, carrier, or phone number.
                </p>
              </div>
            )}

            {/* FREIGHT JOBS SECTION */}
            {(activeCategory === 'all' || activeCategory === 'jobs') && results.jobs.length > 0 && (
              <div className="p-1">
                {activeCategory === 'all' && (
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-2 py-1.5 flex items-center gap-1.5">
                    <Truck size={12} className="text-orange-500" />
                    Freight Jobs & Shipments ({results.jobs.length})
                  </p>
                )}
                <div className="space-y-1">
                  {results.jobs.map(res => {
                    const isSelected = visibleResults[selectedIndex]?.id === res.id;
                    const legStatus = (res.status || 'booked').toLowerCase();
                    const statusBg = 
                      legStatus === 'delivered' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                      legStatus === 'in_transit' ? 'bg-violet-50 text-violet-700 border-violet-200' :
                      legStatus === 'booked' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                      legStatus === 'pending' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                      legStatus === 'cancelled' ? 'bg-slate-100 text-slate-600 border-slate-200' :
                      'bg-red-50 text-red-700 border-red-200';

                    return (
                      <button
                        key={res.id}
                        onClick={() => handleSelect(res)}
                        className={`w-full text-left p-2.5 rounded-xl transition-all flex items-center justify-between gap-3 group cursor-pointer ${
                          isSelected ? 'bg-orange-50/90 ring-1 ring-orange-500/30' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div className="w-8 h-8 rounded-lg bg-orange-100 text-orange-600 flex items-center justify-center shrink-0 mt-0.5">
                            <Truck size={15} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap mb-0.5">
                              <span className="font-mono text-xs font-black text-indigo-600">
                                {res.label}
                              </span>
                              {res.trackingNumber && (
                                <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  <Navigation size={9} />
                                  {res.trackingNumber}
                                </span>
                              )}
                              <span className={`inline-flex px-1.5 py-0.2 rounded text-[9px] font-black uppercase border ${statusBg}`}>
                                {res.status}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 font-medium truncate">
                              {res.sublabel}
                            </p>
                            {res.route && (
                              <p className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5 truncate">
                                <MapPin size={10} className="shrink-0" />
                                {res.route}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          {res.price !== undefined && (
                            <span className="text-xs font-black text-slate-900 block">
                              ${res.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          )}
                          <span className="text-[10px] text-slate-400 group-hover:text-orange-600 flex items-center gap-1 justify-end mt-0.5 font-medium">
                            <span>Open Job</span>
                            <ArrowRight size={10} />
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* CONTACTS SECTION */}
            {(activeCategory === 'all' || activeCategory === 'contacts') && results.contacts.length > 0 && (
              <div className="p-1">
                {activeCategory === 'all' && (
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-2 py-1.5 flex items-center gap-1.5">
                    <UserIcon size={12} className="text-indigo-500" />
                    Contacts ({results.contacts.length})
                  </p>
                )}
                <div className="space-y-1">
                  {results.contacts.map(res => {
                    const isSelected = visibleResults[selectedIndex]?.id === res.id;
                    return (
                      <button
                        key={res.id}
                        onClick={() => handleSelect(res)}
                        className={`w-full text-left p-2.5 rounded-xl transition-all flex items-center justify-between gap-3 group cursor-pointer ${
                          isSelected ? 'bg-indigo-50/90 ring-1 ring-indigo-500/30' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-8 h-8 rounded-lg bg-indigo-100 text-indigo-600 flex items-center justify-center shrink-0">
                            <UserIcon size={15} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-black text-slate-900 truncate">{res.label}</span>
                              {res.tag && (
                                <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-slate-100 text-slate-600 border border-slate-200 truncate max-w-[120px]">
                                  {res.tag}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 font-medium truncate mt-0.5">
                              {res.sublabel}
                            </p>
                          </div>
                        </div>
                        <span className="text-[10px] text-slate-400 group-hover:text-indigo-600 flex items-center gap-1 font-medium shrink-0">
                          <span>View Profile</span>
                          <ArrowRight size={10} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* COMPANIES SECTION */}
            {(activeCategory === 'all' || activeCategory === 'companies') && results.companies.length > 0 && (
              <div className="p-1">
                {activeCategory === 'all' && (
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-2 py-1.5 flex items-center gap-1.5">
                    <Building2 size={12} className="text-blue-500" />
                    Companies ({results.companies.length})
                  </p>
                )}
                <div className="space-y-1">
                  {results.companies.map(res => {
                    const isSelected = visibleResults[selectedIndex]?.id === res.id;
                    return (
                      <button
                        key={res.id}
                        onClick={() => handleSelect(res)}
                        className={`w-full text-left p-2.5 rounded-xl transition-all flex items-center justify-between gap-3 group cursor-pointer ${
                          isSelected ? 'bg-blue-50/90 ring-1 ring-blue-500/30' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                            <Building2 size={15} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <span className="text-xs font-black text-slate-900 block truncate">{res.label}</span>
                            <p className="text-xs text-slate-500 font-medium truncate mt-0.5">{res.sublabel}</p>
                          </div>
                        </div>
                        <span className="text-[10px] text-slate-400 group-hover:text-blue-600 flex items-center gap-1 font-medium shrink-0">
                          <span>View Company</span>
                          <ArrowRight size={10} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* QUOTES SECTION */}
            {(activeCategory === 'all' || activeCategory === 'quotes') && results.quotes.length > 0 && (
              <div className="p-1">
                {activeCategory === 'all' && (
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-2 py-1.5 flex items-center gap-1.5">
                    <FileText size={12} className="text-emerald-500" />
                    Rate Quotes ({results.quotes.length})
                  </p>
                )}
                <div className="space-y-1">
                  {results.quotes.map(res => {
                    const isSelected = visibleResults[selectedIndex]?.id === res.id;
                    return (
                      <button
                        key={res.id}
                        onClick={() => handleSelect(res)}
                        className={`w-full text-left p-2.5 rounded-xl transition-all flex items-center justify-between gap-3 group cursor-pointer ${
                          isSelected ? 'bg-emerald-50/90 ring-1 ring-emerald-500/30' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
                            <FileText size={15} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-black text-slate-900">{res.label}</span>
                              {res.route && (
                                <span className="text-[10px] text-slate-400 truncate">{res.route}</span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 font-medium truncate mt-0.5">{res.sublabel}</p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          {res.price !== undefined && (
                            <span className="text-xs font-black text-slate-900 block">
                              ${Number(res.price).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          )}
                          <span className="text-[10px] text-slate-400 group-hover:text-emerald-600 flex items-center gap-1 justify-end font-medium">
                            <span>Open Quote</span>
                            <ArrowRight size={10} />
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* CALL LOGS SECTION */}
            {(activeCategory === 'all' || activeCategory === 'calls') && results.calls.length > 0 && (
              <div className="p-1">
                {activeCategory === 'all' && (
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-2 py-1.5 flex items-center gap-1.5">
                    <Phone size={12} className="text-teal-500" />
                    Call Logs ({results.calls.length})
                  </p>
                )}
                <div className="space-y-1">
                  {results.calls.map(res => {
                    const isSelected = visibleResults[selectedIndex]?.id === res.id;
                    return (
                      <button
                        key={res.id}
                        onClick={() => handleSelect(res)}
                        className={`w-full text-left p-2.5 rounded-xl transition-all flex items-center justify-between gap-3 group cursor-pointer ${
                          isSelected ? 'bg-teal-50/90 ring-1 ring-teal-500/30' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-8 h-8 rounded-lg bg-teal-100 text-teal-600 flex items-center justify-center shrink-0">
                            <Phone size={15} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <span className="text-xs font-black text-slate-900 block truncate">{res.label}</span>
                            <p className="text-xs text-slate-500 font-medium truncate mt-0.5">{res.sublabel}</p>
                          </div>
                        </div>
                        <span className="text-[10px] text-slate-400 group-hover:text-teal-600 flex items-center gap-1 font-medium shrink-0">
                          <span>360° View</span>
                          <ArrowRight size={10} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Footer with Keyboard Hints */}
          <div className="px-4 py-2 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400 font-medium">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1">
                <kbd className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-mono text-slate-600 shadow-xs">↑</kbd>
                <kbd className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-mono text-slate-600 shadow-xs">↓</kbd>
                <span>navigate</span>
              </span>
              <span className="flex items-center gap-1">
                <kbd className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-mono text-slate-600 shadow-xs">↵</kbd>
                <span>select</span>
              </span>
              <span className="flex items-center gap-1">
                <kbd className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-mono text-slate-600 shadow-xs">esc</kbd>
                <span>close</span>
              </span>
            </div>
            <span className="text-slate-500 font-semibold">
              {totalResultsCount} result{totalResultsCount === 1 ? '' : 's'}
            </span>
          </div>
        </div>
      )}

      {/* 360 Call Modal */}
      {selectedEntity && (
        <CommandCenterModal
          entity={selectedEntity.entity}
          type={selectedEntity.type === 'quote' || selectedEntity.type === 'company' ? 'contact' : selectedEntity.type}
          onClose={() => setSelectedEntity(null)}
        />
      )}
    </div>
  );
}

