import { useState, useEffect, useRef } from 'react';
import {
  X, CheckCircle2, AlertCircle,
  CreditCard, Users, DollarSign, TrendingUp, RefreshCw,
  ShieldCheck, Zap, Wifi, Loader2
} from 'lucide-react';
import { db, collection, addDoc, query, where, getDocs } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { toast } from '../lib/toast';
import { apiFetch } from '../lib/api';
import { getBackendUrl } from '../lib/backendUrl';
const STATS_KEY = 'crm_stripe_stats';
const SID_KEY   = 'crm_stripe_session';

const getNowTimestamp = () => Date.now();

interface StripeStats {
  customers: number;
  revenue: number;
  subscriptions: number;
  currency: string;
  connectedAt: string;
  accountName: string;
  accountEmail: string;
}

type Step = 'checking' | 'idle' | 'connecting' | 'syncing' | 'done' | 'manage' | 'error';

interface Props { onClose: () => void; onConnected?: () => void; }

export default function StripeIntegrationModal({ onClose, onConnected }: Props) {
  const { user } = useAuth();
  const [stats, setStats]         = useState<StripeStats | null>(() => {
    const saved = localStorage.getItem(STATS_KEY);
    try {
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [step, setStep]           = useState<Step>(() => {
    return localStorage.getItem(STATS_KEY) ? 'manage' : 'checking';
  });
  const [mode, setMode]           = useState<'direct' | 'oauth'>('direct');
  const [errorMsg, setErrorMsg]   = useState('');
  const [progress, setProgress]   = useState('');
  const [syncedCount, setSyncedCount] = useState(0);
  const popupRef = useRef<Window | null>(null);
  const pollRef  = useRef<ReturnType<typeof setInterval> | null>(null);
  const apiBase = `${getBackendUrl()}/api`;

  const checkBackend = async () => {
    setStep('checking');
    try {
      const res  = await fetch(`${apiBase}/health`, { signal: AbortSignal.timeout(4000) });
      const data = await res.json();
      if (!data.stripeConfigured) {
        setErrorMsg('Backend running but STRIPE_SECRET_KEY not set in server/.env');
        setStep('error');
        return;
      }
      setMode(data.mode || 'direct');
      setStep('idle');
    } catch {
      setErrorMsg('Backend server not running. Run: npm run dev:all');
      setStep('error');
    }
  };

  useEffect(() => {
    const saved = localStorage.getItem(STATS_KEY);
    if (!saved) {
      const timer = setTimeout(() => {
        checkBackend();
      }, 0);
      return () => {
        clearTimeout(timer);
        if (pollRef.current) clearInterval(pollRef.current);
      };
    }
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, []);

  // ── DIRECT MODE: one-click sync ──────────────────────────────────────────
  const handleDirectSync = async () => {
    setStep('syncing');
    setProgress('Connecting to Stripe...');
    try {
      const res = await apiFetch(`${apiBase}/stripe/sync-direct`, { method: 'POST' });
      if (!res.ok) { const e = await res.json(); throw new Error(e.error); }
      const { contacts, accountName, accountEmail, stats: stripeStats } = await res.json();

      await importContacts(contacts, accountName, accountEmail, stripeStats);
    } catch (err: any) {
      toast.error(err.message || 'Sync failed');
      setStep('idle');
    }
  };

  // ── OAUTH MODE: popup flow ───────────────────────────────────────────────
  const handleOAuthConnect = async () => {
    setStep('connecting');
    try {
      const res = await apiFetch(`${apiBase}/stripe/connect`);
      if (!res.ok) throw new Error(await res.text());
      const { url, sessionId } = await res.json();
      localStorage.setItem(SID_KEY, sessionId);

      const w = 600, h = 700;
      const left = window.screenX + (window.outerWidth - w) / 2;
      const top  = window.screenY + (window.outerHeight - h) / 2;
      popupRef.current = window.open(url, 'stripe-connect', `width=${w},height=${h},left=${left},top=${top}`);

      const handleMsg = (e: MessageEvent) => {
        if (e.data?.type !== 'STRIPE_CONNECTED') return;
        window.removeEventListener('message', handleMsg);
        if (pollRef.current) clearInterval(pollRef.current);
        handleOAuthSync(e.data.sessionId, e.data.accountName, e.data.accountEmail);
      };
      window.addEventListener('message', handleMsg);

      pollRef.current = setInterval(async () => {
        if (!popupRef.current?.closed) return;
        clearInterval(pollRef.current!);
        window.removeEventListener('message', handleMsg);
        const sr = await apiFetch(`${apiBase}/stripe/status?sessionId=${encodeURIComponent(sessionId)}`);
        const st = await sr.json();
        if (st.connected) handleOAuthSync(sessionId, st.accountName, st.accountEmail);
        else setStep('idle');
      }, 1000);
    } catch (err: any) {
      toast.error(err.message);
      setStep('idle');
    }
  };

  const handleOAuthSync = async (sessionId: string, accountName: string, accountEmail: string) => {
    setStep('syncing');
    setProgress('Fetching your Stripe data...');
    try {
      const res = await apiFetch(`${apiBase}/stripe/sync`, {
        method: 'POST',
        body: JSON.stringify({ sessionId }),
      });
      if (!res.ok) throw new Error((await res.json()).error);
      const { contacts, stats: stripeStats } = await res.json();
      await importContacts(contacts, accountName, accountEmail, stripeStats);
    } catch (err: any) {
      toast.error(err.message);
      setStep('idle');
    }
  };

  // ── Shared: import contacts into Firestore ───────────────────────────────
  const importContacts = async (contacts: any[], accountName: string, accountEmail: string, stripeStats: any) => {
    let imported = 0;
    for (let i = 0; i < contacts.length; i++) {
      const c = contacts[i];
      setProgress(`Importing ${i + 1} / ${contacts.length} customers...`);

      if (c.email) {
        const q    = query(collection(db, 'contacts'), where('email', '==', c.email), where('userId', '==', user?.uid));
        const snap = await getDocs(q);
        if (!snap.empty) continue; // skip duplicates
      }

      const initials = (c.name || 'SC').split(' ').map((n: string) => n[0]).join('').toUpperCase().slice(0, 2);
      await addDoc(collection(db, 'contacts'), {
        name: c.name, email: c.email, phone: c.phone,
        company: c.company, role: c.role, initials,
        source: 'Stripe', stripeId: c.stripeId,
        stripeTotalRevenue: c.totalRevenue,
        stripeSubscriptionStatus: c.subscriptionStatus,
        stripeCreated: c.stripeCreated,
        userId: user?.uid,
        createdAt: new Date().toISOString(),
      });
      imported++;
    }

    const fullStats: StripeStats = {
      ...stripeStats,
      connectedAt: new Date().toISOString(),
      accountName,
      accountEmail,
    };
    localStorage.setItem(STATS_KEY, JSON.stringify(fullStats));
    setStats(fullStats);
    setSyncedCount(imported);
    setStep('done');
    onConnected?.();
    toast.success(`✅ ${imported} Stripe customers imported!`);
  };

  const handleResync = async () => {
    localStorage.removeItem(STATS_KEY);
    if (mode === 'direct') {
      await handleDirectSync();
    } else {
      const sid = localStorage.getItem(SID_KEY);
      if (!sid) { handleDisconnect(); return; }
      const r = await apiFetch(`${apiBase}/stripe/status?sessionId=${encodeURIComponent(sid)}`);
      const s = await r.json();
      if (s.connected) await handleOAuthSync(sid, s.accountName, s.accountEmail);
      else { toast.error('Session expired. Please reconnect.'); handleDisconnect(); }
    }
  };

  const handleDisconnect = async () => {
    const sid = localStorage.getItem(SID_KEY);
    if (sid) { await apiFetch(`${apiBase}/stripe/disconnect?sessionId=${encodeURIComponent(sid)}`, { method: 'DELETE' }); localStorage.removeItem(SID_KEY); }
    localStorage.removeItem(STATS_KEY);
    setStats(null);
    onConnected?.();
    toast('Stripe disconnected', { icon: '🔌' });
    setStep('idle');
  };

  const fmt = (n: number, c = 'USD') =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: c, maximumFractionDigits: 0 }).format(n);

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">

        {/* Header */}
        <div className="px-6 py-5 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-indigo-50 to-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white shadow-sm border border-indigo-100 flex items-center justify-center overflow-hidden">
              <StripeLogo />
            </div>
            <div>
              <h2 className="text-lg font-bold text-gray-900">Stripe</h2>
              <p className="text-xs text-gray-500">Customers · Revenue · Subscriptions</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-100"><X size={20} /></button>
        </div>

        <div className="p-6">

          {/* CHECKING */}
          {step === 'checking' && (
            <div className="py-12 text-center">
              <Loader2 size={32} className="text-indigo-400 animate-spin mx-auto mb-3" />
              <p className="text-gray-500 text-sm">Connecting to backend...</p>
            </div>
          )}

          {/* ERROR */}
          {step === 'error' && (
            <div className="space-y-5">
              <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex gap-3">
                <AlertCircle size={20} className="text-red-500 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-red-800">Setup needed</p>
                  <p className="text-sm text-red-700 mt-1">{errorMsg}</p>
                </div>
              </div>
              <div className="bg-gray-900 rounded-xl p-4">
                <p className="text-green-400 text-sm font-mono">npm run dev:all</p>
              </div>
              <button onClick={checkBackend} className="w-full flex items-center justify-center gap-2 py-3 bg-indigo-600 text-white rounded-xl font-bold text-sm hover:bg-indigo-700">
                <RefreshCw size={16} /> Check Again
              </button>
            </div>
          )}

          {/* IDLE */}
          {step === 'idle' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-3">
                {[
                  { icon: Users, label: 'All customers imported', color: 'text-blue-500', bg: 'bg-blue-50 border-blue-100' },
                  { icon: DollarSign, label: 'Revenue per contact', color: 'text-green-500', bg: 'bg-green-50 border-green-100' },
                  { icon: TrendingUp, label: 'Subscription status', color: 'text-purple-500', bg: 'bg-purple-50 border-purple-100' },
                  { icon: CreditCard, label: 'Payment history linked', color: 'text-orange-500', bg: 'bg-orange-50 border-orange-100' },
                ].map(({ icon: Icon, label, color, bg }) => (
                  <div key={label} className={`flex items-center gap-2.5 rounded-xl p-3.5 border ${bg}`}>
                    <Icon size={18} className={`${color} flex-shrink-0`} />
                    <span className="text-xs font-bold text-gray-700">{label}</span>
                  </div>
                ))}
              </div>

              <div className="flex items-start gap-2.5 bg-green-50 border border-green-200 rounded-xl p-3.5">
                <ShieldCheck size={16} className="text-green-600 flex-shrink-0 mt-0.5" />
                <p className="text-xs text-green-800">
                  <strong>Secure.</strong> Your Stripe key stays on your local server. We never store or transmit it externally.
                </p>
              </div>

              <button
                onClick={mode === 'direct' ? handleDirectSync : handleOAuthConnect}
                className="w-full flex items-center justify-center gap-3 py-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-sm transition-all shadow-sm hover:shadow-md"
              >
                <Zap size={16} />
                {mode === 'direct' ? 'Sync Stripe Data' : 'Connect with Stripe'}
              </button>
            </div>
          )}

          {/* CONNECTING (OAuth only) */}
          {step === 'connecting' && (
            <div className="py-12 text-center space-y-4">
              <div className="w-16 h-16 bg-indigo-50 rounded-full flex items-center justify-center mx-auto border-2 border-indigo-200 border-dashed animate-pulse">
                <Wifi size={28} className="text-indigo-400" />
              </div>
              <h3 className="text-lg font-bold text-gray-900">Waiting for Stripe...</h3>
              <p className="text-sm text-gray-500">Sign in to Stripe in the popup window</p>
              <button onClick={() => { if (pollRef.current) clearInterval(pollRef.current); setStep('idle'); }}
                className="text-xs text-gray-400 hover:text-gray-600 underline">Cancel</button>
            </div>
          )}

          {/* SYNCING */}
          {step === 'syncing' && (
            <div className="py-10 text-center space-y-5">
              <div className="w-16 h-16 bg-indigo-50 rounded-full flex items-center justify-center mx-auto">
                <RefreshCw size={28} className="text-indigo-500 animate-spin" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-gray-900">Syncing Stripe data...</h3>
                <p className="text-sm text-gray-500 mt-1">{progress}</p>
              </div>
              <div className="w-full bg-gray-100 rounded-full h-1.5">
                <div className="bg-indigo-500 h-1.5 rounded-full animate-pulse w-2/3 transition-all" />
              </div>
            </div>
          )}

          {/* DONE */}
          {step === 'done' && stats && (
            <div className="space-y-5">
              <div className="text-center">
                <div className="w-16 h-16 bg-green-50 rounded-full flex items-center justify-center mx-auto mb-3">
                  <CheckCircle2 size={32} className="text-green-500" />
                </div>
                <h3 className="text-lg font-bold text-gray-900">Stripe Synced!</h3>
                <p className="text-sm text-gray-500 mt-1"><strong>{syncedCount}</strong> new customers added to CRM</p>
              </div>
              <StatsGrid stats={stats} fmt={fmt} />
              <button onClick={onClose} className="w-full py-3 bg-indigo-600 text-white rounded-xl font-bold text-sm hover:bg-indigo-700 transition-colors">
                View Contacts →
              </button>
            </div>
          )}

          {/* MANAGE */}
          {step === 'manage' && stats && (
            <div className="space-y-5">
              <div className="flex items-center gap-3 p-4 bg-indigo-50 border border-indigo-200 rounded-xl">
                <div className="w-9 h-9 bg-indigo-600 rounded-full flex items-center justify-center text-white font-bold flex-shrink-0">
                  {(stats.accountName || 'S').charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-indigo-900 truncate">{stats.accountName}</p>
                  {stats.accountEmail && <p className="text-xs text-indigo-600 truncate">{stats.accountEmail}</p>}
                </div>
                <span className="ml-auto flex items-center gap-1 text-xs font-bold text-green-700 bg-green-100 px-2 py-1 rounded-full flex-shrink-0">
                  <CheckCircle2 size={10} /> Synced
                </span>
              </div>

              <StatsGrid stats={stats} fmt={fmt} />

              <p className="text-xs text-gray-400 text-center">
                Last synced {new Date(stats.connectedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
              </p>

              <div className="flex gap-3">
                <button onClick={handleResync}
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold rounded-xl transition-colors">
                  <RefreshCw size={14} /> Re-sync
                </button>
                <button onClick={handleDisconnect}
                  className="flex-1 py-2.5 text-red-600 text-sm font-bold rounded-xl border border-red-200 hover:bg-red-50 transition-colors">
                  Disconnect
                </button>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}

function StatsGrid({ stats, fmt }: { stats: StripeStats; fmt: (n: number, c?: string) => string }) {
  return (
    <div className="grid grid-cols-3 gap-3">
      <div className="bg-indigo-50 rounded-xl p-4 text-center border border-indigo-100">
        <p className="text-2xl font-bold text-indigo-700">{stats.customers.toLocaleString()}</p>
        <p className="text-xs font-bold text-indigo-500 mt-1">Customers</p>
      </div>
      <div className="bg-green-50 rounded-xl p-4 text-center border border-green-100">
        <p className="text-lg font-bold text-green-700 leading-tight">{fmt(stats.revenue, stats.currency)}</p>
        <p className="text-xs font-bold text-green-500 mt-1">Revenue</p>
      </div>
      <div className="bg-purple-50 rounded-xl p-4 text-center border border-purple-100">
        <p className="text-2xl font-bold text-purple-700">{stats.subscriptions}</p>
        <p className="text-xs font-bold text-purple-500 mt-1">Active Subs</p>
      </div>
    </div>
  );
}

function StripeLogo() {
  return (
    <svg viewBox="0 0 60 25" className="w-9 h-4" fill="none">
      <path d="M5.5 10.2c0-.8.7-1.1 1.8-1.1 1.6 0 3.6.5 5.2 1.4V6.3C10.8 5.6 9 5.3 7.3 5.3 3.4 5.3 1 7.3 1 10.4c0 4.8 6.6 4 6.6 6.1 0 1-.8 1.3-2 1.3-1.7 0-3.9-.7-5.6-1.7v4.1c1.9.8 3.9 1.2 5.6 1.2 4 0 6.7-2 6.7-5.2-.1-5.2-6.8-4.2-6.8-6z" fill="#6772E5"/>
      <path d="M24.4 5.3c-2.2 0-3.6 1-4.3 1.7L19.8 5.6h-4.2v21.5l4.8-1 .02-5.2c.8.6 2 1.4 3.9 1.4 3.9 0 7.5-3.1 7.5-10-.1-6.3-3.7-9-7.45-9zm-1.3 13.8c-1.3 0-2.1-.5-2.6-1V12c.6-.6 1.4-1.1 2.6-1.1 2 0 3.3 2.2 3.3 4.1 0 2-.3 4.1-3.3 4.1z" fill="#6772E5"/>
      <path d="M37.5 4.3l-4.8 1V1.5l4.8-1V4.3zM32.7 5.6h4.8V21h-4.8V5.6z" fill="#6772E5"/>
      <path d="M43.7 7.1l-.3-1.5h-4.1V21h4.8v-10c1.1-1.5 3.1-1.2 3.7-1V5.6c-.6-.2-2.9-.6-4.1 1.5z" fill="#6772E5"/>
      <path d="M52.7 5.3c-5 0-7.7 4.2-7.7 8 0 5.3 3 8 8.2 8 2.3 0 4-.5 5.3-1.3v-3.8c-1.3.7-2.8 1.1-4.7 1.1-1.9 0-3.5-.7-3.7-3h9.3c0-.3.05-.8.05-1.3 0-3.9-2.1-7.7-6.75-7.7zm-2.7 6.4c.2-2.2 1.5-3.1 2.7-3.1 1.1 0 2.3.9 2.3 3.1h-5z" fill="#6772E5"/>
    </svg>
  );
}
