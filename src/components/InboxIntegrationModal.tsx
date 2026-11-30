import { useState, useEffect, useMemo } from 'react';
import {
  X, CheckCircle2, RefreshCw, Search, Inbox, Send,
  ShieldCheck, Plus, Sparkles, Loader2
} from 'lucide-react';
import { db, collection, addDoc } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import {
  integrationService, connectGoogle, connectMicrosoft,
  sendGoogleMail, sendMail,
  type ConnectedAccount
} from '../lib/integrations';
import { toast } from '../lib/toast';

const getNowTimestamp = () => Date.now();

interface Props {
  onClose: () => void;
  onConnected?: () => void;
}

interface SyncedEmail {
  id: string;
  senderName: string;
  senderEmail: string;
  subject: string;
  body: string;
  timestamp: string;
  provider: 'google' | 'microsoft' | 'slack' | 'whatsapp' | 'imap';
  isSent: boolean;
  syncedToCrm: boolean;
}

// No simulated emails array needed in live mode

export default function InboxIntegrationModal({ onClose, onConnected }: Props) {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<'inbox' | 'accounts' | 'settings'>('inbox');
  const [connectedAccounts, setConnectedAccounts] = useState<ConnectedAccount[]>(() => {
    return integrationService.getConnected();
  });
  const [search, setSearch] = useState('');
  const [emails, setEmails] = useState<SyncedEmail[]>(() => {
    const savedEmails = localStorage.getItem('crm_synced_emails');
    if (savedEmails) {
      try {
        const parsed = JSON.parse(savedEmails) as SyncedEmail[];
        const realOnly = parsed.filter(e => (e.provider as any) !== 'simulated');
        localStorage.setItem('crm_synced_emails', JSON.stringify(realOnly));
        return realOnly;
      } catch {
        return [];
      }
    }
    return [];
  });
  const [selectedEmail, setSelectedEmail] = useState<SyncedEmail | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Connection form inputs
  const [googleClientId, setGoogleClientId] = useState(() => localStorage.getItem('crm_google_client_id') || import.meta.env.VITE_GOOGLE_CLIENT_ID || '');
  const [outlookClientId, setOutlookClientId] = useState(() => localStorage.getItem('crm_msal_client_id') || import.meta.env.VITE_MSAL_CLIENT_ID || '');
  const [showGoogleInput, setShowGoogleInput] = useState(false);
  const [showOutlookInput, setShowOutlookInput] = useState(false);

  // Compose / Reply form
  const [isComposing, setIsComposing] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);

  // Sync settings
  const [autoLog, setAutoLog] = useState(true);
  const [trackOpens, setTrackOpens] = useState(true);
  const [syncSchedule, setSyncSchedule] = useState('15');

  // Load connected accounts and emails
  const refreshAccounts = () => {
    const accs = integrationService.getConnected();
    setConnectedAccounts(accs);
    
    // Load synced emails from localStorage
    const savedEmails = localStorage.getItem('crm_synced_emails');
    if (savedEmails) {
      const parsed = JSON.parse(savedEmails) as SyncedEmail[];
      const realOnly = parsed.filter(e => (e.provider as any) !== 'simulated');
      setEmails(realOnly);
      localStorage.setItem('crm_synced_emails', JSON.stringify(realOnly));
    } else {
      setEmails([]);
    }
  };

  const isConnected = connectedAccounts.length > 0;

  // Helper to decode Gmail Base64Url UTF-8 body
  const decodeBase64UTF8 = (str: string): string => {
    try {
      const base64 = str.replace(/-/g, '+').replace(/_/g, '/');
      const raw = atob(base64);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) {
        bytes[i] = raw.charCodeAt(i);
      }
      return new TextDecoder().decode(bytes);
    } catch (e) {
      return str;
    }
  };

  const getGmailBody = (payload: any): string => {
    if (payload.body?.data) {
      return decodeBase64UTF8(payload.body.data);
    }
    if (payload.parts) {
      for (const part of payload.parts) {
        if (part.mimeType === 'text/plain' && part.body?.data) {
          return decodeBase64UTF8(part.body.data);
        }
        if (part.parts) {
          const body = getGmailBody(part);
          if (body) return body;
        }
      }
    }
    return '';
  };

  // ── Sync Emails ──────────────────────────────────────────────────────────
  const handleSyncEmails = async () => {
    setSyncing(true);
    
    try {
      // If we have actual connected accounts, we try to fetch real emails
      const gmailAccount = connectedAccounts.find(a => a.provider === 'google');
      const outlookAccount = connectedAccounts.find(a => a.provider === 'microsoft');
      
      let fetchedEmails: SyncedEmail[] = [...emails];
      let newCount = 0;
      let errorOccurred = false;

      if (gmailAccount) {
        // Attempt to fetch from Gmail API
        try {
          const res = await fetch(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=5`,
            { headers: { Authorization: `Bearer ${gmailAccount.accessToken}` } }
          );
          if (res.ok) {
            const data = await res.json();
            const messages = data.messages || [];
            
            for (const msg of messages) {
              // Fetch detail
              const detailRes = await fetch(
                `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msg.id}`,
                { headers: { Authorization: `Bearer ${gmailAccount.accessToken}` } }
              );
              if (detailRes.ok) {
                const details = await detailRes.json();
                const subjectHeader = details.payload.headers.find((h: any) => h.name.toLowerCase() === 'subject');
                const fromHeader = details.payload.headers.find((h: any) => h.name.toLowerCase() === 'from');
                const dateHeader = details.payload.headers.find((h: any) => h.name.toLowerCase() === 'date');
                
                const fromStr = fromHeader?.value || 'Unknown Sender';
                const nameMatch = fromStr.match(/^(.*?)\s*<.*?>$/);
                const emailMatch = fromStr.match(/<(.*?)>/);
                
                const senderName = nameMatch ? nameMatch[1] : fromStr;
                const senderEmail = emailMatch ? emailMatch[1] : fromStr;

                const emailId = `gmail_${msg.id}`;
                if (!emails.some(e => e.id === emailId)) {
                  // Parse full email body content
                  const bodyContent = getGmailBody(details.payload) || details.snippet || '';
                  fetchedEmails.unshift({
                    id: emailId,
                    senderName,
                    senderEmail,
                    subject: subjectHeader?.value || '(No Subject)',
                    body: bodyContent,
                    timestamp: new Date(dateHeader?.value || getNowTimestamp()).toISOString(),
                    provider: 'google',
                    isSent: false,
                    syncedToCrm: false
                  });
                  newCount++;
                }
              }
            }
          } else if (res.status === 401 || res.status === 403) {
            errorOccurred = true;
            toast.error('Google Workspace login session expired. Please reconnect in the Email Accounts tab.', { duration: 5000 });
          }
        } catch (e) {
          console.warn('Real Gmail fetch failed:', e);
          errorOccurred = true;
        }
      }

      if (outlookAccount) {
        // Attempt to fetch from Microsoft Graph Mail API
        try {
          const res = await fetch(
            `https://graph.microsoft.com/v1.0/me/messages?$top=5&$select=subject,from,receivedDateTime,bodyPreview,body`,
            { headers: { Authorization: `Bearer ${outlookAccount.accessToken}` } }
          );
          if (res.ok) {
            const data = await res.json();
            const messages = data.value || [];
            
            for (const msg of messages) {
              const fromStr = msg.from?.emailAddress?.name || msg.from?.emailAddress?.address || 'Unknown';
              const senderEmail = msg.from?.emailAddress?.address || '';
              const emailId = `outlook_${msg.id}`;
              
              if (!emails.some(e => e.id === emailId)) {
                fetchedEmails.unshift({
                  id: emailId,
                  senderName: fromStr,
                  senderEmail,
                  subject: msg.subject || '(No Subject)',
                  body: msg.body?.content || msg.bodyPreview || '',
                  timestamp: new Date(msg.receivedDateTime || getNowTimestamp()).toISOString(),
                  provider: 'microsoft',
                  isSent: false,
                  syncedToCrm: false
                });
                newCount++;
              }
            }
          } else if (res.status === 401 || res.status === 403) {
            errorOccurred = true;
            toast.error('Outlook login session expired. Please reconnect in the Email Accounts tab.', { duration: 5000 });
          }
        } catch (e) {
          console.warn('Real Outlook fetch failed:', e);
          errorOccurred = true;
        }
      }

      // Remove any leftover simulated placeholder emails from the cache
      fetchedEmails = fetchedEmails.filter(e => (e.provider as any) !== 'simulated');

      localStorage.setItem('crm_synced_emails', JSON.stringify(fetchedEmails));
      setEmails(fetchedEmails);

      if (connectedAccounts.length > 0) {
        if (newCount > 0) {
          toast.success(`Sync complete! ${newCount} real emails loaded.`);
        } else if (!errorOccurred) {
          toast.success('Sync complete. Your inbox is up-to-date.');
        }
      } else {
        toast.error('Cannot sync: connect an email provider under Sync Settings first!', { icon: '🔑' });
      }
      
      // Auto-log to CRM if setting is enabled
      if (autoLog && newCount > 0) {
        for (const email of fetchedEmails.slice(0, newCount)) {
          await logEmailToCrm(email, false);
        }
      }
    } catch (err) {
      toast.error('Sync failed. Please check connection status.');
    } finally {
      setSyncing(false);
    }
  };

  // ── Log Email to CRM Activities ──────────────────────────────────────────
  const logEmailToCrm = async (email: SyncedEmail, showToast = true) => {
    if (!user) return;
    try {
      const type = email.isSent ? 'email_sent' : 'email_open'; // using email_sent/email_open icons
      const desc = email.isSent
        ? `Sent email to ${email.senderName} (${email.senderEmail}): "${email.subject}"`
        : `Email received from ${email.senderName} (${email.senderEmail}): "${email.subject}"`;
      
      await addDoc(collection(db, 'activities'), {
        type,
        description: desc,
        timestamp: email.timestamp,
        userId: user.uid,
      });

      // Update local state
      const updated = emails.map(e => e.id === email.id ? { ...e, syncedToCrm: true } : e);
      localStorage.setItem('crm_synced_emails', JSON.stringify(updated));
      setEmails(updated);

      if (selectedEmail?.id === email.id) {
        setSelectedEmail(prev => prev ? { ...prev, syncedToCrm: true } : null);
      }

      if (showToast) {
        toast.success('Logged successfully to CRM Activity Feed! 🚀');
        if (onConnected) onConnected(); // Refresh parent dashboard ActivityWidget
      }
    } catch (err: any) {
      toast.error('Failed to log email: ' + err.message);
    }
  };

  // ── Compose / Send Email ──────────────────────────────────────────────────
  const handleSendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!composeTo.trim()) { toast.error('Recipient is required'); return; }
    
    setSendingEmail(true);

    try {
      const providerAccount = connectedAccounts.find(a => a.provider === 'google' || a.provider === 'microsoft');
      if (!providerAccount) {
        throw new Error('Connect Gmail or Outlook before sending email.');
      }

      const subject = composeSubject.trim() || '(No Subject)';
      if (providerAccount.provider === 'google') {
        await sendGoogleMail(providerAccount.accessToken, [composeTo.trim()], [], subject, composeBody);
      } else {
        await sendMail(providerAccount.accessToken, [composeTo.trim()], [], subject, composeBody);
      }

      const newEmail: SyncedEmail = {
        id: `compose_${Date.now()}`,
        senderName: user?.displayName || 'Me',
        senderEmail: composeTo.trim(),
        subject,
        body: composeBody,
        timestamp: new Date().toISOString(),
        provider: providerAccount.provider,
        isSent: true,
        syncedToCrm: false
      };

      const updated = [newEmail, ...emails];
      localStorage.setItem('crm_synced_emails', JSON.stringify(updated));
      setEmails(updated);

      // Auto-log to CRM if checked
      await logEmailToCrm(newEmail, false);

      toast.success('Email sent successfully! 📨');
      setIsComposing(false);
      setComposeTo('');
      setComposeSubject('');
      setComposeBody('');
      setSelectedEmail(newEmail);
      if (onConnected) onConnected(); // Refresh Activity Feed
    } catch (err: any) {
      toast.error('Failed to send: ' + err.message);
    } finally {
      setSendingEmail(false);
    }
  };

  // ── Reconnect / Connect Provider ──────────────────────────────────────────
  const handleConnectProvider = async (provider: 'google' | 'microsoft' | 'slack') => {
    const id = provider === 'google' ? googleClientId.trim() : outlookClientId.trim();
    if (!id) {
      if (provider === 'google') setShowGoogleInput(true);
      else setShowOutlookInput(true);
      return;
    }

    setLoading(true);
    try {
      let connAccount: ConnectedAccount | null = null;
      if (provider === 'google') {
        connAccount = await connectGoogle(id);
        localStorage.setItem('crm_google_client_id', id);
        setShowGoogleInput(false);
      } else {
        connAccount = await connectMicrosoft(id);
        if (!connAccount) return;
        localStorage.setItem('crm_msal_client_id', id);
        setShowOutlookInput(false);
      }

      integrationService.save(connAccount);
      refreshAccounts();
      toast.success(`Connected to ${provider === 'google' ? 'Gmail' : 'Outlook'}!`);
      setActiveTab('inbox');
    } catch (err: any) {
      console.error(err);
      toast.error('Connection failed: ' + (err.message || 'Unknown error'));
    } finally {
      setLoading(false);
    }
  };

  const handleDisconnectProvider = (provider: 'google' | 'microsoft' | 'slack') => {
    integrationService.disconnect(provider);
    if (provider === 'google') {
      localStorage.removeItem('crm_google_client_id');
      setGoogleClientId('');
    } else {
      localStorage.removeItem('crm_msal_client_id');
      setOutlookClientId('');
    }
    refreshAccounts();
    toast('Account disconnected', { icon: '🔌' });
  };

  const handleStartReply = () => {
    if (!selectedEmail) return;
    setComposeTo(selectedEmail.senderEmail);
    setComposeSubject(selectedEmail.subject.startsWith('Re:') ? selectedEmail.subject : `Re: ${selectedEmail.subject}`);
    setComposeBody(`\n\nOn ${new Date(selectedEmail.timestamp).toLocaleString()}, ${selectedEmail.senderName} wrote:\n> ${selectedEmail.body.split('\n').join('\n> ')}`);
    setIsComposing(true);
  };

  // Filter and search
  const filteredEmails = useMemo(() => {
    return emails.filter(e => {
      const queryStr = search.toLowerCase();
      return (
        e.senderName.toLowerCase().includes(queryStr) ||
        e.senderEmail.toLowerCase().includes(queryStr) ||
        e.subject.toLowerCase().includes(queryStr) ||
        e.body.toLowerCase().includes(queryStr)
      );
    });
  }, [emails, search]);

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-in fade-in duration-200">
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-5xl h-[85vh] flex flex-col overflow-hidden border border-gray-100">
        
        {/* Header */}
        <div className="px-6 py-5 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-orange-50/50 via-white to-indigo-50/30 flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-orange-100 border border-orange-200 flex items-center justify-center text-orange-600 shadow-sm">
              <Inbox size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-gray-900">Inbox Sync Center</h2>
                {isConnected && (
                  <span className="flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 bg-green-50 border border-green-200 text-green-700 rounded-full">
                    <CheckCircle2 size={10} /> Active
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500">Sync email conversations and log interactions to CRM</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-100 transition-colors">
            <X size={20} />
          </button>
        </div>

        {/* Tab Selection */}
        <div className="flex border-b border-gray-100 bg-gray-50/50 flex-shrink-0">
          {[
            { id: 'inbox' as const, label: 'Inbox Messages', count: emails.length },
            { id: 'accounts' as const, label: 'Email Accounts', count: connectedAccounts.length },
            { id: 'settings' as const, label: 'Sync Settings', count: 0 }
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => { setActiveTab(tab.id); setIsComposing(false); }}
              className={`px-6 py-3.5 text-sm font-bold border-b-2 transition-all flex items-center gap-2 ${
                activeTab === tab.id
                  ? 'border-orange-500 text-orange-600 bg-white'
                  : 'border-transparent text-gray-500 hover:text-gray-800'
              }`}
            >
              {tab.label}
              {tab.count > 0 && (
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                  activeTab === tab.id ? 'bg-orange-100 text-orange-700' : 'bg-gray-200 text-gray-600'
                }`}>
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Main Panels */}
        <div className="flex-1 flex overflow-hidden bg-gray-50/30">
          
          {/* TAB 1: INBOX MESSAGES */}
          {activeTab === 'inbox' && (
            <div className="flex-1 flex overflow-hidden">
              
              {/* Left Column: Email List */}
              <div className="w-80 border-r border-gray-100 flex flex-col bg-white flex-shrink-0">
                
                {/* Search & Compose */}
                <div className="p-3 border-b border-gray-100 flex gap-2 flex-shrink-0">
                  <div className="relative flex-1">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      placeholder="Search mail..."
                      value={search}
                      onChange={e => setSearch(e.target.value)}
                      className="w-full pl-8 pr-3 py-1.5 bg-gray-50 border border-gray-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                    />
                  </div>
                  <button
                    onClick={() => {
                      if (connectedAccounts.length === 0) {
                        toast.error('Connect your email provider under Sync Settings first!', { icon: '🔑' });
                        return;
                      }
                      setIsComposing(true);
                      setComposeTo('');
                      setComposeSubject('');
                      setComposeBody('');
                    }}
                    className="p-1.5 bg-orange-500 hover:bg-orange-600 text-white rounded-lg flex items-center justify-center hover:shadow-sm transition-colors flex-shrink-0"
                    title="Compose Email"
                  >
                    <Plus size={16} />
                  </button>
                </div>

                {/* Email Items Scroll */}
                <div className="flex-1 overflow-y-auto divide-y divide-gray-50">
                  {filteredEmails.length === 0 ? (
                    <div className="p-8 text-center text-gray-400 text-xs space-y-2">
                      <p>No emails synced.</p>
                      {connectedAccounts.length === 0 && (
                        <p className="text-[10px] text-orange-500 font-bold">Connect your email provider under Sync Settings to start syncing.</p>
                      )}
                    </div>
                  ) : (
                    filteredEmails.map(email => {
                      const isActive = selectedEmail?.id === email.id;
                      const formattedDate = new Date(email.timestamp).toLocaleDateString([], {
                        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
                      });

                      return (
                        <button
                          key={email.id}
                          onClick={() => { setSelectedEmail(email); setIsComposing(false); }}
                          className={`w-full text-left p-4 flex flex-col gap-1 transition-all ${
                            isActive ? 'bg-orange-50/50 border-l-4 border-orange-500 pl-3' : 'hover:bg-gray-50'
                          }`}
                        >
                          <div className="flex justify-between items-start">
                            <span className="font-bold text-gray-800 text-xs truncate max-w-[140px]">
                              {email.senderName}
                            </span>
                            <span className="text-[10px] text-gray-400 flex-shrink-0">
                              {formattedDate}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {email.isSent && (
                              <span className="text-[9px] bg-indigo-50 border border-indigo-100 text-indigo-700 px-1 rounded flex-shrink-0 font-bold uppercase">
                                Sent
                              </span>
                            )}
                            <span className={`text-[9px] px-1 rounded flex-shrink-0 font-bold uppercase ${
                              email.provider === 'google'
                                ? 'bg-red-50 border border-red-100 text-red-600'
                                : email.provider === 'microsoft'
                                ? 'bg-blue-50 border border-blue-100 text-blue-600'
                                : 'bg-gray-100 border border-gray-200 text-gray-600'
                            }`}>
                              {email.provider === 'google' ? 'Gmail' : email.provider === 'microsoft' ? 'Outlook' : 'Demo'}
                            </span>
                            {email.syncedToCrm && (
                              <span className="text-[9px] bg-green-50 border border-green-100 text-green-700 px-1 rounded flex-shrink-0 font-bold uppercase">
                                CRM
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-gray-900 font-semibold truncate mt-0.5">
                            {email.subject}
                          </p>
                          <p className="text-xs text-gray-400 line-clamp-2 mt-0.5 leading-snug">
                            {email.body}
                          </p>
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Footer Sync Button */}
                <div className="p-3 border-t border-gray-100 flex-shrink-0">
                  <button
                    onClick={handleSyncEmails}
                    disabled={syncing}
                    className="w-full flex items-center justify-center gap-2 py-2 bg-gray-900 hover:bg-black text-white text-xs font-bold rounded-lg disabled:opacity-50 transition-colors"
                  >
                    {syncing ? (
                      <><RefreshCw size={12} className="animate-spin" /> Syncing Inbox...</>
                    ) : (
                      <><RefreshCw size={12} /> Sync Latest Emails</>
                    )}
                  </button>
                </div>
              </div>

              {/* Right Column: Display / Form */}
              <div className="flex-1 flex flex-col bg-white overflow-hidden">
                
                {isComposing ? (
                  /* COMPOSE EMAIL FORM */
                  <form onSubmit={handleSendEmail} className="flex-1 flex flex-col overflow-hidden">
                    <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between flex-shrink-0">
                      <h3 className="font-bold text-gray-900 text-sm flex items-center gap-2">
                        <Send size={14} className="text-orange-500" />
                        New Message
                      </h3>
                      <button
                        type="button"
                        onClick={() => setIsComposing(false)}
                        className="text-xs text-gray-400 hover:text-gray-600 underline"
                      >
                        Cancel
                      </button>
                    </div>

                    <div className="p-6 space-y-4 flex-1 overflow-y-auto">
                      <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">To</label>
                        <input
                          type="email"
                          required
                          value={composeTo}
                          onChange={e => setComposeTo(e.target.value)}
                          placeholder="recipient@example.com"
                          className="w-full px-4 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Subject</label>
                        <input
                          type="text"
                          value={composeSubject}
                          onChange={e => setComposeSubject(e.target.value)}
                          placeholder="Regarding inquiry..."
                          className="w-full px-4 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                        />
                      </div>
                      <div className="h-64 flex flex-col">
                        <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Body</label>
                        <textarea
                          required
                          value={composeBody}
                          onChange={e => setComposeBody(e.target.value)}
                          placeholder="Write your email here..."
                          className="w-full flex-1 p-4 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20 resize-none font-sans"
                        />
                      </div>
                    </div>

                    <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-3 flex-shrink-0">
                      <button
                        type="submit"
                        disabled={sendingEmail}
                        className="bg-orange-500 hover:bg-orange-600 text-white px-6 py-2 rounded-lg text-xs font-bold disabled:opacity-60 flex items-center gap-1.5 shadow-sm"
                      >
                        {sendingEmail ? (
                          <><Loader2 size={12} className="animate-spin" /> Sending...</>
                        ) : (
                          <><Send size={12} /> Send Email</>
                        )}
                      </button>
                    </div>
                  </form>
                ) : selectedEmail ? (
                  /* VIEW EMAIL DETAIL */
                  <div className="flex-1 flex flex-col overflow-hidden">
                    {/* Header */}
                    <div className="px-6 py-5 border-b border-gray-100 flex-shrink-0 bg-gray-50/30">
                      <div className="flex justify-between items-start gap-4">
                        <div>
                          <h3 className="font-bold text-gray-900 text-base">{selectedEmail.subject}</h3>
                          <div className="flex items-center gap-2 mt-2">
                            <div className="w-8 h-8 rounded-full bg-gray-100 border border-gray-200 flex items-center justify-center text-xs font-bold text-gray-600">
                              {selectedEmail.senderName.charAt(0).toUpperCase()}
                            </div>
                            <div className="text-xs">
                              <p className="font-bold text-gray-800">{selectedEmail.senderName}</p>
                              <p className="text-gray-400">{selectedEmail.senderEmail}</p>
                            </div>
                          </div>
                        </div>
                        <div className="text-right">
                          <span className="text-[10px] text-gray-400 block font-mono">
                            {new Date(selectedEmail.timestamp).toLocaleString()}
                          </span>
                          <div className="flex justify-end gap-1.5 mt-2">
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase ${
                              selectedEmail.provider === 'google'
                                ? 'bg-red-50 border-red-100 text-red-600'
                                : selectedEmail.provider === 'microsoft'
                                ? 'bg-blue-50 border-blue-100 text-blue-600'
                                : 'bg-gray-100 border-gray-200 text-gray-600'
                            }`}>
                              {selectedEmail.provider === 'google' ? 'Gmail' : selectedEmail.provider === 'microsoft' ? 'Outlook' : 'Demo Mode'}
                            </span>
                            {selectedEmail.syncedToCrm && (
                              <span className="text-[10px] font-bold px-2 py-0.5 bg-green-50 border border-green-200 text-green-700 rounded uppercase">
                                Synced to CRM
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Body */}
                    <div className="flex-1 p-6 overflow-y-auto">
                      <div className="text-sm text-gray-700 whitespace-pre-wrap leading-relaxed">
                        {selectedEmail.body}
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="px-6 py-4 border-t border-gray-100 flex items-center justify-between bg-gray-50/50 flex-shrink-0">
                      <div>
                        {!selectedEmail.syncedToCrm ? (
                          <button
                            onClick={() => logEmailToCrm(selectedEmail)}
                            className="flex items-center gap-1.5 px-4 py-2 bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold rounded-lg transition-colors hover:shadow-sm"
                          >
                            <Sparkles size={12} /> Log to CRM Timeline
                          </button>
                        ) : (
                          <span className="flex items-center gap-1 text-xs font-bold text-green-700 bg-green-50 border border-green-100 px-3 py-1.5 rounded-lg">
                            <CheckCircle2 size={13} /> Saved in Activity Feed
                          </span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={handleStartReply}
                          className="px-4 py-2 text-xs font-bold text-gray-700 bg-white border border-gray-200 hover:border-gray-300 hover:bg-gray-50 rounded-lg transition-colors flex items-center gap-1.5"
                        >
                          <Send size={12} className="opacity-60" /> Reply
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* NO EMAIL SELECTED */
                  <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
                    <div className="w-16 h-16 bg-gray-50 rounded-2xl flex items-center justify-center border border-gray-100 text-gray-300 mb-4 animate-bounce">
                      <Inbox size={28} />
                    </div>
                    <h3 className="text-sm font-bold text-gray-800">Select an email to view details</h3>
                    <p className="text-xs text-gray-400 mt-1 max-w-xs">
                      Read, reply, or sync communications directly into your contacts timelines.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: EMAIL ACCOUNTS */}
          {activeTab === 'accounts' && (
            <div className="flex-1 p-8 space-y-6 overflow-y-auto max-w-3xl mx-auto w-full">
              
              {/* Account list */}
              <div className="space-y-4">
                <h3 className="text-sm font-bold text-gray-800 uppercase tracking-wider">Connected Accounts</h3>
                
                {connectedAccounts.length === 0 ? (
                  <div className="border border-dashed border-gray-200 rounded-2xl p-6 text-center text-xs text-gray-400">
                    No active email client connected. Setup your Google/Outlook keys below.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {connectedAccounts
                      .filter(acc => acc.provider === 'google' || acc.provider === 'microsoft' || acc.provider === 'slack')
                      .map(account => (
                      <div key={account.provider} className="bg-white border border-gray-200 rounded-2xl p-4 flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 bg-gray-50 border border-gray-100 rounded-xl flex items-center justify-center text-sm font-bold text-gray-700">
                            {account.name.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <p className="font-bold text-gray-900 text-sm">{account.name}</p>
                            <p className="text-xs text-gray-400">{account.email} · Connected via OAuth</p>
                          </div>
                        </div>
                        <button
                          onClick={() => handleDisconnectProvider(account.provider as 'google' | 'microsoft' | 'slack')}
                          className="text-xs text-red-500 hover:text-red-600 hover:underline px-3 py-1 font-bold"
                        >
                          Disconnect
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Connect buttons */}
              <div className="space-y-4 pt-4 border-t border-gray-100">
                <h3 className="text-sm font-bold text-gray-800 uppercase tracking-wider">Available Providers</h3>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Google Card */}
                  <div className="bg-white border border-gray-200 rounded-2xl p-5 flex flex-col gap-4">
                    <div className="flex items-center gap-2">
                      <svg viewBox="0 0 48 48" className="w-5 h-5"><path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"/><path fill="#FF3D00" d="m6.306 14.691 6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"/><path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238A11.91 11.91 0 0 1 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"/><path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 0 1-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"/></svg>
                      <h4 className="font-bold text-gray-900 text-sm">Google Gmail</h4>
                    </div>
                    <p className="text-xs text-gray-400 leading-relaxed">
                      Connect your Google Workspace or personal Gmail. Setup requires adding your VITE_GOOGLE_CLIENT_ID to your environment.
                    </p>
                    
                    {showGoogleInput && (
                      <input
                        type="text"
                        placeholder="Google Client ID..."
                        value={googleClientId}
                        onChange={e => setGoogleClientId(e.target.value)}
                        className="w-full px-3 py-1.5 border border-gray-200 rounded-xl text-xs font-mono"
                      />
                    )}

                    <button
                      onClick={() => handleConnectProvider('google')}
                      disabled={loading || integrationService.isConnected('google')}
                      className="w-full py-2 bg-red-500 hover:bg-red-600 disabled:bg-gray-100 disabled:text-gray-400 text-white font-bold text-xs rounded-xl mt-auto transition-colors"
                    >
                      {integrationService.isConnected('google') ? 'Connected' : 'Connect Gmail'}
                    </button>
                  </div>

                  {/* Microsoft Card */}
                  <div className="bg-white border border-gray-200 rounded-2xl p-5 flex flex-col gap-4">
                    <div className="flex items-center gap-2">
                      <svg viewBox="0 0 48 48" className="w-5 h-5"><path fill="#1976D2" d="M28 8h14a2 2 0 0 1 2 2v28a2 2 0 0 1-2 2H28V8z"/><path fill="#42A5F5" d="M4 10a2 2 0 0 1 2-2h22v32H6a2 2 0 0 1-2-2V10z"/><path fill="#1565C0" d="M28 24 44 12v24L28 24z"/><path fill="#BBDEFB" d="m4 12 24 12L4 36V12z"/><path fill="#fff" d="M14 18c-3.3 0-6 2.7-6 6s2.7 6 6 6 6-2.7 6-6-2.7-6-6-6zm0 10c-2.2 0-4-1.8-4-4s1.8-4 4-4 4 1.8 4 4-1.8 4-4 4z"/></svg>
                      <h4 className="font-bold text-gray-900 text-sm">Outlook / Microsoft</h4>
                    </div>
                    <p className="text-xs text-gray-400 leading-relaxed">
                      Connect your Microsoft 365 or Outlook account. Requires setting up VITE_MSAL_CLIENT_ID.
                    </p>

                    {showOutlookInput && (
                      <input
                        type="text"
                        placeholder="Azure Client ID..."
                        value={outlookClientId}
                        onChange={e => setOutlookClientId(e.target.value)}
                        className="w-full px-3 py-1.5 border border-gray-200 rounded-xl text-xs font-mono"
                      />
                    )}

                    <button
                      onClick={() => handleConnectProvider('microsoft')}
                      disabled={loading || integrationService.isConnected('microsoft')}
                      className="w-full py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-100 disabled:text-gray-400 text-white font-bold text-xs rounded-xl mt-auto transition-colors"
                    >
                      {integrationService.isConnected('microsoft') ? 'Connected' : 'Connect Outlook'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: SYNC SETTINGS */}
          {activeTab === 'settings' && (
            <div className="flex-1 p-8 space-y-6 overflow-y-auto max-w-2xl mx-auto w-full">
              <h3 className="text-sm font-bold text-gray-800 uppercase tracking-wider mb-4">Sync Configuration</h3>
              
              <div className="bg-white border border-gray-200 rounded-3xl p-6 divide-y divide-gray-100 space-y-4">
                {/* Auto log */}
                <div className="flex items-center justify-between pb-4">
                  <div>
                    <label className="text-sm font-bold text-gray-800 block">Auto-log emails to contacts</label>
                    <span className="text-xs text-gray-400">Match incoming and outgoing emails with existing CRM contact addresses.</span>
                  </div>
                  <button
                    onClick={() => setAutoLog(prev => !prev)}
                    className={`w-10 h-5.5 rounded-full transition-all relative ${autoLog ? 'bg-orange-500' : 'bg-gray-200'}`}
                  >
                    <span className={`absolute top-0.5 w-4.5 h-4.5 bg-white rounded-full transition-all ${autoLog ? 'left-5' : 'left-0.5'}`} />
                  </button>
                </div>

                {/* Track opens */}
                <div className="flex items-center justify-between py-4">
                  <div>
                    <label className="text-sm font-bold text-gray-800 block">Track email opens and clicks</label>
                    <span className="text-xs text-gray-400">Insert invisible tracking pixels and rewrite URLs to monitor client engagement.</span>
                  </div>
                  <button
                    onClick={() => setTrackOpens(prev => !prev)}
                    className={`w-10 h-5.5 rounded-full transition-all relative ${trackOpens ? 'bg-orange-500' : 'bg-gray-200'}`}
                  >
                    <span className={`absolute top-0.5 w-4.5 h-4.5 bg-white rounded-full transition-all ${trackOpens ? 'left-5' : 'left-0.5'}`} />
                  </button>
                </div>

                {/* Sync Schedule */}
                <div className="flex items-center justify-between py-4">
                  <div>
                    <label className="text-sm font-bold text-gray-800 block">Sync schedule</label>
                    <span className="text-xs text-gray-400">How often the CRM automatically checks for new emails.</span>
                  </div>
                  <select
                    value={syncSchedule}
                    onChange={e => setSyncSchedule(e.target.value)}
                    className="border border-gray-200 rounded-xl px-3 py-1.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                  >
                    <option value="15">Every 15 minutes</option>
                    <option value="60">Hourly</option>
                    <option value="daily">Daily</option>
                    <option value="manual">Manual only</option>
                  </select>
                </div>
              </div>

              <div className="flex items-start gap-2.5 bg-green-50 border border-green-200 rounded-2xl p-4">
                <ShieldCheck size={16} className="text-green-600 flex-shrink-0 mt-0.5" />
                <p className="text-xs text-green-800 leading-relaxed">
                  <strong>Local browser sync.</strong> Connected account tokens and cached message previews are stored in this browser profile. Use a trusted device and disconnect accounts when access is no longer needed.
                </p>
              </div>

              <div className="flex justify-end">
                <button
                  onClick={() => toast.success('Sync preferences saved successfully!')}
                  className="px-6 py-2.5 bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold rounded-xl shadow-sm transition-colors"
                >
                  Save Settings
                </button>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
