import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, DollarSign, Calendar, User as UserIcon, Tag, FileText } from 'lucide-react';
import { db, collection, addDoc, getDocs, query, where, doc, updateDoc } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { toast } from '../../lib/toast';

interface AddProfitModalProps {
  isOpen: boolean;
  onClose: () => void;
  editEntry?: any;
  fixedAgentId?: string;
  fixedAgentName?: string;
}

export default function AddProfitModal({ isOpen, onClose, editEntry, fixedAgentId, fixedAgentName }: AddProfitModalProps) {
  const { user } = useAuth();
  const [loading, setLoading] = useState(false);
  
  const [agents, setAgents] = useState<{uid: string, name: string}[]>([]);
  
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [agentId, setAgentId] = useState('');
  const [customerPrice, setCustomerPrice] = useState('');
  const [freightCost, setFreightCost] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (isOpen && editEntry) {
      const timer = setTimeout(() => {
        setDate(editEntry.date || new Date().toISOString().split('T')[0]);
        setAgentId(editEntry.agentId || '');
        setCustomerPrice(editEntry.customerPrice?.toString() || '');
        setFreightCost(editEntry.freightCost?.toString() || '');
        setNotes(editEntry.notes || '');
      }, 0);
      return () => clearTimeout(timer);
    } else if (isOpen) {
      const timer = setTimeout(() => {
        setDate(new Date().toISOString().split('T')[0]);
        setAgentId(fixedAgentId || '');
        setCustomerPrice('');
        setFreightCost('');
        setNotes('');
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [isOpen, editEntry, fixedAgentId]);

  useEffect(() => {
    if (isOpen && !fixedAgentId) {
      // Fetch users for dropdown
      const fetchUsers = async () => {
        try {
          const snap = await getDocs(collection(db, 'users'));
          const usersList = snap.docs.map(doc => ({
            uid: doc.id,
            name: doc.data().name || doc.data().email
          }));
          setAgents(usersList);
          
          // Default to self if no agent selected
          if (!agentId && user) {
            setAgentId(user.uid);
          }
        } catch (err) {
          console.error("Failed to fetch users", err);
        }
      };
      fetchUsers();
    }
  }, [isOpen, user, fixedAgentId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agentId) {
      toast.error('Please select an agent');
      return;
    }
    
    setLoading(true);
    try {
      const price = parseFloat(customerPrice) || 0;
      const cost = parseFloat(freightCost) || 0;
      const netProfit = price - cost;
      
      const selectedAgent = fixedAgentId 
        ? { uid: fixedAgentId, name: fixedAgentName }
        : agents.find(a => a.uid === agentId);
      
      if (editEntry) {
        await updateDoc(doc(db, 'profit_ledger', editEntry.id), {
          date,
          agentId,
          agentName: selectedAgent?.name || editEntry.agentName || 'Unknown',
          customerPrice: price,
          freightCost: cost,
          netProfit,
          notes,
          lastModifiedBy: user?.email || user?.uid,
          lastModifiedAt: new Date().toISOString()
        });
        toast.success('Profit entry updated');
      } else {
        await addDoc(collection(db, 'profit_ledger'), {
          date,
          agentId,
          agentName: selectedAgent?.name || 'Unknown',
          customerPrice: price,
          freightCost: cost,
          netProfit,
          notes,
          createdBy: user?.uid,
          createdAt: new Date().toISOString()
        });
        toast.success('Profit entry recorded successfully');
      }
      
      // Reset form
      setCustomerPrice('');
      setFreightCost('');
      setNotes('');
      onClose();
    } catch (err) {
      console.error(err);
      toast.error('Failed to save profit entry');
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[9999] p-4">
      <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
        <div className="flex justify-between items-center p-6 border-b border-gray-100 bg-gray-50/50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-green-100 text-green-600 rounded-xl flex items-center justify-center">
              <DollarSign size={20} />
            </div>
            <div>
              <h2 className="text-xl font-bold text-gray-900">{editEntry ? 'Edit Profit Entry' : 'Add Profit Entry'}</h2>
              <p className="text-sm text-gray-500">{editEntry ? 'Update existing ledger record' : 'Record a completed job to the ledger'}</p>
            </div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:bg-gray-100 p-2 rounded-full transition-colors active:scale-95">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <div className="grid grid-cols-2 gap-5">
            <div>
              <label className="block text-sm font-bold text-gray-700 mb-1.5 flex items-center gap-2">
                <Calendar size={14} className="text-gray-400" /> Date
              </label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none transition-all"
              />
            </div>
            <div>
              <label className="block text-sm font-bold text-gray-700 mb-1.5 flex items-center gap-2">
                <UserIcon size={14} className="text-gray-400" /> Sales Person
              </label>
              {fixedAgentId ? (
                <div className="w-full px-4 py-2.5 border border-gray-200 rounded-xl bg-gray-50 text-gray-700 font-medium">
                  {fixedAgentName || fixedAgentId}
                </div>
              ) : (
                <select
                  required
                  value={agentId}
                  onChange={(e) => setAgentId(e.target.value)}
                  className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none transition-all bg-white"
                >
                  <option value="">Select an agent...</option>
                  {agents.map(a => (
                    <option key={a.uid} value={a.uid}>{a.name}</option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-5">
            <div>
              <label className="block text-sm font-bold text-gray-700 mb-1.5 flex items-center gap-2">
                <DollarSign size={14} className="text-gray-400" /> Customer Price
              </label>
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 font-medium">$</span>
                <input
                  type="number"
                  required
                  step="0.01"
                  min="0"
                  value={customerPrice}
                  onChange={(e) => setCustomerPrice(e.target.value)}
                  className="w-full pl-8 pr-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none transition-all"
                  placeholder="0.00"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-bold text-gray-700 mb-1.5 flex items-center gap-2">
                <Tag size={14} className="text-gray-400" /> Freight Cost
              </label>
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 font-medium">$</span>
                <input
                  type="number"
                  required
                  step="0.01"
                  min="0"
                  value={freightCost}
                  onChange={(e) => setFreightCost(e.target.value)}
                  className="w-full pl-8 pr-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none transition-all"
                  placeholder="0.00"
                />
              </div>
            </div>
          </div>
          
          <div className="bg-green-50 rounded-xl p-4 border border-green-100 flex justify-between items-center">
            <span className="text-sm font-bold text-green-800">Calculated Net Profit</span>
            <span className="text-lg font-black text-green-600">
              ${((parseFloat(customerPrice) || 0) - (parseFloat(freightCost) || 0)).toFixed(2)}
            </span>
          </div>

          <div>
            <label className="block text-sm font-bold text-gray-700 mb-1.5 flex items-center gap-2">
              <FileText size={14} className="text-gray-400" /> Notes / Reference
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g., Load ID #12345 or Client Name"
              className="w-full px-4 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none transition-all"
            />
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-gray-100 mt-6">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 text-sm font-bold text-gray-600 hover:bg-gray-100 rounded-xl transition-colors active:scale-95"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-6 py-2.5 text-sm font-bold text-white bg-green-600 hover:bg-green-700 rounded-xl shadow-md shadow-green-600/20 transition-all active:scale-95 disabled:opacity-50"
            >
              {loading ? 'Saving...' : (editEntry ? 'Update Entry' : 'Save Profit Entry')}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
