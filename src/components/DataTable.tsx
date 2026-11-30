import { useState } from 'react';
import { Mail, Trash2, Users } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { db, doc, deleteDoc } from '../lib/firebase';
import { toast } from '../lib/toast';
import ClickToCall from './ClickToCall';
import OutboundCallModal from './OutboundCallModal';
import ComposeModal from './mailbox/ComposeModal';
import { integrationService } from '../lib/integrations';

function ContactAvatar({ contact }: { contact: any }) {
  const [imgError, setImgError] = useState(false);

  const getDomain = () => {
    const url = contact.website || (typeof contact.company === 'string' && contact.company.includes('.') && !contact.company.includes(' ') ? contact.company : '');
    if (!url && contact.email && contact.email.includes('@')) {
      const domain = contact.email.split('@')[1];
      if (!['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'me.com'].includes(domain.toLowerCase())) {
        return domain;
      }
    }
    if (!url) return null;
    try {
      const parsed = new URL(url.startsWith('http') ? url : `https://${url}`);
      return parsed.hostname.replace('www.', '');
    } catch {
      return null;
    }
  };

  const domain = getDomain();

  if (domain && !imgError) {
    return (
      <img 
        src={`https://logo.clearbit.com/${domain}?size=80`} 
        alt={contact.name || contact.company}
        onError={() => setImgError(true)}
        className="w-10 h-10 rounded-full object-cover border border-gray-100 bg-white"
      />
    );
  }

  return (
    <div className="w-10 h-10 rounded-full bg-[var(--color-secondary-container)] flex items-center justify-center text-[var(--color-on-secondary-container)] font-bold text-sm">
      {contact.initials || (contact.name || contact.company || '?').charAt(0).toUpperCase()}
    </div>
  );
}

export default function DataTable({ data }: { data: any[] }) {
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const navigate = useNavigate();
  const [callTarget, setCallTarget] = useState<{ number: string; name: string } | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeDefaultTo, setComposeDefaultTo] = useState('');

  const connectedAccount = integrationService.getAccount('microsoft') || integrationService.getAccount('google');

  const handleEmailClick = (email: string) => {
    if (!connectedAccount) {
      toast.error('Please connect an email account in Mailbox first.');
      return;
    }
    setComposeDefaultTo(email);
    setComposeOpen(true);
  };

  const toggleRow = (index: number) => {
    const newSelected = new Set(selectedRows);
    if (newSelected.has(index)) {
      newSelected.delete(index);
    } else {
      newSelected.add(index);
    }
    setSelectedRows(newSelected);
  };

  const toggleAll = () => {
    if (selectedRows.size === data.length) {
      setSelectedRows(new Set());
    } else {
      setSelectedRows(new Set(data.map((_, i) => i)));
    }
  };

  const handleDeleteContact = async (contactId: string, name: string) => {
    if (!contactId) return;
    if (!confirm(`Are you sure you want to delete contact "${name}"?`)) return;
    
    try {
      await deleteDoc(doc(db, 'contacts', contactId));
      toast.success(`Deleted contact "${name}"`);
    } catch (err: any) {
      toast.error('Failed to delete contact: ' + err.message);
    }
  };

  if (data.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-gray-100 p-16 text-center shadow-sm flex flex-col items-center justify-center min-h-[400px]">
        <div className="w-20 h-20 bg-orange-50 rounded-full flex items-center justify-center mb-5 border-4 border-white shadow-[0_0_0_4px_rgba(255,237,213,0.5)]">
          <Users size={32} className="text-orange-500" />
        </div>
        <h3 className="text-xl font-bold text-gray-900 mb-2">No records found</h3>
        <p className="text-sm text-gray-500 max-w-sm mx-auto leading-relaxed mb-6">
          Your database is completely empty for this view. Get started by importing your first contacts or creating a new record.
        </p>
      </div>
    );
  }

  return (
    <>
    <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[800px] text-left border-collapse">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200">
              <th className="p-4 w-12">
                <input 
                  type="checkbox" 
                  checked={selectedRows.size === data.length && data.length > 0}
                  onChange={toggleAll}
                  className="rounded text-[var(--color-primary)] focus:ring-[var(--color-primary)] h-4 w-4" 
                />
              </th>
              <th className="p-4 text-xs text-gray-500 font-bold uppercase tracking-wider">Name</th>
              <th className="p-4 text-xs text-gray-500 font-bold uppercase tracking-wider">Email Address</th>
              <th className="p-4 text-xs text-gray-500 font-bold uppercase tracking-wider">Phone</th>
              <th className="p-4 text-xs text-gray-500 font-bold uppercase tracking-wider">Company</th>
              <th className="p-4 w-10"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {data.map((contact, index) => (
              <tr 
                key={index} 
                className="hover:bg-gray-50 transition-colors group cursor-pointer"
                onClick={() => navigate(`/contacts/${contact.id}`)}
              >
                <td className="p-4" onClick={e => e.stopPropagation()}>
                  <input 
                     type="checkbox" 
                     checked={selectedRows.has(index)}
                     onChange={() => toggleRow(index)}
                     className="rounded text-[var(--color-primary)] focus:ring-[var(--color-primary)] h-4 w-4" 
                  />
                </td>
                <td className="p-4">
                  <div className="flex items-center gap-3">
                    <ContactAvatar contact={contact} />
                    <div>
                      <p className="text-sm font-bold text-gray-900">{contact.name}</p>
                      <p className="text-xs text-gray-500 font-medium">
                        {contact.contactType === 'Shipper' ? 'Shipper' : contact.contactType === 'Carrier' ? 'Carrier' : contact.role || 'Contact'}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="p-4 text-sm text-gray-600">{contact.email}</td>
                <td className="p-4">
                  {contact.phone ? <ClickToCall number={contact.phone} contactName={contact.name} /> : <span className="text-gray-300 text-xs">—</span>}
                </td>
                <td className="p-4">
                  <span className="bg-gray-100 text-gray-600 text-xs px-2 py-1 rounded-md border border-gray-200">
                    {contact.company}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button onClick={(e) => {
                      e.stopPropagation();
                      if (contact.phone) setCallTarget({ number: contact.phone, name: contact.name });
                    }} className="p-2 text-gray-400 hover:text-orange-500 rounded-full hover:bg-orange-50" title="Call Phone">
                      <span className="text-sm">📞</span>
                    </button>
                    <button onClick={(e) => {
                      e.stopPropagation();
                      handleEmailClick(contact.email);
                    }} className="p-2 text-gray-400 hover:text-[var(--color-primary)] rounded-full hover:bg-gray-100" title="Email">
                      <Mail size={16} />
                    </button>
                    <button onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteContact(contact.id, contact.name);
                    }} className="p-2 text-gray-400 hover:text-red-500 rounded-full hover:bg-gray-100" title="Delete">
                      <Trash2 size={16} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
    {/* Outbound call picker modal */}
    {callTarget && (
      <OutboundCallModal
        toNumber={callTarget.number}
        toName={callTarget.name}
        onClose={() => setCallTarget(null)}
      />
    )}
    <ComposeModal 
      isOpen={composeOpen}
      onClose={() => setComposeOpen(false)}
      token={connectedAccount?.accessToken || ''}
      provider={connectedAccount?.provider === 'google' ? 'google' : 'microsoft'}
      defaultTo={composeDefaultTo}
    />
    </>
  );
}
