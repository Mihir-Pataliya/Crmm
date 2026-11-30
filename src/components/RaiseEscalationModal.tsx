import { useState } from 'react';
import { X, AlertTriangle, User, Briefcase, Loader2 } from 'lucide-react';
import { db, collection, addDoc } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { toast } from '../lib/toast';
import type { EscalationUrgency } from '../pages/Escalations';


const URGENCY_OPTIONS: { value: EscalationUrgency; label: string; color: string }[] = [
  { value: 'low',      label: '🟢 Low — Can wait',                color: 'border-gray-200 hover:border-gray-400' },
  { value: 'medium',   label: '🔵 Medium — Needs attention',      color: 'border-gray-200 hover:border-blue-400' },
  { value: 'high',     label: '🟠 High — Urgent action needed',   color: 'border-gray-200 hover:border-orange-400' },
  { value: 'critical', label: '🔴 Critical — Immediate response', color: 'border-gray-200 hover:border-red-400' },
];

interface Props {
  onClose: () => void;
  prefillContact?: { name: string; id: string };
  prefillDeal?:    { title: string; id: string };
}

export default function RaiseEscalationModal({ onClose, prefillContact, prefillDeal }: Props) {
  const { user } = useAuth();
  const [title, setTitle]             = useState('');
  const [description, setDescription] = useState('');
  const [urgency, setUrgency]         = useState<EscalationUrgency>('medium');
  const [contactName, setContactName] = useState(prefillContact?.name || '');
  const [dealTitle, setDealTitle]     = useState(prefillDeal?.title || '');
  const [loading, setLoading]         = useState(false);

  const handleSubmit = async () => {
    if (!title.trim()) {
      toast.error('Please enter a title for the escalation');
      return;
    }
    if (!description.trim()) {
      toast.error('Please describe the issue');
      return;
    }

    setLoading(true);
    try {
      const escData = {
        title: title.trim(),
        description: description.trim(),
        urgency,
        status: 'open',
        contactName: contactName.trim() || '',
        dealTitle: dealTitle.trim() || '',
        raisedBy: user!.uid,
        raisedByName: user!.displayName || user!.email || 'Unknown',
        assignedTo: '',
        assignedToName: '',
        createdAt: new Date().toISOString(),
        notes: [],
        userId: user!.uid,
      };

      await addDoc(collection(db, 'escalations'), escData);

      // Log to activities
      await addDoc(collection(db, 'activities'), {
        type: 'escalation',
        description: `Raised escalation: "${title.trim()}" (${urgency} urgency)`,
        timestamp: new Date().toISOString(),
        userId: user!.uid,
      });

      // Add notification
      await addDoc(collection(db, 'notifications'), {
        userId: user!.uid,
        title: 'Escalation Raised',
        body: `Escalation "${title.trim()}" raised with ${urgency} urgency.`,
        type: 'escalation',
        status: 'unread',
        timestamp: new Date().toISOString(),
        actionUrl: '/escalations'
      });

      // Trigger Automations


      toast.success('Escalation raised! Your manager has been notified.', { icon: '🚨' });
      onClose();
    } catch (err) {
      console.error(err);
      toast.error('Failed to raise escalation. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-200">

        {/* Header */}
        <div className="px-6 py-5 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-red-50 to-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-500 text-white flex items-center justify-center shadow-md">
              <AlertTriangle size={20} />
            </div>
            <div>
              <h2 className="text-lg font-bold text-gray-900">Raise Escalation</h2>
              <p className="text-xs text-gray-500">Flag an issue that needs management attention</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-100">
            <X size={20} />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          {/* Title */}
          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Escalation Title *</label>
            <input
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="e.g. High-value client threatening to churn"
              className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500/20"
              autoFocus
            />
          </div>

          {/* Description */}
          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Description *</label>
            <textarea
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Describe the issue in detail — what happened, what you've tried, what support you need..."
              rows={4}
              className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm resize-none focus:outline-none focus:ring-2 focus:ring-red-500/20"
            />
          </div>

          {/* Urgency */}
          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">Urgency Level *</label>
            <div className="grid grid-cols-2 gap-2">
              {URGENCY_OPTIONS.map(opt => (
                <label key={opt.value} className={`flex items-center gap-2 p-3 rounded-xl border-2 cursor-pointer transition-all ${
                  urgency === opt.value ? 'border-red-400 bg-red-50' : opt.color
                }`}>
                  <input
                    type="radio"
                    name="urgency"
                    value={opt.value}
                    checked={urgency === opt.value}
                    onChange={() => setUrgency(opt.value)}
                    className="accent-red-500"
                  />
                  <span className={`text-xs font-bold ${urgency === opt.value ? 'text-red-700' : 'text-gray-700'}`}>
                    {opt.label}
                  </span>
                </label>
              ))}
            </div>
          </div>

          {/* Optional: Contact & load reference */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">
                <User size={10} className="inline mr-1" />Related Contact
              </label>
              <input
                type="text"
                value={contactName}
                onChange={e => setContactName(e.target.value)}
                placeholder="Contact name (optional)"
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-red-500/20"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">
                <Briefcase size={10} className="inline mr-1" />Related Load
              </label>
              <input
                type="text"
                value={dealTitle}
                onChange={e => setDealTitle(e.target.value)}
                placeholder="Load or quote reference (optional)"
                className="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-red-500/20"
              />
            </div>
          </div>

          <button
            onClick={handleSubmit}
            disabled={loading || !title.trim() || !description.trim()}
            className="w-full flex items-center justify-center gap-2 bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white font-bold py-3 rounded-xl text-sm transition-all shadow-md shadow-red-500/20 active:scale-[0.98]"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : <AlertTriangle size={16} />}
            {loading ? 'Raising escalation...' : 'Raise Escalation'}
          </button>
        </div>
      </div>
    </div>
  );
}
