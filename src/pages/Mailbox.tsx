import { useState, useEffect, useCallback } from 'react';
import { 
  integrationService, getValidMicrosoftToken,
  getMailFolders, getMessagesInFolder, getMessage, markMessageAsRead, deleteMessage, moveMessage,
  getGoogleMailFolders, getGoogleMessagesInFolder, getGoogleMessage, markGoogleMessageAsRead, deleteGoogleMessage, moveGoogleMessage,
  getImapFolders, getImapMessages,
  type ConnectedAccount, type MailFolder, type MailMessage
} from '../lib/integrations';
import { Mail, ChevronRight, CheckCircle2, Settings } from 'lucide-react';
import { toast } from '../lib/toast';
import { db, collection, getDocs, query, where } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';

import MailboxSidebar from '../components/mailbox/MailboxSidebar';
import EmailList from '../components/mailbox/EmailList';
import ReadingPane from '../components/mailbox/ReadingPane';
import ComposeModal from '../components/mailbox/ComposeModal';
import ConnectEmailModal from '../components/ConnectEmailModal';

export default function Mailbox() {
  const { user } = useAuth();
  const [account, setAccount] = useState<ConnectedAccount | null>(null);
  const [folders, setFolders] = useState<MailFolder[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<string>('');
  
  const [messages, setMessages] = useState<MailMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [skip, setSkip] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  
  const [contactsMap, setContactsMap] = useState<Record<string, string>>({});
  
  const [activeMessage, setActiveMessage] = useState<MailMessage | null>(null);
  const [fullMessage, setFullMessage] = useState<MailMessage | null>(null);
  const [loadingMessage, setLoadingMessage] = useState(false);

  const [composeOpen, setComposeOpen] = useState(false);
  const [replyToMessage, setReplyToMessage] = useState<MailMessage | null>(null);
  const [connectModalOpen, setConnectModalOpen] = useState(false);

  const loadFolders = useCallback(async (token: string, provider: 'microsoft' | 'google' | 'imap' = 'microsoft', imapAccount?: ConnectedAccount) => {
    try {
      let foldersData: MailFolder[] = [];
      if (provider === 'google') {
        foldersData = await getGoogleMailFolders(token);
      } else if (provider === 'microsoft') {
        foldersData = await getMailFolders(token);
      } else if (provider === 'imap' && imapAccount) {
        foldersData = await getImapFolders({
          email: imapAccount.email,
          password: imapAccount.password || '',
          imapHost: imapAccount.imapHost
        });
      }
      setFolders(foldersData);
      
      // Auto select Inbox
      const inbox = foldersData.find((f: MailFolder) => f.displayName.toLowerCase() === 'inbox');
      if (inbox) setActiveFolderId(inbox.id);
      else if (foldersData.length > 0) setActiveFolderId(foldersData[0].id);
      
    } catch (err) {
      console.error(err);
      const error = err as Error;
      if (error.message === 'Unauthorized') {
        toast.error(`Session expired. Please reconnect your ${provider} account.`);
      } else {
        toast.error('Failed to load folders: ' + (error.message || 'Unknown error'));
      }
    }
  }, []);

  const initMailbox = useCallback(async () => {
    const imapAccount = integrationService.getAccount('imap');
    const msAccount = integrationService.getAccount('microsoft');
    const gAccount = integrationService.getAccount('google');
    const activeAccount = imapAccount || msAccount || gAccount;

    if (!activeAccount) {
      setAccount(null);
      setFolders([]);
      setActiveFolderId('');
      return;
    }

    if (activeAccount.provider === 'imap') {
      setAccount(activeAccount);
      loadFolders('', 'imap', activeAccount);
      return;
    }

    if (activeAccount.provider === 'microsoft') {
      setAccount(activeAccount); // Set immediately to prevent UI flicker
      const validToken = await getValidMicrosoftToken(activeAccount.email);

      if (validToken && validToken !== activeAccount.accessToken) {
        activeAccount.accessToken = validToken;
        integrationService.save(activeAccount);
      }

      if (validToken) {
        loadFolders(validToken, 'microsoft');
      } else {
        loadFolders(activeAccount.accessToken, 'microsoft');
      }
      return;
    }

    setAccount(activeAccount);
    loadFolders(activeAccount.accessToken, 'google');
  }, [loadFolders]);

  const loadMessages = useCallback(async (folderId: string, currentSkip: number = 0) => {
    if (currentSkip === 0) {
      setMessages([]);
      setActiveMessage(null);
      setFullMessage(null);
      setSkip(0);
      setHasMore(true);
    }
    setLoadingMessages(true);
    try {
      if (!account) return;
      let msgs: MailMessage[] = [];
      if (account.provider === 'imap') {
        msgs = await getImapMessages({
          email: account.email,
          password: account.password || '',
          imapHost: account.imapHost,
          folderId,
          limit: 20,
          skip: currentSkip
        });
      } else if (account.provider === 'google') {
        msgs = await getGoogleMessagesInFolder(account.accessToken, folderId, undefined, 20, currentSkip);
      } else {
        msgs = await getMessagesInFolder(account.accessToken, folderId, undefined, 20, currentSkip);
      }

      if (currentSkip === 0) {
        setMessages(msgs);
      } else {
        setMessages(prev => [...prev, ...msgs]);
      }
      setHasMore(msgs.length === 20);
    } catch (err) {
      console.error(err);
      toast.error('Failed to load messages');
    } finally {
      setLoadingMessages(false);
    }
  }, [account]);

  // Load account and folders on mount
  useEffect(() => {
    if (user !== undefined) {
      initMailbox();
    }
  }, [initMailbox, user]);

  useEffect(() => {
    const handleUpdate = () => {
      initMailbox();
    };
    window.addEventListener('crm-integrations-updated', handleUpdate);
    return () => window.removeEventListener('crm-integrations-updated', handleUpdate);
  }, [initMailbox]);

  // Fetch contacts for email matching
  useEffect(() => {
    const fetchContacts = async () => {
      if (!user) return;
      try {
        const q = query(collection(db, 'contacts'), where('userId', '==', user.uid));
        const snap = await getDocs(q);
        const map: Record<string, string> = {};
        snap.forEach(doc => {
          const data = doc.data();
          if (data.email) {
            map[data.email.toLowerCase()] = data.name;
          }
        });
        setContactsMap(map);
      } catch (err) {
        console.error('Failed to fetch contacts for mailbox', err);
      }
    };
    fetchContacts();
  }, [user]);

  // When folder changes, load messages from start
  useEffect(() => {
    if (account && activeFolderId) {
      const timer = setTimeout(() => {
        loadMessages(activeFolderId, 0);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [activeFolderId, account, loadMessages]);

  const handleLoadMore = () => {
    if (!loadingMessages && hasMore && account && activeFolderId) {
      const nextSkip = skip + 20;
      setSkip(nextSkip);
      loadMessages(activeFolderId, nextSkip);
    }
  };

  const handleSelectMessage = async (msg: MailMessage) => {
    setActiveMessage(msg);
    setLoadingMessage(true);
    setFullMessage(null);
    
    try {
      if (!account) return;
      // Mark as read in local state instantly for UI responsiveness
      if (!msg.isRead) {
        setMessages(prev => prev.map(m => m.id === msg.id ? { ...m, isRead: true } : m));
        
        // Update folder unread count locally
        setFolders(prev => prev.map(f => {
          if (f.id === activeFolderId) return { ...f, unreadItemCount: Math.max(0, f.unreadItemCount - 1) };
          return f;
        }));
        
        // Mark read on server
        if (account.provider === 'google') {
          markGoogleMessageAsRead(account.accessToken, msg.id, true).catch(console.error);
        } else {
          markMessageAsRead(account.accessToken, msg.id, true).catch(console.error);
        }
      }

      // Fetch full HTML body
      const full = account.provider === 'google'
        ? await getGoogleMessage(account.accessToken, msg.id)
        : await getMessage(account.accessToken, msg.id);
      setFullMessage(full);
    } catch (err) {
      console.error(err);
      toast.error('Failed to load full message');
    } finally {
      setLoadingMessage(false);
    }
  };

  const handleReply = (msg: MailMessage) => {
    setReplyToMessage(msg);
    setComposeOpen(true);
  };

  const handleDelete = async (msgId: string) => {
    if (!account) return;
    try {
      // Optimistic UI update
      setMessages(prev => prev.filter(m => m.id !== msgId));
      setActiveMessage(null);
      setFullMessage(null);
      
      if (account.provider === 'google') {
        await deleteGoogleMessage(account.accessToken, msgId);
      } else {
        await deleteMessage(account.accessToken, msgId);
      }
      toast.success('Message deleted');
    } catch (err) {
      console.error(err);
      toast.error('Failed to delete message');
    }
  };

  const handleArchive = async (msgId: string) => {
    if (!account) return;
    const archiveFolder = folders.find(f => f.displayName.toLowerCase() === 'archive' || f.displayName.toLowerCase() === 'deleted items' || f.displayName.toLowerCase() === 'trash');
    if (!archiveFolder) {
      toast.error('Archive/Trash folder not found');
      return;
    }
    
    try {
      setMessages(prev => prev.filter(m => m.id !== msgId));
      setActiveMessage(null);
      setFullMessage(null);
      
      if (account.provider === 'google') {
        await moveGoogleMessage(account.accessToken, msgId, archiveFolder.id, activeFolderId);
      } else {
        await moveMessage(account.accessToken, msgId, archiveFolder.id);
      }
      toast.success('Message archived');
    } catch (err) {
      console.error(err);
      toast.error('Failed to archive message');
    }
  };

  if (!account) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[calc(100vh-100px)] p-6 text-center max-w-lg mx-auto">
        <div className="w-20 h-20 bg-orange-50 text-orange-600 rounded-3xl flex items-center justify-center mb-6 shadow-sm border border-orange-100">
          <Mail size={38} />
        </div>
        <h2 className="text-2xl font-black text-slate-900 mb-2">Connect Your Inbox</h2>
        <p className="text-slate-500 mb-8 leading-relaxed text-xs sm:text-sm max-w-md">
          Bring your Microsoft Outlook or Google Gmail emails directly into your CRM. Send, reply, and track conversations across leads and freight jobs in real-time.
        </p>

        <div className="w-full space-y-3 mb-6">
          <button
            onClick={() => setConnectModalOpen(true)}
            className="w-full py-3 px-5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded-2xl transition-all shadow-sm flex items-center justify-center gap-2.5 active:scale-[0.99] cursor-pointer"
          >
            <span>Connect Microsoft Outlook / 365</span>
            <ChevronRight size={16} />
          </button>

          <button
            onClick={() => setConnectModalOpen(true)}
            className="w-full py-3 px-5 bg-slate-900 hover:bg-black text-white font-bold text-sm rounded-2xl transition-all shadow-sm flex items-center justify-center gap-2.5 active:scale-[0.99] cursor-pointer"
          >
            <span>Connect Google Workspace / Gmail</span>
            <ChevronRight size={16} />
          </button>
        </div>

        <a href="/integrations" className="text-xs text-slate-400 hover:text-slate-600 font-semibold hover:underline">
          Advanced OAuth settings in Marketplace &rarr;
        </a>

        <ConnectEmailModal
          isOpen={connectModalOpen}
          onClose={() => setConnectModalOpen(false)}
          onSuccess={() => {
            setConnectModalOpen(false);
            initMailbox();
          }}
        />
      </div>
    );
  }

  // Calculate total unread mapping for the sidebar
  const unreadCounts = folders.reduce((acc, folder) => {
    acc[folder.id] = folder.unreadItemCount;
    return acc;
  }, {} as Record<string, number>);

  return (
    <div className="h-[calc(100vh-58px)] flex flex-col bg-slate-50/50">
      <div className="flex-1 flex flex-col animate-card-fade" style={{ padding: '28px 28px 40px', maxWidth: 1600, margin: '0 auto', width: '100%', overflow: 'hidden' }}>
        
        {/* Header */}
        <div className="mb-6 flex-shrink-0 flex items-center justify-between">
          <div>
            <h1 className="text-[26px] font-black text-slate-900 tracking-tight leading-none mb-1.5">
              Inbox
            </h1>
            <p className="text-[13px] text-slate-500 font-semibold flex items-center gap-1.5">
              <CheckCircle2 size={14} className="text-emerald-500 shadow-sm" /> Connected to <strong className="font-bold text-slate-600">{account.email}</strong>
            </p>
          </div>

          <button
            onClick={() => setConnectModalOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-xl transition-all shadow-xs"
          >
            <Settings size={13} className="text-slate-500" />
            <span>Manage Accounts</span>
          </button>
        </div>

        <div className="flex flex-1 overflow-hidden bg-white rounded-3xl border border-slate-200/80 shadow-md">
          <MailboxSidebar 
            folders={folders}
            activeFolderId={activeFolderId}
            onSelectFolder={setActiveFolderId}
            onCompose={() => { setReplyToMessage(null); setComposeOpen(true); }}
            unreadCounts={unreadCounts}
          />
          
          <EmailList 
            messages={messages}
            loading={loadingMessages}
            activeMessageId={activeMessage?.id || null}
            onSelectMessage={handleSelectMessage}
            contactsMap={contactsMap}
            hasMore={hasMore}
            onLoadMore={handleLoadMore}
          />
          
          <ReadingPane 
            message={activeMessage}
            fullMessage={fullMessage}
            loading={loadingMessage}
            onReply={handleReply}
            onForward={handleReply} // Just reusing reply modal for now
            onDelete={handleDelete}
            onArchive={handleArchive}
          />
        </div>
      </div>

      <ComposeModal 
        isOpen={composeOpen}
        onClose={() => setComposeOpen(false)}
        token={account.accessToken}
        replyTo={replyToMessage || undefined}
        provider={account.provider === 'imap' ? 'imap' : account.provider === 'google' ? 'google' : 'microsoft'}
      />

      <ConnectEmailModal
        isOpen={connectModalOpen}
        onClose={() => setConnectModalOpen(false)}
        onSuccess={() => {
          setConnectModalOpen(false);
          initMailbox();
        }}
      />
    </div>
  );
}
