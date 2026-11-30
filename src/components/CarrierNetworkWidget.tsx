import { useState, useEffect, useRef } from 'react';
import { Truck, MapPin, Phone, Mail, Globe, X, Search, ChevronRight, ExternalLink } from 'lucide-react';
import { db, collection, onSnapshot, query, where, limit } from '../lib/firebase';
import { useNavigate } from 'react-router-dom';
import ComposeModal from './mailbox/ComposeModal';
import { integrationService } from '../lib/integrations';
import { toast } from '../lib/toast';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import { useDialer } from '../contexts/DialerContext';

interface Carrier {
  id: string;
  company?: string;
  name?: string;
  phone?: string;
  email?: string;
  website?: string;
  location?: string;
  notes?: string;
  status?: string;
}

function getTruckType(notes?: string) {
  if (!notes) return null;
  const m = notes.match(/Truck:\s*([^|]+)/);
  return m ? m[1].trim() : null;
}

function Avatar({ name }: { name: string }) {
  const initials = (name || '?').split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();
  const hue = [...(name || '')].reduce((acc, c) => acc + c.charCodeAt(0), 0) % 360;
  return (
    <div
      className="w-10 h-10 rounded-full flex items-center justify-center text-white text-[13px] font-bold shrink-0"
      style={{ background: `hsl(${hue}, 55%, 52%)` }}
    >
      {initials}
    </div>
  );
}

export default function CarrierNetworkWidget() {
  const { user } = useAuth();
  const { isAdmin, myTeamMemberIds } = useRole();
  const { openDialer } = useDialer();
  const [carriers, setCarriers] = useState<Carrier[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Carrier | null>(null);
  const [search, setSearch] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeDefaultTo, setComposeDefaultTo] = useState('');

  const connectedAccount = integrationService.getAccount('microsoft') || integrationService.getAccount('google');

  const handleEmailClick = (e: React.MouseEvent, email: string) => {
    e.preventDefault();
    if (!connectedAccount) {
      toast.error('Please connect an email account in Mailbox first.');
      return;
    }
    setComposeDefaultTo(email);
    setComposeOpen(true);
  };

  useEffect(() => {
    if (!user) return;
    const visibleContactIds = Array.from(new Set([...myTeamMemberIds, user.uid, 'unassigned'])).filter(Boolean).slice(0, 10);
    const q = isAdmin
      ? query(collection(db, 'contacts'), where('type', '==', 'carrier'), limit(300))
      : query(collection(db, 'contacts'), where('type', '==', 'carrier'), where('userId', 'in', visibleContactIds), limit(300));
    const unsub = onSnapshot(q, snap => {
      setCarriers(snap.docs.map(d => ({ id: d.id, ...d.data() } as Carrier)));
      setLoading(false);
    }, () => setLoading(false));
    return unsub;
  }, [user, isAdmin, myTeamMemberIds]);

  const filtered = search.trim()
    ? carriers.filter(c => {
        const t = search.toLowerCase();
        return (c.company || c.name || '').toLowerCase().includes(t)
          || (c.location || '').toLowerCase().includes(t)
          || (c.phone || '').includes(t);
      })
    : carriers;

  return (
    <>
      <div className="apple-card flex flex-col overflow-hidden" style={{ background: '#ffffff', height: 440 }}>
        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-5 pb-4">
          <div>
            <div className="flex items-center gap-2.5 mb-1">
              <div className="flex items-center justify-center" style={{ width: 30, height: 30, borderRadius: 9, background: 'rgba(249,115,22,0.14)' }}>
                <Truck size={15} style={{ color: '#ea580c' }} />
              </div>
              <h3 className="font-bold text-[17px]" style={{ color: '#1d1d1f' }}>Carrier Network</h3>
            </div>
            <p className="text-[13px] pl-10" style={{ color: '#86868b' }}>
              {loading ? 'Loading…' : `${carriers.length} carriers`}
            </p>
          </div>
          <button
            onClick={() => navigate(search ? `/contacts?type=carrier&search=${encodeURIComponent(search)}` : '/contacts?type=carrier')}
            className="flex items-center gap-1 text-xs font-semibold text-orange-600 hover:text-orange-700 transition-colors"
          >
            View all <ExternalLink size={11} />
          </button>
        </div>

        {/* Search */}
        <div className="px-4 pb-3">
          <div
            className="flex items-center gap-2 px-3.5 py-2.5"
            style={{ background: '#f2f2f7', borderRadius: 12 }}
          >
            <Search size={13} className="text-gray-400 shrink-0" />
            <input
              ref={inputRef}
              type="text"
              placeholder="Search carriers…"
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="flex-1 text-sm bg-transparent outline-none text-gray-800 placeholder:text-gray-400"
            />
            {search && (
              <button onClick={() => setSearch('')} className="text-gray-400 hover:text-gray-600">
                <X size={12} />
              </button>
            )}
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto divide-y divide-black/[0.06]">
          {loading ? (
            <div className="p-4 space-y-3">
              {[1,2,3,4].map(i => (
                <div key={i} className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-gray-100 animate-pulse shrink-0" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3.5 bg-gray-100 rounded animate-pulse w-2/3" />
                    <div className="h-2.5 bg-gray-100 rounded animate-pulse w-1/3" />
                  </div>
                </div>
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full pb-8 text-center px-6">
              <div className="w-14 h-14 rounded-2xl bg-gray-50 flex items-center justify-center mb-3 border border-gray-100">
                <Truck size={22} className="text-gray-300" />
              </div>
              <p className="text-sm font-semibold text-gray-400">
                {search ? 'No results' : 'No carriers yet'}
              </p>
              <p className="text-xs text-gray-300 mt-1">
                {search ? 'Try a different search term' : 'Import truckies data to get started'}
              </p>
            </div>
          ) : (
            filtered.map(c => (
              <button
                key={c.id}
                onClick={() => setSelected(c)}
                className="w-full text-left flex items-center gap-3 px-5 py-4 hover:bg-black/[0.02] active:bg-black/[0.04] transition-colors group"
              >
                <Avatar name={c.company || c.name || '?'} />
                <div className="flex-1 min-w-0">
                  <p className="text-[15px] font-semibold truncate" style={{ color: '#1d1d1f' }}>
                    {c.company || c.name}
                  </p>
                  <div className="flex items-center gap-2 mt-0.5">
                    {c.location && (
                      <span className="flex items-center gap-1 text-[13px]" style={{ color: '#86868b' }}>
                        <MapPin size={10} className="shrink-0" />{c.location.split(',')[0]}
                      </span>
                    )}
                    {getTruckType(c.notes) && (
                      <span className="text-[10px] font-bold px-1.5 py-px rounded-md" style={{ background: 'rgba(249,115,22,0.10)', color: '#ea580c' }}>
                        {getTruckType(c.notes)}
                      </span>
                    )}
                  </div>
                </div>
                <ChevronRight size={16} className="text-[#c7c7cc] group-hover:text-[#8e8e93] transition-colors shrink-0" />
              </button>
            ))
          )}
        </div>

        {/* Footer */}
        {!loading && filtered.length > 0 && (
          <div className="px-5 py-3 border-t border-gray-50 text-center">
            <button
              onClick={() => navigate(search ? `/contacts?type=carrier&search=${encodeURIComponent(search)}` : '/contacts?type=carrier')}
              className="text-xs text-gray-400 hover:text-orange-600 font-medium transition-colors"
            >
              See all {search ? filtered.length + ' results' : carriers.length + ' carriers'} →
            </button>
          </div>
        )}
      </div>

      {/* Detail Sheet */}
      {selected && (
        <div
          className="fixed inset-0 bg-black/30 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-4"
          onClick={() => setSelected(null)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl w-full max-w-sm overflow-hidden animate-in slide-in-from-bottom-4 duration-200"
            onClick={e => e.stopPropagation()}
          >
            {/* Sheet handle */}
            <div className="flex justify-center pt-3 pb-1 sm:hidden">
              <div className="w-10 h-1 bg-gray-200 rounded-full" />
            </div>

            {/* Identity */}
            <div className="px-6 pt-5 pb-4 flex items-center gap-4 border-b border-gray-50">
              <Avatar name={selected.company || selected.name || '?'} />
              <div>
                <h3 className="font-bold text-gray-900 text-base leading-snug">
                  {selected.company || selected.name}
                </h3>
                {selected.company && selected.name && selected.company !== selected.name && (
                  <p className="text-xs text-gray-400 mt-0.5">{selected.name}</p>
                )}
                {getTruckType(selected.notes) && (
                  <span className="inline-block mt-1 text-[10px] font-bold bg-orange-50 text-orange-600 border border-orange-100 px-2 py-0.5 rounded-full">
                    {getTruckType(selected.notes)}
                  </span>
                )}
              </div>
              <button
                onClick={() => setSelected(null)}
                className="ml-auto w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center hover:bg-gray-200 transition-colors"
              >
                <X size={14} className="text-gray-500" />
              </button>
            </div>

            {/* Details */}
            <div className="px-6 py-4 space-y-3">
              {selected.location && (
                <div className="flex items-center gap-3 text-sm text-gray-600">
                  <MapPin size={15} className="text-gray-300 shrink-0" />
                  {selected.location}
                </div>
              )}
              {selected.phone && (
                !isAdmin ? (
                  <button
                    onClick={() => openDialer(selected.phone!, selected.company || selected.name || 'Carrier', 'outbound')}
                    className="flex items-center gap-3 text-sm text-blue-600 font-medium hover:text-blue-700 bg-transparent border-none p-0 cursor-pointer text-left"
                  >
                    <Phone size={15} className="text-gray-300 shrink-0" />
                    {selected.phone}
                  </button>
                ) : (
                  <div className="flex items-center gap-3 text-sm text-gray-700 font-medium">
                    <Phone size={15} className="text-gray-300 shrink-0" />
                    {selected.phone}
                  </div>
                )
              )}
              {selected.email && (
                <button onClick={(e) => handleEmailClick(e, selected.email!)} className="flex items-center gap-3 text-sm text-blue-600 font-medium hover:text-blue-700 truncate bg-transparent border-none p-0 cursor-pointer">
                  <Mail size={15} className="text-gray-300 shrink-0" />
                  <span className="truncate">{selected.email}</span>
                </button>
              )}
              {selected.website && (
                <a
                  href={selected.website.startsWith('http') ? selected.website : `https://${selected.website}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 text-sm text-blue-600 font-medium hover:text-blue-700 truncate"
                >
                  <Globe size={15} className="text-gray-300 shrink-0" />
                  <span className="truncate">{selected.website}</span>
                </a>
              )}
            </div>

            {/* Actions */}
            <div className="px-6 pb-6 grid grid-cols-2 gap-2">
              {selected.phone ? (
                !isAdmin ? (
                  <button
                    onClick={() => openDialer(selected.phone!, selected.company || selected.name || 'Carrier', 'outbound')}
                    className="flex items-center justify-center gap-1.5 bg-orange-500 hover:bg-orange-600 text-white font-bold text-sm py-3 rounded-2xl transition-colors active:scale-95 border-none cursor-pointer"
                  >
                    <Phone size={14} /> Call
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(selected.phone!);
                      toast.success('Phone copied to clipboard');
                    }}
                    className="flex items-center justify-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-sm py-3 rounded-2xl transition-colors active:scale-95 border-none cursor-pointer"
                  >
                    <Phone size={14} /> Copy Phone
                  </button>
                )
              ) : <div />}
              <button
                onClick={() => { navigate('/contacts?type=carrier'); setSelected(null); }}
                className="flex items-center justify-center bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-sm py-3 rounded-2xl transition-colors active:scale-95"
              >
                Open Profile
              </button>
            </div>
          </div>
          <ComposeModal 
            isOpen={composeOpen}
            onClose={() => setComposeOpen(false)}
            token={connectedAccount?.accessToken || ''}
            provider={connectedAccount?.provider === 'google' ? 'google' : 'microsoft'}
            defaultTo={composeDefaultTo}
          />
        </div>
      )}
    </>
  );
}
