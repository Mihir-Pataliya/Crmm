import { useState, useEffect, useCallback } from 'react';
import {
  Search, CheckCircle2, X, Loader2, RefreshCw,
  Users, AlertCircle, ChevronRight, MessageSquare
} from 'lucide-react';
import { db, collection, addDoc, query, where, getDocs, doc, setDoc, getDoc } from '../lib/firebase';
import {
  integrationService, connectGoogle, connectMicrosoft,
  fetchGoogleContacts,
  type ConnectedAccount
} from '../lib/integrations';
import { toast } from '../lib/toast';
import { useAuth } from '../contexts/AuthContext';
import StripeIntegrationModal from '../components/StripeIntegrationModal';
import { apiFetch } from '../lib/api';
import { getBackendUrl } from '../lib/backendUrl';


// ─── Integration definitions ──────────────────────────────────────────
const APPS = [
  {
    id: 'google',
    name: 'Google Workspace',
    subtitle: 'Gmail · Google Calendar · Google Contacts',
    category: 'Email & Calendar',
    description: 'Sync Gmail inbox, Google Calendar meetings, and all Google Contacts into your CRM automatically.',
    features: ['Sync all Google Contacts', 'Log Gmail emails to contact records', 'Import Google Calendar events', 'Auto-match emails to deals'],
    icon: GoogleIcon,
    badgeColor: 'bg-red-50 border-red-200 text-red-700',
    btnColor: 'bg-red-500 hover:bg-red-600',
    provider: 'google' as const,
    envKey: 'VITE_GOOGLE_CLIENT_ID',
  },
  {
    id: 'microsoft',
    name: 'Microsoft Outlook',
    subtitle: 'Outlook Mail · Calendar · People',
    category: 'Email & Calendar',
    description: 'Connect Outlook to sync contacts, emails, and calendar events from Microsoft 365 or personal accounts.',
    features: ['Sync Outlook Contacts (People)', 'Log emails to CRM timeline', 'Pull calendar meetings', 'Works with M365 & personal'],
    icon: OutlookIcon,
    badgeColor: 'bg-blue-50 border-blue-200 text-blue-700',
    btnColor: 'bg-blue-600 hover:bg-blue-700',
    provider: 'microsoft' as const,
    envKey: 'VITE_MSAL_CLIENT_ID',
  },
  {
    id: 'slack',
    name: 'Slack',
    subtitle: 'Notifications · Deal Alerts',
    category: 'Communication',
    description: 'Get real-time Slack alerts when deals are won, tasks are overdue, or new contacts are created.',
    features: ['Deal won/lost alerts', 'Task due reminders', 'New contact notifications', 'Custom channel routing'],
    icon: SlackIcon,
    btnColor: 'bg-purple-600 hover:bg-purple-700',
    provider: 'slack' as const,
    envKey: 'VITE_SLACK_WEBHOOK',
  },
  {
    id: 'ms_teams',
    name: 'Microsoft Teams',
    subtitle: 'Chat & Video',
    category: 'Meetings',
    description: 'Create Teams meetings directly from your CRM calendar and get chat notifications.',
    features: ['Auto-generate Teams links', 'Chat notifications', 'Sync participants', '1-click join'],
    icon: TeamsIcon,
    badgeColor: 'bg-[#eef1fc] border-[#d8dcf0] text-[#5b5fc7]',
    btnColor: 'bg-[#5b5fc7] hover:bg-[#464eb8]',
    provider: 'microsoft' as const,
    envKey: 'VITE_TEAMS_CLIENT_ID',
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp Business',
    subtitle: 'Direct Messaging & Media',
    category: 'Communication',
    description: 'Connect your WhatsApp account to send and receive real-time messages, media, and customer updates directly from the CRM.',
    features: ['Direct QR-code pairing', 'Two-way real-time messaging', 'No Meta templates required', 'Media & document attachments'],
    icon: MessageSquare,
    badgeColor: 'bg-green-50 border-green-200 text-green-700',
    btnColor: 'bg-emerald-600 hover:bg-emerald-700',
    provider: 'whatsapp' as const,
    envKey: null,
  },
];

const TABS = ['All', 'Email & Calendar', 'Communication', 'Meetings'];

const getAppGlowClass = (id: string) => {
  if (id === 'google') return 'hover:glow-google hover:border-red-100';
  if (id === 'microsoft') return 'hover:glow-microsoft hover:border-blue-100';
  if (id === 'slack') return 'hover:glow-slack hover:border-purple-100';
  if (id === 'stripe') return 'hover:glow-stripe hover:border-indigo-100';
  if (id === 'ms_teams') return 'hover:glow-teams hover:border-indigo-100';
  if (id === 'whatsapp') return 'hover:glow-whatsapp hover:border-green-100';
  return 'hover:border-slate-200';
};

// ─── Main Page ────────────────────────────────────────────────────────
export default function Integrations() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('All');
  const [search, setSearch] = useState('');
  const [selectedApp, setSelectedApp] = useState<typeof APPS[0] | null>(null);
  const [connectedAccounts, setConnectedAccounts] = useState<ConnectedAccount[]>(() => integrationService.getConnected());
  const [showStripeModal, setShowStripeModal] = useState(false);
  const [stripeConnected, setStripeConnected] = useState(() => !!localStorage.getItem('crm_stripe_connected'));

  const refreshAccounts = useCallback(() => {
    setConnectedAccounts(integrationService.getConnected());
    setStripeConnected(!!localStorage.getItem('crm_stripe_connected'));
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      refreshAccounts();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshAccounts, user?.uid]);

  useEffect(() => {
    window.addEventListener('crm-integrations-updated', refreshAccounts);
    return () => window.removeEventListener('crm-integrations-updated', refreshAccounts);
  }, [refreshAccounts]);

  useEffect(() => {
    // Fetch global integrations
    const fetchGlobalIntegrations = async () => {
      try {
        const snap = await getDoc(doc(db, 'settings', 'public_integrations'));
        if (snap.exists()) {
          const data = snap.data();
          setConnectedAccounts(prev => {
            const next = [...prev];
            
            // Inject Global Slack
            if (data.slackWebhookUrl && !next.find(a => a.provider === 'slack')) {
              next.push({
                provider: 'slack',
                name: 'Workspace Connected',
                email: 'Global Webhook',
                connectedAt: new Date().toISOString(),
                accessToken: 'global',
                scopes: []
              });
            }
            
            // Inject Global WhatsApp
            if (data.whatsapp && !next.find(a => a.provider === 'whatsapp')) {
              next.push({
                provider: 'whatsapp',
                name: 'Business Connected',
                email: 'WhatsApp',
                connectedAt: new Date().toISOString(),
                accessToken: 'global',
                scopes: []
              });
            }
            
            return next;
          });
        }
      } catch (err) {
        console.warn('Could not load global integrations', err);
      }
    };
    fetchGlobalIntegrations();
  }, [user?.uid]);

  const filteredApps = APPS.filter(app => {
    const matchesTab = activeTab === 'All' || app.category === activeTab;
    const matchesSearch = !search || app.name.toLowerCase().includes(search.toLowerCase());
    return matchesTab && matchesSearch;
  }).sort((a, b) => {
    const isAConnected = a.id === 'stripe' ? stripeConnected : connectedAccounts.some(acc => acc.provider === a.provider);
    const isBConnected = b.id === 'stripe' ? stripeConnected : connectedAccounts.some(acc => acc.provider === b.provider);
    if (isAConnected && !isBConnected) return -1;
    if (!isAConnected && isBConnected) return 1;
    return 0;
  });

  const connectedCount = connectedAccounts.length;

  return (
    <div className="h-[calc(100vh-58px)] overflow-y-auto custom-scrollbar" style={{ background: 'var(--color-bg)' }}>
      <div className="page-transition" style={{ padding: '24px 24px 40px', maxWidth: 1600, margin: '0 auto' }}>
        
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <nav className="flex items-center gap-1 text-[11px] font-bold text-slate-400 uppercase tracking-widest mb-1">
              <span>CRM</span>
              <ChevronRight size={10} />
              <span className="text-orange-500">App Marketplace</span>
            </nav>
            <h1 className="text-2xl font-black text-slate-800 tracking-tight flex items-center gap-2">
              App Marketplace
              {connectedCount > 0 && (
                <span className="text-[10px] font-extrabold bg-emerald-500 text-white px-2.5 py-1 rounded-full uppercase tracking-widest flex items-center gap-1 shadow-sm shadow-emerald-500/10">
                  <CheckCircle2 size={10} /> {connectedCount} connected
                </span>
              )}
            </h1>
            <p className="text-slate-500 text-xs mt-0.5 font-medium">
              Connect your tools and supercharge your CRM workflow.
            </p>
          </div>
          
          <div className="relative group w-full sm:w-auto">
            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-orange-500 transition-colors" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              type="text"
              placeholder="Search apps..."
              className="w-full sm:w-64 pl-10 pr-4 py-2 bg-slate-50/50 hover:bg-slate-50 border border-slate-200 focus:border-orange-500 focus:bg-white rounded-xl text-xs font-bold text-slate-700 outline-none transition-all focus:ring-4 focus:ring-orange-500/10 placeholder:text-slate-400"
            />
          </div>
        </div>

        {/* Navigation Tabs - Capsule Menu style */}
        <div className="flex flex-wrap gap-1.5 p-1 bg-slate-100/60 border border-slate-200/40 rounded-2xl w-fit mb-8">
          {TABS.map(tab => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 text-[10px] font-extrabold rounded-xl uppercase tracking-wider transition-all cursor-pointer ${
                activeTab === tab
                  ? 'bg-white text-slate-800 shadow-sm border border-slate-200/50'
                  : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/20'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        {/* App Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
        {filteredApps.map((app, idx) => {
          const isStripe = app.id === 'stripe';
          const account = app.provider ? connectedAccounts.find(a => a.provider === app.provider) : null;
          const isConnected = isStripe ? stripeConnected : !!account;

          return (
            <div
              key={app.id}
              className={`bg-white rounded-2xl p-6 flex flex-col shadow-sm transition-all duration-300 hover:-translate-y-1 hover:scale-[1.01] group cursor-pointer border border-slate-100 animate-card-fade ${getAppGlowClass(app.id)}`}
              style={{ 
                willChange: 'transform, box-shadow',
                animationDelay: `${idx * 40}ms` 
              }}
              onClick={() => {
                if (isStripe) setShowStripeModal(true);
                else setSelectedApp(app);
              }}
            >
              <div className="flex items-start justify-between mb-4">
                <div className="w-11 h-11 rounded-xl flex items-center justify-center bg-slate-50 border border-slate-100 overflow-hidden flex-shrink-0">
                  <app.icon />
                </div>
                {isConnected ? (
                  <span className={`flex items-center gap-1 text-[9px] font-black uppercase px-2.5 py-1 rounded-md border tracking-wider ${app.badgeColor}`}>
                    <CheckCircle2 size={10} />
                    Connected
                  </span>
                ) : (
                  <span className="text-[9px] font-black text-slate-400 uppercase bg-slate-50 px-2.5 py-1 rounded-md border border-slate-200/70 tracking-wider">
                    Not connected
                  </span>
                )}
              </div>

              <h3 className="font-extrabold text-slate-800 text-sm">{app.name}</h3>
              <p className="text-[10px] text-slate-400 font-bold mt-0.5 mb-2 uppercase tracking-wide">{app.subtitle}</p>
              <p className="text-xs text-slate-500 mb-5 flex-1 leading-relaxed">{app.description}</p>

              {isConnected && account && !isStripe && (
                <div className="flex items-center gap-2 mb-4 p-2.5 bg-green-50/60 rounded-xl border border-green-100">
                  <div className="w-6 h-6 rounded-full bg-green-500 text-white flex items-center justify-center text-[10px] font-extrabold flex-shrink-0">
                    {account.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-extrabold text-green-900 truncate leading-none mb-1">{account.name}</p>
                    <p className="text-[10px] text-green-600 truncate leading-none">{account.email}</p>
                  </div>
                </div>
              )}

              {isConnected && isStripe && (() => {
                const stripeData = JSON.parse(localStorage.getItem('crm_stripe_connected') || 'null');
                return stripeData ? (
                  <div className="flex gap-2.5 mb-4">
                    <div className="flex-1 bg-indigo-50/60 rounded-xl p-2 border border-indigo-100 text-center">
                      <p className="text-xs font-black text-indigo-700 leading-none mb-1">{stripeData.customers}</p>
                      <p className="text-[9px] font-bold text-indigo-500 uppercase tracking-wide">Customers</p>
                    </div>
                    <div className="flex-1 bg-green-50/60 rounded-xl p-2 border border-green-100 text-center">
                      <p className="text-xs font-black text-green-700 leading-none mb-1">${Math.round(stripeData.revenue).toLocaleString()}</p>
                      <p className="text-[9px] font-bold text-green-500 uppercase tracking-wide">Revenue</p>
                    </div>
                  </div>
                ) : null;
              })()}

              <button
                type="button"
                className={`w-full py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all text-white cursor-pointer ${
                  isConnected ? 'bg-slate-900 hover:bg-slate-800' : app.btnColor
                }`}
              >
                {isConnected ? 'Manage Connection' : 'Connect'}
                <ChevronRight size={12} className="inline ml-1 opacity-60" />
              </button>
            </div>
          );
        })}
      </div>


      {/* Detail Modal */}
      {selectedApp && (
        <AppDetailModal
          app={selectedApp}
          account={selectedApp.provider ? connectedAccounts.find(a => a.provider === selectedApp.provider) || null : null}
          onClose={() => setSelectedApp(null)}
          onConnected={refreshAccounts}
          onDisconnected={refreshAccounts}
        />
      )}

        {/* Stripe Modal */}
        {showStripeModal && (
          <StripeIntegrationModal
            onClose={() => setShowStripeModal(false)}
            onConnected={refreshAccounts}
          />
        )}
      </div>
    </div>
  );
}

// ─── App Detail / OAuth Modal ─────────────────────────────────────────
function AppDetailModal({
  app,
  account,
  onClose,
  onConnected,
  onDisconnected,
}: {
  app: typeof APPS[0];
  account: ConnectedAccount | null;
  onClose: () => void;
  onConnected: () => void;
  onDisconnected: () => void;
}) {
  const { user } = useAuth();
  const [step, setStep] = useState<'info' | 'connect' | 'syncing' | 'done' | 'manage'>(!account ? 'info' : 'manage');
  const [clientId, setClientId] = useState(() => {
    if (app.provider === 'google') return localStorage.getItem('crm_google_client_id') || import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
    if (app.provider === 'microsoft') {
      const stored = localStorage.getItem('crm_msal_client_id');
      if (stored && !stored.includes('PASTE_YOUR')) return stored;
      const envVal = import.meta.env.VITE_MSAL_CLIENT_ID || '';
      return envVal.includes('PASTE_YOUR') ? '' : envVal;
    }
    if (app.provider === 'slack') return import.meta.env.VITE_SLACK_WEBHOOK || '';
    return '';
  });
  const [apiToken, setApiToken] = useState('');
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [whatsappStatus, setWhatsappStatus] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [syncStats, setSyncStats] = useState({ contacts: 0 });
  const [showClientIdInput, setShowClientIdInput] = useState(false);

  useEffect(() => {
    if (app.provider !== 'whatsapp') return;
    if (step !== 'connect' && step !== 'manage' && step !== 'syncing' && step !== 'info') return;

    let active = true;
    let timer: any = null;

    const checkStatus = async () => {
      try {
        const res = await apiFetch(`${getBackendUrl()}/api/whatsapp/status`);
        if (!res.ok) return;
        const data = await res.json();
        if (!active) return;

        setWhatsappStatus(data.stateInstance || '');
        if (data.connected) {
          if (!account) {
            integrationService.save({
              provider: 'whatsapp',
              name: 'WhatsApp Business',
              email: `Instance ${data.idInstance || 'Connected'}`,
              accessToken: 'connected',
              connectedAt: new Date().toISOString(),
              scopes: ['chats', 'media']
            });
            onConnected();
            setStep('done');
            toast.success('WhatsApp connected successfully!');
          }
        } else {
          if (data.qrCode) {
            setQrCode(data.qrCode);
            if (step === 'info') {
              setStep('connect');
            }
          }
        }
      } catch (err) {
        console.error('Error checking WhatsApp status:', err);
      }
    };

    checkStatus();
    timer = setInterval(checkStatus, 3000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [app.provider, step, account, onConnected]);

  const handleOAuth = async () => {
    if (!app.provider) {
      toast('This integration is currently disabled.', { icon: '🔧' });
      return;
    }

    if (app.provider === 'whatsapp') {
      try {
        setLoading(true);
        const res = await apiFetch(`${getBackendUrl()}/api/admin/integrations/whatsapp`, {
          method: 'POST',
          body: JSON.stringify({
            idInstance: clientId.trim(),
            apiTokenInstance: apiToken.trim()
          })
        });
        if (!res.ok) throw new Error(await res.text());
        setStep('connect');
      } catch (err: any) {
        toast.error('Failed to configure WhatsApp: ' + (err.message || 'Unknown error'));
      } finally {
        setLoading(false);
      }
      return;
    }

    const id = clientId.trim();
    if (!id || id.includes('PASTE_YOUR_')) {
      setShowClientIdInput(true);
      return;
    }

    // Save to localStorage for next time
    if (app.provider === 'google') localStorage.setItem('crm_google_client_id', id);
    if (app.provider === 'microsoft') localStorage.setItem('crm_msal_client_id', id);
    if (app.provider === 'slack') {
      try {
        setLoading(true);
        await setDoc(doc(db, 'settings', 'integrations'), {
          slackWebhookUrl: id,
          updatedAt: new Date().toISOString()
        }, { merge: true });
        
        await setDoc(doc(db, 'settings', 'public_integrations'), {
          slackWebhookUrl: id
        }, { merge: true });

        // (Removed localStorage.setItem('crm_slack_webhook', id) for security)
        
        integrationService.save({
          provider: 'slack',
          name: 'Slack Workspace',
          email: 'Webhook Connected',
          accessToken: 'webhook',
          connectedAt: new Date().toISOString(),
          scopes: ['incoming-webhook']
        });
        onConnected();
        setStep('done');
        toast.success('Slack Webhook connected successfully!');
      } catch (err: any) {
        toast.error('Failed to connect Slack: ' + (err.message || 'Unknown error'));
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    setShowClientIdInput(false);

    try {
      if (app.provider === 'google') {
        const connAccount = await connectGoogle(id);
        integrationService.save(connAccount);
        onConnected();

        // Now sync contacts
        setStep('syncing');
        setLoading(false);

        const contacts = await fetchGoogleContacts(connAccount.accessToken);
        let count = 0;
        for (const c of contacts) {
          if (!c.name && !c.email) continue;
          
          let q;
          if (user?.uid) {
            q = query(collection(db, 'contacts'), where('email', '==', c.email), where('userId', '==', user.uid));
          } else {
            q = query(collection(db, 'contacts'), where('email', '==', c.email));
          }
          
          const snap = await getDocs(q);
          if (snap.empty) {
            const initials = (c.name || c.email || '?').split(' ').map((n: string) => n[0]).join('').toUpperCase().slice(0, 2);
            await addDoc(collection(db, 'contacts'), { 
              ...c, 
              initials, 
              userId: user?.uid || null,
              createdAt: new Date().toISOString() 
            });
            count++;
          }
        }
        setSyncStats({ contacts: count });
        setStep('done');
        toast.success(`Synced ${count} new contacts!`);
      } else {
        await connectMicrosoft(id);
        setLoading(false);
      }

    } catch (err: any) {
      setLoading(false);
      console.error(err);
      if (err.message?.includes('popup')) {
        toast.error('Popup was blocked. Please allow popups and try again.');
      } else {
        toast.error('Connection failed: ' + (err.message || 'Unknown error'));
      }
    }
  };

  const handleDisconnect = async () => {
    if (!app.provider) return;

    if (app.provider === 'whatsapp') {
      try {
        const res = await apiFetch(`${getBackendUrl()}/api/admin/integrations/whatsapp`, {
          method: 'DELETE'
        });
        if (!res.ok) throw new Error(await res.text());
        integrationService.disconnect('whatsapp');
        onDisconnected();
        toast('WhatsApp disconnected', { icon: '🔌' });
        onClose();
      } catch (err: any) {
        toast.error('Failed to disconnect WhatsApp: ' + (err.message || 'Unknown error'));
      }
      return;
    }

    integrationService.disconnect(app.provider);
    if (app.provider === 'google') localStorage.removeItem('crm_google_client_id');
    if (app.provider === 'microsoft') localStorage.removeItem('crm_msal_client_id');
    onDisconnected();
    toast('Account disconnected', { icon: '🔌' });
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
        {/* Header */}
        <div className="px-6 py-5 border-b border-gray-100 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gray-50 border border-gray-100 flex items-center justify-center overflow-hidden">
              <app.icon />
            </div>
            <div>
              <h2 className="text-lg font-bold text-gray-900">{app.name}</h2>
              <p className="text-xs text-gray-500">{app.subtitle}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-100">
            <X size={20} />
          </button>
        </div>

        <div className="p-6">
          {/* ── INFO / CONNECT step ── */}
          {(step === 'info' || step === 'connect') && (
            <div className="space-y-5">
              <div className="space-y-2">
                <h3 className="font-bold text-gray-900">What you'll get</h3>
                {app.features.map(f => (
                  <div key={f} className="flex items-center gap-2 text-sm text-gray-600">
                    <CheckCircle2 size={15} className="text-green-500 flex-shrink-0" />
                    {f}
                  </div>
                ))}
              </div>

              {app.provider && (
                <>
                  {app.provider === 'whatsapp' ? (
                    <div className="space-y-4 pt-2 border-t border-gray-100">
                      {qrCode ? (
                        <div className="text-center space-y-4 p-4 bg-slate-50 border border-slate-200/60 rounded-2xl">
                          <p className="text-sm font-bold text-slate-800 font-sans">Open WhatsApp on your phone & scan this QR code</p>
                          <p className="text-xs text-slate-500 font-sans">Go to WhatsApp on your phone → Linked Devices → Link a Device</p>
                          <div className="w-52 h-52 bg-white border border-slate-200 rounded-xl p-2 mx-auto flex items-center justify-center overflow-hidden shadow-sm">
                            <img src={qrCode} alt="WhatsApp Login QR Code" className="w-full h-full object-contain" />
                          </div>
                          <div className="flex items-center justify-center gap-2 text-xs text-emerald-600 font-semibold">
                            <Loader2 size={14} className="animate-spin text-emerald-500" />
                            <span>Waiting for QR code scan...</span>
                          </div>
                          <button
                            onClick={onClose}
                            className="w-full py-2.5 bg-slate-100 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-200 transition-colors cursor-pointer"
                          >
                            Close Modal
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-4 text-center">
                          <div className="bg-emerald-50 border border-emerald-100 rounded-xl p-4 flex gap-3 text-left">
                            <AlertCircle size={18} className="text-emerald-600 flex-shrink-0 mt-0.5" />
                            <div className="text-xs text-emerald-800">
                              <p className="font-bold mb-1">WhatsApp Business Pairing</p>
                              <p>Click below to generate your authentication QR code and pair your business WhatsApp account.</p>
                            </div>
                          </div>
                          <div className="flex gap-2 pt-2">
                            <button onClick={onClose} className="flex-1 py-2.5 text-sm font-bold text-gray-600 border border-gray-200 rounded-xl hover:bg-gray-50">
                              Cancel
                            </button>
                            <button
                              onClick={async () => {
                                setLoading(true);
                                try {
                                  const res = await apiFetch(`${getBackendUrl()}/api/whatsapp/connect`, { method: 'POST' });
                                  if (res.ok) {
                                    const data = await res.json();
                                    if (data.qrCode) {
                                      setQrCode(data.qrCode);
                                    }
                                    setStep('connect');
                                  }
                                  // Polling check for QR code
                                  const pollRes = await apiFetch(`${getBackendUrl()}/api/whatsapp/status`);
                                  if (pollRes.ok) {
                                    const pollData = await pollRes.json();
                                    if (pollData.qrCode) setQrCode(pollData.qrCode);
                                  }
                                } catch (err: any) {
                                  toast.error('Failed to generate QR code: ' + err.message);
                                } finally {
                                  setLoading(false);
                                }
                              }}
                              disabled={loading}
                              className="flex-1 py-2.5 text-sm font-bold text-white rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 transition-colors cursor-pointer flex items-center justify-center gap-2"
                            >
                              {loading ? <Loader2 size={16} className="animate-spin" /> : null}
                              <span>{loading ? 'Generating QR...' : 'Connect & Generate QR'}</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      {showClientIdInput ? (
                        <div className="space-y-3">
                          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex gap-3">
                            <AlertCircle size={16} className="text-amber-600 flex-shrink-0 mt-0.5" />
                            <div className="text-xs text-amber-800">
                              <p className="font-bold mb-1">One-time setup needed</p>
                              {app.provider === 'google' ? (
                                <p>Paste your <strong>Google OAuth Client ID</strong> below. Get one free from{' '}
                                  <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer" className="underline font-bold">Google Cloud Console</a>
                                  {' '}→ Credentials → Create OAuth 2.0 Client ID (Web App). Add <code className="bg-amber-100 px-1 rounded">{window.location.origin}</code> as an authorized origin.</p>
                              ) : app.provider === 'slack' ? (
                                <p>Paste your <strong>Slack Incoming Webhook URL</strong> below. Get one by creating a Slack App and enabling Incoming Webhooks.</p>
                              ) : (
                                <p>Paste your <strong>Azure App Client ID</strong> below. Register free at{' '}
                                  <a href="https://portal.azure.com/#blade/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" target="_blank" rel="noreferrer" className="underline font-bold">Azure Portal</a>
                                  {' '}→ App Registrations → New Registration. Set redirect URI to <code className="bg-amber-100 px-1 rounded">{window.location.origin}</code> (SPA type).</p>
                              )}
                            </div>
                          </div>
                          <input
                            type="text"
                            value={clientId}
                            onChange={e => setClientId(e.target.value)}
                            placeholder={
                              app.provider === 'google'
                                ? '123456789-abcde.apps.googleusercontent.com'
                                : app.provider === 'slack'
                                ? 'https://hooks.slack.com/services/...'
                                : 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'
                            }
                            className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] font-mono"
                            autoFocus
                          />
                          <div className="flex gap-2">
                            <button onClick={() => setShowClientIdInput(false)} className="flex-1 py-2 text-sm font-bold text-gray-600 border border-gray-200 rounded-xl hover:bg-gray-50">
                              Cancel
                            </button>
                            <button
                              onClick={handleOAuth}
                              disabled={!clientId.trim()}
                              className={`flex-1 py-2 text-sm font-bold text-white rounded-xl disabled:opacity-50 ${app.btnColor}`}
                            >
                              Connect →
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          onClick={handleOAuth}
                          disabled={loading}
                          className={`w-full flex items-center justify-center gap-3 py-3.5 rounded-xl font-bold text-white text-sm transition-all shadow-sm ${app.btnColor} disabled:opacity-60`}
                        >
                          {loading ? (
                            <Loader2 size={18} className="animate-spin" />
                          ) : (
                            <app.icon />
                          )}
                          {loading ? 'Opening authorization...' : `Connect ${app.name}`}
                        </button>
                      )}
                    </>
                  )}
                </>
              )}

              {!app.provider && (
                <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 text-center">
                  <p className="text-sm text-gray-600 font-medium">This integration requires server-side configuration.</p>
                  <p className="text-xs text-gray-400 mt-1">Contact your admin to enable this integration.</p>
                </div>
              )}
            </div>
          )}

          {/* ── SYNCING step ── */}
          {step === 'syncing' && (
            <div className="text-center py-10">
              <div className="w-16 h-16 bg-green-50 rounded-full flex items-center justify-center mx-auto mb-4">
                <RefreshCw size={28} className="text-green-500 animate-spin" />
              </div>
              <h3 className="text-lg font-bold text-gray-900">Syncing your data...</h3>
              <p className="text-sm text-gray-500 mt-2">Fetching contacts from {app.name}. This may take a moment.</p>
            </div>
          )}

          {/* ── DONE step ── */}
          {step === 'done' && (
            <div className="text-center py-6 space-y-4">
              <div className="w-16 h-16 bg-green-50 rounded-full flex items-center justify-center mx-auto">
                <CheckCircle2 size={32} className="text-green-500" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-gray-900">{app.name} Connected!</h3>
                <p className="text-sm text-gray-500 mt-1">Your account is now synced with UweGrow.</p>
              </div>
              <div className="grid grid-cols-1 gap-3">
                <div className="bg-green-50 border border-green-200 rounded-xl p-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-green-700">
                      <Users size={18} />
                      <span className="font-bold text-sm">Contacts Synced</span>
                    </div>
                    <span className="text-2xl font-bold text-green-700">{syncStats.contacts}</span>
                  </div>
                  <p className="text-xs text-green-600 mt-1">New contacts added to your CRM (duplicates skipped)</p>
                </div>
              </div>
              <button
                onClick={onClose}
                className="w-full py-3 bg-[var(--color-primary)] text-white rounded-xl font-bold text-sm hover:bg-orange-700 transition-colors"
              >
                View Contacts →
              </button>
            </div>
          )}

          {/* ── MANAGE step ── */}
          {step === 'manage' && account && (
            <div className="space-y-5">
              <div className="flex items-center gap-3 p-4 bg-green-50 border border-green-200 rounded-xl">
                <div className="w-10 h-10 rounded-full bg-green-500 text-white flex items-center justify-center font-bold text-sm flex-shrink-0">
                  {account.name.charAt(0).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-green-900 truncate">{account.name}</p>
                  <p className="text-sm text-green-700 truncate">{account.email}</p>
                </div>
                <CheckCircle2 size={20} className="text-green-500 flex-shrink-0" />
              </div>

              {app.provider === 'whatsapp' && whatsappStatus && (
                <div className="flex items-center justify-between text-xs font-bold bg-slate-50 border border-slate-200/50 rounded-xl px-4 py-2.5">
                  <span className="text-slate-500">API Instance Status:</span>
                  <span className={`capitalize ${whatsappStatus === 'authorized' ? 'text-emerald-600' : 'text-amber-600'}`}>
                    {whatsappStatus}
                  </span>
                </div>
              )}

              <div>
                <h4 className="text-sm font-bold text-gray-700 mb-3">Connected on</h4>
                <p className="text-sm text-gray-500">{new Date(account.connectedAt).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p>
              </div>

              <div>
                <h4 className="text-sm font-bold text-gray-700 mb-3">Permissions granted</h4>
                <div className="flex flex-wrap gap-2">
                  {account.scopes.map(s => (
                    <span key={s} className="text-xs font-bold text-gray-600 bg-gray-100 px-2 py-1 rounded-md capitalize">{s}</span>
                  ))}
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => { setStep('info'); }}
                  className={`flex-1 py-2.5 text-white text-sm font-bold rounded-xl flex items-center justify-center gap-2 ${app.btnColor}`}
                >
                  <RefreshCw size={15} />
                  Re-sync Now
                </button>
                <button
                  onClick={handleDisconnect}
                  className="flex-1 py-2.5 text-red-600 text-sm font-bold rounded-xl border border-red-200 hover:bg-red-50 transition-colors"
                >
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

// ─── SVG Icons ────────────────────────────────────────────────────────
function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" className="w-7 h-7">
      <path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"/>
      <path fill="#FF3D00" d="m6.306 14.691 6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"/>
      <path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238A11.91 11.91 0 0 1 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"/>
      <path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 0 1-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"/>
    </svg>
  );
}

function OutlookIcon() {
  return (
    <svg viewBox="0 0 48 48" className="w-7 h-7">
      <path fill="#1976D2" d="M28 8h14a2 2 0 0 1 2 2v28a2 2 0 0 1-2 2H28V8z"/>
      <path fill="#42A5F5" d="M4 10a2 2 0 0 1 2-2h22v32H6a2 2 0 0 1-2-2V10z"/>
      <path fill="#1565C0" d="M28 24 44 12v24L28 24z"/>
      <path fill="#BBDEFB" d="m4 12 24 12L4 36V12z"/>
      <path fill="#fff" d="M14 18c-3.3 0-6 2.7-6 6s2.7 6 6 6 6-2.7 6-6-2.7-6-6-6zm0 10c-2.2 0-4-1.8-4-4s1.8-4 4-4 4 1.8 4 4-1.8 4-4 4z"/>
    </svg>
  );
}

function SlackIcon() {
  return (
    <svg viewBox="0 0 48 48" className="w-7 h-7">
      <path fill="#E91E63" d="M13.5 24a4.5 4.5 0 0 1-4.5-4.5V9a4.5 4.5 0 0 1 9 0v10.5A4.5 4.5 0 0 1 13.5 24z"/>
      <path fill="#00BCD4" d="M24 13.5a4.5 4.5 0 0 1 4.5-4.5H39a4.5 4.5 0 0 1 0 9H28.5A4.5 4.5 0 0 1 24 13.5z"/>
      <path fill="#4CAF50" d="M34.5 24a4.5 4.5 0 0 1 4.5 4.5V39a4.5 4.5 0 0 1-9 0V28.5A4.5 4.5 0 0 1 34.5 24z"/>
      <path fill="#FF9800" d="M24 34.5a4.5 4.5 0 0 1-4.5 4.5H9a4.5 4.5 0 0 1 0-9h10.5A4.5 4.5 0 0 1 24 34.5z"/>
      <circle cx="13.5" cy="34.5" r="4.5" fill="#E91E63"/>
      <circle cx="34.5" cy="13.5" r="4.5" fill="#4CAF50"/>
    </svg>
  );
}

function PhoneIcon() {
  return (
    <svg viewBox="0 0 48 48" className="w-7 h-7">
      <circle cx="24" cy="24" r="24" fill="#FF7A59"/>
      <path fill="#fff" d="M33 29.5c-1.5-.2-3-.6-4.3-1.3-.4-.2-.9-.1-1.2.2l-2.1 2.1C23 29.1 18.9 25 17.5 22.6l2.1-2.1c.3-.3.4-.8.2-1.2C19.1 18 18.7 16.5 18.5 15c-.1-.8-.8-1.5-1.7-1.5h-3c-.9 0-1.8.8-1.8 1.8C12 27.5 20.5 36 32.7 36c1 0 1.8-.8 1.8-1.8v-3c0-.9-.7-1.6-1.5-1.7z"/>
    </svg>
  );
}

function StripeIcon() {
  return (
    <svg viewBox="0 0 48 48" className="w-7 h-7">
      <rect width="48" height="48" rx="10" fill="#6772E5"/>
      <path fill="#fff" d="M22.2 18.4c0-1.2 1-1.7 2.6-1.7 2.3 0 5.2.7 7.5 2V12c-2.5-1-5-1.4-7.5-1.4-6.1 0-10.2 3.2-10.2 8.6 0 8.4 11.5 7 11.5 10.6 0 1.4-1.2 1.9-2.9 1.9-2.5 0-5.7-.9-8.2-2.4v6.9c2.8 1.2 5.6 1.8 8.2 1.8 6.2 0 10.5-3.1 10.5-8.6-.1-9-11.5-7.4-11.5-11z"/>
    </svg>
  );
}

function MeetIcon() {
  return (
    <svg viewBox="0 0 48 48" className="w-7 h-7">
      <path fill="#00832d" d="M34 16v16l10 8V8l-10 8z"/>
      <path fill="#0066da" d="M10 12h16v24H10z"/>
      <path fill="#e94235" d="M10 12l-6 6v12l6 6z"/>
      <path fill="#fbbc04" d="M26 12h8v24h-8z"/>
    </svg>
  );
}

function TeamsIcon() {
  return (
    <svg viewBox="0 0 48 48" className="w-7 h-7">
      <rect width="48" height="48" rx="10" fill="#5b5fc7"/>
      <path fill="#fff" d="M22 14c3.3 0 6 2.7 6 6s-2.7 6-6 6-6-2.7-6-6 2.7-6 6-6zm12 4c2.2 0 4 1.8 4 4s-1.8 4-4 4-4-1.8-4-4 1.8-4 4-4zm-12 14c-6.6 0-14 3.3-14 8v2h28v-2c0-4.7-7.4-8-14-8zm12-2c3.8 0 8 2.2 8 6v2h6v-2c0-4.5-5.5-7.5-10-8z"/>
    </svg>
  );
}
