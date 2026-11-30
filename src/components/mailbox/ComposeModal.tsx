import { useState, useEffect } from 'react';
import { X, Send, Paperclip, Type } from 'lucide-react';
import { sendMail, sendGoogleMail, sendImapEmail, integrationService, type MailMessage } from '../../lib/integrations';
import { toast } from '../../lib/toast';

interface ComposeModalProps {
  isOpen: boolean;
  onClose: () => void;
  token: string;
  replyTo?: MailMessage; // The message being replied to
  provider?: 'microsoft' | 'google' | 'imap';
  defaultTo?: string;
}

export default function ComposeModal({ isOpen, onClose, token, replyTo, provider = 'microsoft', defaultTo }: ComposeModalProps) {
  const initialTo = replyTo ? replyTo.sender?.emailAddress?.address || '' : defaultTo || '';
  const initialSubject = replyTo ? `Re: ${replyTo.subject}` : '';
  const [to, setTo] = useState(initialTo);
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const frame = requestAnimationFrame(() => {
      setTo(initialTo);
      setSubject(initialSubject);
      setBody('');
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen, initialTo, initialSubject]);

  if (!isOpen) return null;

  const handleSend = async () => {
    if (!to) {
      toast.error('Please enter a recipient');
      return;
    }
    
    setSending(true);
    try {
      const toRecipients = to.split(',').map((e: string) => e.trim()).filter((e: string) => e);
      
      if (provider === 'imap') {
        const imapAccount = integrationService.getAccount('imap');
        if (!imapAccount || !imapAccount.email || !imapAccount.password) {
          throw new Error('IMAP/SMTP credentials not found. Please reconnect your email.');
        }
        await sendImapEmail({
          email: imapAccount.email,
          password: imapAccount.password,
          smtpHost: imapAccount.smtpHost,
          to: toRecipients.join(', '),
          subject,
          body,
          isHtml: true
        });
      } else if (provider === 'google') {
        await sendGoogleMail(token, toRecipients, [], subject, body);
      } else {
        await sendMail(token, toRecipients, [], subject, body);
      }
      toast.success('Email sent successfully!');
      onClose();
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Failed to send email. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl flex flex-col overflow-hidden border border-gray-100">
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/50">
          <h2 className="text-lg font-bold text-gray-900">New Message</h2>
          <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">
            <X size={20} />
          </button>
        </div>

        <div className="p-6 flex flex-col gap-4">
          <div className="flex items-center gap-3 border-b border-gray-100 pb-2">
            <span className="text-gray-500 font-medium text-sm w-12">To</span>
            <input 
              type="text" 
              value={to}
              onChange={e => setTo(e.target.value)}
              className="flex-1 focus:outline-none text-sm text-gray-900" 
              placeholder="recipient@example.com"
            />
          </div>
          <div className="flex items-center gap-3 border-b border-gray-100 pb-2">
            <span className="text-gray-500 font-medium text-sm w-12">Subject</span>
            <input 
              type="text" 
              value={subject}
              onChange={e => setSubject(e.target.value)}
              className="flex-1 focus:outline-none text-sm text-gray-900 font-medium" 
              placeholder="Email subject"
            />
          </div>

          <div className="mt-2 flex-1 relative border border-gray-200 rounded-xl overflow-hidden focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500 transition-all">
            {/* Simple Toolbar */}
            <div className="bg-gray-50 border-b border-gray-200 px-3 py-2 flex items-center gap-2">
              <button className="p-1.5 text-gray-500 hover:bg-gray-200 rounded"><Type size={16} /></button>
            </div>
            <textarea 
              value={body}
              onChange={e => setBody(e.target.value)}
              className="w-full h-64 p-4 focus:outline-none resize-none text-sm text-gray-800"
              placeholder="Write your message here..."
            />
          </div>
        </div>

        <div className="px-6 py-4 bg-gray-50/80 border-t border-gray-100 flex items-center justify-between">
          <button className="p-2 text-gray-400 hover:text-gray-600 transition-colors">
            <Paperclip size={20} />
          </button>
          
          <button 
            onClick={handleSend}
            disabled={sending}
            className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-2.5 px-6 rounded-xl shadow-sm transition-all flex items-center gap-2 disabled:opacity-50"
          >
            {sending ? 'Sending...' : <><Send size={18} /> Send</>}
          </button>
        </div>
      </div>
    </div>
  );
}
