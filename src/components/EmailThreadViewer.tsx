import { useState, useEffect } from 'react';
import { Mail, Send, Loader2, RefreshCw } from 'lucide-react';
import { integrationService } from '../lib/integrations';
import { toast } from '../lib/toast';

interface EmailThreadViewerProps {
  contactEmail: string;
  contactName: string;
}

interface ThreadEmail {
  id: string;
  subject: string;
  bodyPreview: string;
  body: string;
  receivedDateTime: string;
  isFromContact: boolean;
}

function oDataString(value: string) {
  return value.replace(/'/g, "''");
}

function htmlToText(value: string) {
  if (!value) return '';
  const doc = new DOMParser().parseFromString(value, 'text/html');
  return doc.body.textContent || '';
}

export default function EmailThreadViewer({ contactEmail, contactName }: EmailThreadViewerProps) {
  const [emails, setEmails] = useState<ThreadEmail[]>([]);
  const [loading, setLoading] = useState(true);
  const [replyBody, setReplyBody] = useState('');
  const [sending, setSending] = useState(false);
  const [isConnected, setIsConnected] = useState(() => !!integrationService.getAccount('microsoft'));

  const fetchEmails = async () => {
    const account = integrationService.getAccount('microsoft');
    if (!account) {
      setIsConnected(false);
      setLoading(false);
      return;
    }

    setIsConnected(true);
    
    if (!contactEmail) {
      setLoading(false);
      return;
    }

    setLoading(true);

    try {
      const safeContactEmail = oDataString(contactEmail);
      const params = new URLSearchParams({
        '$filter': `from/emailAddress/address eq '${safeContactEmail}' or toRecipients/any(r:r/emailAddress/address eq '${safeContactEmail}')`,
        '$top': '10',
        '$orderby': 'receivedDateTime desc',
        '$select': 'subject,from,toRecipients,receivedDateTime,bodyPreview,body'
      });
      const res = await fetch(`https://graph.microsoft.com/v1.0/me/messages?${params.toString()}`, {
        headers: { Authorization: `Bearer ${account.accessToken}` }
      });

      if (!res.ok) {
        if (res.status === 401) {
          toast.error('Outlook session expired. Please reconnect in Marketplace.');
        }
        throw new Error('Failed to fetch emails');
      }

      const data = await res.json();
      const mapped = (data.value || []).map((msg: any) => {
        const fromEmail = msg.from?.emailAddress?.address || '';
        return {
          id: msg.id,
          subject: msg.subject || '(No Subject)',
          bodyPreview: msg.bodyPreview || '',
          body: msg.body?.content || '',
          receivedDateTime: msg.receivedDateTime,
          isFromContact: fromEmail.toLowerCase() === contactEmail.toLowerCase(),
        };
      });

      setEmails(mapped);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchEmails();
    }, 0);
    return () => clearTimeout(timer);
  }, [contactEmail]);

  const handleSendReply = async () => {
    if (!replyBody.trim()) return;
    const account = integrationService.getAccount('microsoft');
    if (!account) return;

    setSending(true);
    try {
      const payload = {
        message: {
          subject: `Re: Conversation with ${contactName}`,
          body: {
            contentType: 'Text',
            content: replyBody,
          },
          toRecipients: [
            {
              emailAddress: {
                address: contactEmail,
              },
            },
          ],
        },
        saveToSentItems: 'true',
      };

      const res = await fetch('https://graph.microsoft.com/v1.0/me/sendMail', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${account.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) throw new Error('Failed to send email');

      toast.success('Email sent successfully via Outlook!');
      setReplyBody('');
      setTimeout(fetchEmails, 2000); // refresh thread
    } catch (e) {
      toast.error('Failed to send email.');
    } finally {
      setSending(false);
    }
  };

  if (!isConnected) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-6 flex flex-col items-center justify-center text-center">
        <Mail size={32} className="text-gray-300 mb-3" />
        <h3 className="font-bold text-gray-900">Email Integration Not Connected</h3>
        <p className="text-sm text-gray-500 mt-1 max-w-sm">
          Connect your Outlook account in the Marketplace to see email history and reply directly from this profile.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm flex flex-col h-[600px]">
      <div className="px-5 py-4 border-b border-gray-200 flex justify-between items-center bg-gray-50/50">
        <h3 className="font-bold text-gray-900 text-lg flex items-center gap-2">
          <Mail size={18} className="text-[var(--color-primary)]" />
          Email Thread with {contactName}
        </h3>
        <button onClick={fetchEmails} disabled={loading || !contactEmail} className="p-2 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-white transition-colors disabled:opacity-50">
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-6 bg-gray-50/30">
        {!contactEmail ? (
          <div className="flex flex-col items-center justify-center h-full text-center">
            <Mail size={32} className="text-gray-300 mb-3" />
            <p className="text-sm font-bold text-gray-600">No email address</p>
            <p className="text-xs text-gray-400 mt-1">This contact does not have an email address on file.</p>
          </div>
        ) : loading && emails.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-gray-400">
            <Loader2 size={24} className="animate-spin mb-2" />
            <span className="text-sm">Loading emails from Outlook...</span>
          </div>
        ) : emails.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center">
            <Mail size={32} className="text-gray-300 mb-3" />
            <p className="text-sm font-bold text-gray-600">No emails found</p>
            <p className="text-xs text-gray-400 mt-1">There is no email history with {contactEmail}</p>
          </div>
        ) : (
          emails.map(email => (
            <div key={email.id} className={`flex flex-col max-w-[85%] ${email.isFromContact ? 'items-start self-start' : 'items-end self-end ml-auto'}`}>
              <div className="flex items-center gap-2 mb-1 px-1">
                <span className="text-xs font-bold text-gray-700">{email.isFromContact ? contactName : 'You'}</span>
                <span className="text-[10px] text-gray-400">{new Date(email.receivedDateTime).toLocaleString()}</span>
              </div>
              <div className={`p-4 rounded-2xl shadow-sm ${email.isFromContact ? 'bg-white border border-gray-200 rounded-tl-none' : 'bg-blue-50 border border-blue-100 rounded-tr-none'}`}>
                <h4 className="text-xs font-bold text-gray-900 mb-2 border-b border-gray-100/50 pb-1">{email.subject}</h4>
                <div className="text-sm text-gray-700 leading-relaxed max-h-60 overflow-y-auto whitespace-pre-wrap">
                  {htmlToText(email.body)}
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Reply Composer */}
      <div className="p-4 bg-white border-t border-gray-200 flex-shrink-0">
        <div className="border border-gray-200 rounded-xl focus-within:ring-2 focus-within:ring-blue-500/20 focus-within:border-blue-500 overflow-hidden transition-all shadow-sm">
          <textarea
            value={replyBody}
            onChange={(e) => setReplyBody(e.target.value)}
            placeholder="Reply via Outlook..."
            className="w-full p-4 min-h-[100px] border-none focus:ring-0 text-sm resize-none bg-transparent"
          />
          <div className="bg-gray-50 px-4 py-2 flex justify-end border-t border-gray-100">
            <button
              onClick={handleSendReply}
              disabled={sending || !replyBody.trim()}
              className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-1.5 rounded-lg text-sm font-bold disabled:opacity-50 flex items-center gap-2 transition-colors shadow-sm"
            >
              {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
              Send Email
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
