import React, { useState, useEffect } from 'react';
import {
  X, CheckCircle2, AlertCircle, Loader2, Mail, ExternalLink,
  ChevronRight, RefreshCw, Key, ShieldCheck, Check
} from 'lucide-react';
import {
  integrationService, connectGoogle, connectMicrosoft, testImapSmtpConnection,
  type ConnectedAccount
} from '../lib/integrations';
import { toast } from '../lib/toast';
import { useNavigate } from 'react-router-dom';

interface ConnectEmailModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (account: ConnectedAccount) => void;
}

// ── Icons ────────────────────────────────────────────────────────
function OutlookIcon() {
  return (
    <svg className="w-7 h-7 flex-shrink-0" viewBox="0 0 48 48" fill="none">
      <path d="M28 6H42C43.1046 6 44 6.89543 44 8V40C44 41.1046 43.1046 42 42 42H28V6Z" fill="#0078D4"/>
      <path d="M28 14H38V34H28V14Z" fill="white" fillOpacity="0.8"/>
      <path d="M6 10H28V38H6C4.89543 38 4 37.1046 4 36V12C4 10.8954 4.89543 10 6 10Z" fill="#0364B8"/>
      <path d="M6 14C4.89543 14 4 14.8954 4 16V32C4 33.1046 4.89543 34 6 34H28V14H6Z" fill="#106EBE"/>
      <path d="M12 24C12 21.7909 13.7909 20 16 20C18.2091 20 20 21.7909 20 24C20 26.2091 18.2091 28 16 28C13.7909 28 12 26.2091 12 24Z" fill="white"/>
    </svg>
  );
}

function GoogleIcon() {
  return (
    <svg className="w-7 h-7 flex-shrink-0" viewBox="0 0 24 24">
      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"/>
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z"/>
      <path fill="#FBBC05" d="M5.28 14.27A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.27V6.58H1.25A11.97 11.97 0 0 0 0 12c0 1.92.45 3.74 1.25 5.42l4.03-3.15z"/>
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"/>
    </svg>
  );
}

export default function ConnectEmailModal({ isOpen, onClose, onSuccess }: ConnectEmailModalProps) {
  const navigate = useNavigate();
  const [connectedAccounts, setConnectedAccounts] = useState<ConnectedAccount[]>([]);
  const [activeTab, setActiveTab] = useState<'imap' | 'oauth'>('imap');

  // Direct IMAP / SMTP form state
  const [imapEmail, setImapEmail] = useState('');
  const [imapPassword, setImapPassword] = useState('');
  const [customImapHost, setCustomImapHost] = useState('outlook.office365.com');
  const [customSmtpHost, setCustomSmtpHost] = useState('smtp.office365.com');
  const [showAdvancedServers, setShowAdvancedServers] = useState(false);
  const [isTestingImap, setIsTestingImap] = useState(false);

  // OAuth states
  const [showOutlookConfig, setShowOutlookConfig] = useState(false);
  const [outlookClientId, setOutlookClientId] = useState(() => localStorage.getItem('crm_msal_client_id') || import.meta.env.VITE_MSAL_CLIENT_ID || '');
  
  const [showGoogleConfig, setShowGoogleConfig] = useState(false);
  const [googleClientId, setGoogleClientId] = useState(() => localStorage.getItem('crm_google_client_id') || import.meta.env.VITE_GOOGLE_CLIENT_ID || '');

  // Loading states
  const [loadingProvider, setLoadingProvider] = useState<'microsoft' | 'google' | 'imap' | null>(null);

  const refreshAccounts = () => {
    setConnectedAccounts(integrationService.getConnected());
  };

  useEffect(() => {
    if (!isOpen) return;
    refreshAccounts();
    const handleUpdate = () => refreshAccounts();
    window.addEventListener('crm-integrations-updated', handleUpdate);
    return () => window.removeEventListener('crm-integrations-updated', handleUpdate);
  }, [isOpen]);

  if (!isOpen) return null;

  const imapAccount = connectedAccounts.find(a => a.provider === 'imap');
  const msAccount = connectedAccounts.find(a => a.provider === 'microsoft');
  const gAccount = connectedAccounts.find(a => a.provider === 'google');

  // ── Handle Connect Microsoft Outlook ──────────────────────────
  const handleConnectMicrosoft = async () => {
    const cid = outlookClientId.trim();
    if (!cid || cid.includes('PASTE_YOUR') || cid === 'YOUR_CLIENT_ID') {
      setShowOutlookConfig(true);
      toast('Please enter your Azure / Microsoft App Client ID to connect Outlook.', { icon: 'ℹ️' });
      return;
    }

    setLoadingProvider('microsoft');
    try {
      localStorage.setItem('crm_msal_client_id', cid);
      await connectMicrosoft(cid);
      // loginRedirect redirects browser to Microsoft Login
    } catch (err: any) {
      console.error('Microsoft connect error:', err);
      toast.error(err.message || 'Failed to connect Outlook');
      setLoadingProvider(null);
    }
  };

  // ── Handle Connect Google Gmail ───────────────────────────────
  const handleConnectGoogle = async () => {
    const cid = googleClientId.trim();
    if (!cid || cid.includes('PASTE_YOUR') || cid === 'placeholder') {
      setShowGoogleConfig(true);
      toast('Please enter your Google OAuth Client ID to connect Gmail.', { icon: 'ℹ️' });
      return;
    }

    setLoadingProvider('google');
    try {
      localStorage.setItem('crm_google_client_id', cid);
      const acc = await connectGoogle(cid);
      integrationService.save(acc);
      window.dispatchEvent(new Event('crm-integrations-updated'));
      refreshAccounts();
      toast.success(`Connected to Gmail (${acc.email})!`);
      if (onSuccess) onSuccess(acc);
      setLoadingProvider(null);
    } catch (err: any) {
      console.error('Google connect error:', err);
      toast.error(err.message || 'Failed to connect Google');
      setLoadingProvider(null);
    }
  };

  // ── Handle Connect Direct IMAP / SMTP ─────────────────────────
  const handleConnectImap = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = imapEmail.trim();
    const pass = imapPassword.trim();

    if (!email || !pass) {
      toast.error('Please enter both Email and App Password');
      return;
    }

    setIsTestingImap(true);
    setLoadingProvider('imap');

    try {
      await testImapSmtpConnection({
        email,
        password: pass,
        imapHost: customImapHost.trim() || undefined,
        smtpHost: customSmtpHost.trim() || undefined
      });

      const newAccount: ConnectedAccount = {
        provider: 'imap',
        email,
        name: email.split('@')[0],
        accessToken: 'imap_' + Date.now(),
        connectedAt: new Date().toISOString(),
        scopes: ['mail.read', 'mail.send'],
        password: pass,
        imapHost: customImapHost.trim() || undefined,
        smtpHost: customSmtpHost.trim() || undefined
      };

      integrationService.save(newAccount);
      window.dispatchEvent(new Event('crm-integrations-updated'));
      refreshAccounts();
      toast.success(`Connected to mailbox (${email})!`);
      if (onSuccess) onSuccess(newAccount);
      onClose();
    } catch (err: any) {
      console.error('[IMAP Connection error]:', err);
      toast.error(err.message || 'Connection test failed. Check your email and password.');
    } finally {
      setIsTestingImap(false);
      setLoadingProvider(null);
    }
  };

  // ── Handle Disconnect ─────────────────────────────────────────
  const handleDisconnect = (provider: 'microsoft' | 'google' | 'imap') => {
    integrationService.disconnect(provider);
    if (provider === 'google') localStorage.removeItem('crm_google_client_id');
    if (provider === 'microsoft') localStorage.removeItem('crm_msal_client_id');
    window.dispatchEvent(new Event('crm-integrations-updated'));
    refreshAccounts();
    toast.success(`Disconnected ${provider === 'imap' ? 'Mailbox' : provider === 'microsoft' ? 'Outlook' : 'Gmail'}`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-xl w-full overflow-hidden flex flex-col max-h-[90vh]">
        
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-slate-900 to-slate-800 text-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-white/10 border border-white/20 flex items-center justify-center text-orange-400">
              <Mail size={20} />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Connect Email Account</h2>
              <p className="text-xs text-slate-300">Sync Outlook or Gmail to send emails and track conversations</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white rounded-full hover:bg-white/10 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Method Switcher Tabs */}
        <div className="flex border-b border-slate-100 bg-slate-50/50 px-6 pt-3 gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('imap')}
            className={`pb-2.5 px-3 text-xs font-bold transition-all border-b-2 flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'imap'
                ? 'border-orange-500 text-orange-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Key size={13} />
            Direct Email Password (IMAP / SMTP)
            <span className="text-[10px] bg-emerald-100 text-emerald-700 font-bold px-1.5 py-0.2 rounded-full">Recommended</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('oauth')}
            className={`pb-2.5 px-3 text-xs font-bold transition-all border-b-2 flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'oauth'
                ? 'border-orange-500 text-orange-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <ShieldCheck size={13} />
            OAuth 2.0 Web Login
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-6">

          {activeTab === 'imap' ? (
            /* ── DIRECT IMAP / SMTP CONNECTOR ── */
            <div className="space-y-4">
              {imapAccount ? (
                <div className="p-5 rounded-2xl bg-emerald-50/50 border border-emerald-200 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center font-bold">
                      <Mail size={20} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-bold text-sm text-slate-900">Direct Mailbox Connected</h3>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700">
                          <Check size={10} /> Active
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 font-mono mt-0.5">{imapAccount.email}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        onClose();
                        navigate('/mailbox');
                      }}
                      className="px-3.5 py-1.5 text-xs font-bold text-emerald-700 bg-emerald-100 hover:bg-emerald-200 rounded-xl transition-all cursor-pointer"
                    >
                      Open Mailbox
                    </button>
                    <button
                      onClick={() => handleDisconnect('imap')}
                      className="px-3 py-1.5 text-xs font-medium text-slate-500 hover:text-rose-600 rounded-xl hover:bg-rose-50 transition-all cursor-pointer"
                    >
                      Disconnect
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleConnectImap} className="space-y-4">
                  <div className="p-4 bg-orange-50/60 border border-orange-200/70 rounded-2xl">
                    <h4 className="text-xs font-bold text-orange-950 flex items-center gap-1.5">
                      <Key size={14} className="text-orange-600" />
                      Zero-Azure Setup for Outlook & Microsoft 365
                    </h4>
                    <p className="text-[11px] text-orange-900/80 mt-1 leading-relaxed">
                      Connect Outlook or any email account directly using an <strong>App Password</strong>. No Azure app registrations or redirect URLs required.
                    </p>
                    <p className="text-[10px] text-orange-800/80 mt-2 pt-2 border-t border-orange-200/60 leading-normal">
                      <strong>Tip for Microsoft 365 Work Accounts:</strong> If your company tenant has SMTP Authentication disabled (error 535 5.7.139), enable <em>Authenticated SMTP</em> in the M365 Admin Center for your mailbox, or simply use the <strong>OAuth 2.0 Web Login</strong> tab above.
                    </p>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Email Address <span className="text-orange-500">*</span>
                    </label>
                    <input
                      required
                      type="email"
                      value={imapEmail}
                      onChange={e => {
                        const val = e.target.value;
                        setImapEmail(val);
                        if (val.includes('@')) {
                          const domain = val.split('@')[1]?.toLowerCase();
                          if (['outlook.com', 'hotmail.com', 'live.com'].includes(domain) || domain?.includes('humefreight')) {
                            setCustomImapHost('outlook.office365.com');
                            setCustomSmtpHost('smtp.office365.com');
                          } else if (['gmail.com', 'googlemail.com'].includes(domain)) {
                            setCustomImapHost('imap.gmail.com');
                            setCustomSmtpHost('smtp.gmail.com');
                          }
                        }
                      }}
                      placeholder="e.g. sales@humefreight.com.au or you@outlook.com"
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                        App Password <span className="text-orange-500">*</span>
                      </label>
                      <a
                        href="https://account.live.com/proofs/manage/additional"
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-blue-600 hover:underline flex items-center gap-0.5"
                      >
                        <span>Generate Outlook App Password</span>
                        <ExternalLink size={10} />
                      </a>
                    </div>
                    <input
                      required
                      type="password"
                      value={imapPassword}
                      onChange={e => setImapPassword(e.target.value)}
                      placeholder="Enter 16-character Microsoft App Password"
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                    />
                    <p className="text-[10px] text-slate-400 mt-1">
                      Go to Microsoft Account &rarr; Security &rarr; Advanced Security Options &rarr; App passwords &rarr; Create a new app password.
                    </p>
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={() => setShowAdvancedServers(!showAdvancedServers)}
                      className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 flex items-center gap-1"
                    >
                      <span>{showAdvancedServers ? 'Hide Server Settings' : 'Server Settings (Auto-configured for Outlook)'}</span>
                    </button>

                    {showAdvancedServers && (
                      <div className="grid grid-cols-2 gap-3 mt-2 p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Incoming IMAP Host</label>
                          <input
                            type="text"
                            value={customImapHost}
                            onChange={e => setCustomImapHost(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Outgoing SMTP Host</label>
                          <input
                            type="text"
                            value={customSmtpHost}
                            onChange={e => setCustomSmtpHost(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={isTestingImap}
                    className="w-full py-2.5 bg-orange-500 hover:bg-orange-600 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-orange-500/20 disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer active:scale-98"
                  >
                    {isTestingImap ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        <span>Testing & Connecting Server...</span>
                      </>
                    ) : (
                      <>
                        <Mail size={14} />
                        <span>Test & Connect Mailbox</span>
                        <ChevronRight size={14} />
                      </>
                    )}
                  </button>
                </form>
              )}
            </div>
          ) : (
            /* ── OAUTH CONNECTOR (Azure / Google) ── */
            <div className="space-y-6">
              {/* ── CARD 1: MICROSOFT OUTLOOK ───────────────────────────── */}
              <div className={`p-5 rounded-2xl border transition-all ${
                msAccount
                  ? 'bg-blue-50/50 border-blue-200 ring-1 ring-blue-300/40'
                  : 'bg-white border-slate-200 hover:border-blue-200 hover:shadow-xs'
              }`}>
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <OutlookIcon />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-sm text-slate-900">Microsoft Outlook / 365</h3>
                    {msAccount && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-700">
                        <Check size={10} /> Connected
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5 truncate">
                    {msAccount ? msAccount.email : 'Personal Outlook, Hotmail, and Microsoft 365 Work Accounts'}
                  </p>
                </div>
              </div>

              {/* Action */}
              <div className="flex-shrink-0">
                {msAccount ? (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        onClose();
                        navigate('/mailbox');
                      }}
                      className="px-3 py-1.5 text-xs font-bold text-blue-700 bg-blue-100 hover:bg-blue-200 rounded-xl transition-all"
                    >
                      Open Mailbox
                    </button>
                    <button
                      onClick={() => handleDisconnect('microsoft')}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-400 hover:text-rose-600 rounded-xl hover:bg-rose-50 transition-all"
                    >
                      Disconnect
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={handleConnectMicrosoft}
                    disabled={loadingProvider === 'microsoft'}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 active:scale-95 disabled:opacity-50"
                  >
                    {loadingProvider === 'microsoft' ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        <span>Connecting...</span>
                      </>
                    ) : (
                      <>
                        <span>Connect Outlook</span>
                        <ChevronRight size={14} />
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Outlook Client ID Config Toggle */}
            {!msAccount && (
              <div className="mt-4 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowOutlookConfig(!showOutlookConfig)}
                  className="text-[11px] font-semibold text-slate-500 hover:text-blue-600 flex items-center gap-1"
                >
                  <Key size={12} />
                  <span>{showOutlookConfig ? 'Hide Azure App Configuration' : 'Configure Azure Client ID (Optional)'}</span>
                </button>

                {showOutlookConfig && (
                  <div className="mt-2.5 p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <label className="font-semibold text-slate-700">Azure Application (Client) ID:</label>
                      <a
                        href="https://portal.azure.com/#blade/Microsoft_AAD_RegisteredApps/ApplicationsListBlade"
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-blue-600 hover:underline flex items-center gap-0.5"
                      >
                        <span>Azure Portal</span>
                        <ExternalLink size={10} />
                      </a>
                    </div>
                    <input
                      type="text"
                      placeholder="e.g. xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                      value={outlookClientId}
                      onChange={e => setOutlookClientId(e.target.value)}
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-xs focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                    <div className="space-y-1 text-[11px] text-slate-500 bg-white p-2.5 rounded-lg border border-slate-200/80">
                      <p className="font-semibold text-slate-700">Azure App Setup Instructions:</p>
                      <ul className="list-disc list-inside space-y-0.5 text-slate-600">
                        <li><strong>Supported Account Types:</strong> Select <em>"Accounts in any organizational directory and personal Microsoft accounts"</em> (Multitenant + Personal).</li>
                        <li><strong>Redirect URI Platform:</strong> Add a platform &rarr; <strong>Single-page application (SPA)</strong>.</li>
                        <li><strong>Redirect URI:</strong> <code className="bg-slate-100 px-1 py-0.5 rounded text-[10px] text-blue-700 font-bold">{window.location.origin}</code></li>
                      </ul>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ── CARD 2: GOOGLE WORKSPACE / GMAIL ────────────────────── */}
          <div className={`p-5 rounded-2xl border transition-all ${
            gAccount
              ? 'bg-red-50/50 border-red-200 ring-1 ring-red-300/40'
              : 'bg-white border-slate-200 hover:border-red-200 hover:shadow-xs'
          }`}>
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <GoogleIcon />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-sm text-slate-900">Google Workspace / Gmail</h3>
                    {gAccount && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700">
                        <Check size={10} /> Connected
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5 truncate">
                    {gAccount ? gAccount.email : 'Google Workspace business email and personal @gmail.com'}
                  </p>
                </div>
              </div>

              {/* Action */}
              <div className="flex-shrink-0">
                {gAccount ? (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        onClose();
                        navigate('/mailbox');
                      }}
                      className="px-3 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all"
                    >
                      Open Mailbox
                    </button>
                    <button
                      onClick={() => handleDisconnect('google')}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-400 hover:text-rose-600 rounded-xl hover:bg-rose-50 transition-all"
                    >
                      Disconnect
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={handleConnectGoogle}
                    disabled={loadingProvider === 'google'}
                    className="px-4 py-2 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 active:scale-95 disabled:opacity-50"
                  >
                    {loadingProvider === 'google' ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        <span>Connecting...</span>
                      </>
                    ) : (
                      <>
                        <span>Connect Gmail</span>
                        <ChevronRight size={14} />
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Google Client ID Config Toggle */}
            {!gAccount && (
              <div className="mt-4 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowGoogleConfig(!showGoogleConfig)}
                  className="text-[11px] font-semibold text-slate-500 hover:text-red-600 flex items-center gap-1"
                >
                  <Key size={12} />
                  <span>{showGoogleConfig ? 'Hide Google Cloud Configuration' : 'Configure Google Client ID (Optional)'}</span>
                </button>

                {showGoogleConfig && (
                  <div className="mt-2.5 p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <label className="font-semibold text-slate-700">Google OAuth Client ID:</label>
                      <a
                        href="https://console.cloud.google.com/apis/credentials"
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-red-600 hover:underline flex items-center gap-0.5"
                      >
                        <span>Google Console</span>
                        <ExternalLink size={10} />
                      </a>
                    </div>
                    <input
                      type="text"
                      placeholder="e.g. 123456789-xxxxx.apps.googleusercontent.com"
                      value={googleClientId}
                      onChange={e => setGoogleClientId(e.target.value)}
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-xs focus:ring-2 focus:ring-red-500 outline-none"
                    />
                    <p className="text-[11px] text-slate-400">
                      Authorized JavaScript origin must include: <code className="bg-slate-200 px-1 py-0.5 rounded text-[10px] text-slate-700">{window.location.origin}</code>
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span className="flex items-center gap-1.5">
            <ShieldCheck size={14} className="text-emerald-600" />
            <span>Secure TLS 1.3 / SSL Encrypted Connection</span>
          </span>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl transition-all cursor-pointer"
          >
            Done
          </button>
        </div>

      </div>
    </div>
  );
}
