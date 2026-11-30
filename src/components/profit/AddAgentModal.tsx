import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, UserPlus, User as UserIcon, Loader2 } from 'lucide-react';
import { db } from '../../lib/firebase';
import { collection, doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { toast } from '../../lib/toast';

interface AddAgentModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function AddAgentModal({ isOpen, onClose }: AddAgentModalProps) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) return;

    // Build a stable, URL-safe ID from the name (lowercase, underscores)
    const agentId = cleanName.toLowerCase().replace(/\s+/g, '_');

    setSaving(true);
    try {
      // Persist the agent to the 'agents' Firestore collection so
      // they show up in the Profit Center ledger AND the Sales Rep
      // dropdown when booking a new job.
      await setDoc(doc(collection(db, 'agents'), agentId), {
        id: agentId,
        name: cleanName,
        createdAt: serverTimestamp(),
      }, { merge: true });

      toast.success(`Agent "${cleanName}" added successfully!`);

      // Navigate to the new agent's profit profile
      navigate(`/profit/${encodeURIComponent(agentId)}`, { state: { agentName: cleanName } });

      setName('');
      onClose();
    } catch (err) {
      console.error('[AddAgent] Failed to save agent:', err);
      toast.error('Failed to save agent. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        <div className="flex justify-between items-center p-6 border-b border-gray-100 bg-gray-50/50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-orange-100 text-orange-600 rounded-xl flex items-center justify-center">
              <UserPlus size={20} />
            </div>
            <div>
              <h2 className="text-xl font-bold text-gray-900">Add New Agent</h2>
              <p className="text-sm text-gray-500">Create a new agent profile in the ledger</p>
            </div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:bg-gray-100 p-2 rounded-full transition-colors active:scale-95">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <div>
            <label className="block text-sm font-bold text-gray-700 mb-1.5 flex items-center gap-2">
              <UserIcon size={14} className="text-gray-400" /> Full Name
            </label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., John Doe"
              className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-orange-500 focus:border-orange-500 outline-none transition-all"
            />
          </div>

          <div className="bg-orange-50 p-4 rounded-xl border border-orange-100 text-sm text-orange-800 font-medium">
            The agent will be saved and will appear in the <strong>Sales Rep</strong> dropdown when booking jobs.
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-gray-100 mt-6">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-5 py-2.5 text-sm font-bold text-gray-600 hover:bg-gray-100 rounded-xl transition-colors active:scale-95"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="px-6 py-2.5 text-sm font-bold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-60 rounded-xl shadow-md shadow-orange-600/20 transition-all active:scale-95 flex items-center gap-2"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : null}
              {saving ? 'Saving...' : 'Add Agent'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
