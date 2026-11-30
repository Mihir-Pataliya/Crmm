import { useState } from 'react';
import { X } from 'lucide-react';
import { db, collection, addDoc } from '../lib/firebase';
import { RECRUITMENT_STAGES } from '../types/crm';
import { useAuth } from '../contexts/AuthContext';


interface Props {
  onClose: () => void;
}

export default function CreateCandidateModal({ onClose }: Props) {
  const { user } = useAuth();
  const [formData, setFormData] = useState({
    name: '',
    role: '',
    email: '',
    source: 'LinkedIn',
    stage: RECRUITMENT_STAGES[0]
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    
    try {
      const candidateData = {
        ...formData,
        userId: user?.uid,
        ownerName: user?.displayName || user?.email || 'Recruiter',
        ownerAvatar: (user?.displayName || user?.email || 'R').charAt(0).toUpperCase(),
        createdAt: new Date().toISOString()
      };

      const docRef = await addDoc(collection(db, 'candidates'), candidateData);
      
      // Log Activity
      await addDoc(collection(db, 'activities'), {
        type: 'candidate_added',
        description: `Added new candidate: ${formData.name} for ${formData.role}`,
        timestamp: new Date().toISOString(),
        relatedId: docRef.id,
        userId: user?.uid
      });


      
      onClose();
    } catch (error) {
      console.error('Error adding candidate: ', error);
      alert('Failed to create candidate.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  return (
    <div className="fixed inset-0 bg-black/30 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50/50">
          <h2 className="text-lg font-bold text-gray-900">Add Candidate</h2>
          <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-100 transition-colors">
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-6 flex flex-col gap-4">
          <div>
            <label className="block text-sm font-bold text-gray-700 mb-1">Candidate Name</label>
            <input 
              required
              type="text" 
              name="name"
              value={formData.name}
              onChange={handleChange}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] text-sm"
              placeholder="e.g. John Smith"
            />
          </div>
          
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-bold text-gray-700 mb-1">Role</label>
              <input 
                required
                type="text" 
                name="role"
                value={formData.role}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] text-sm"
                placeholder="Software Engineer"
              />
            </div>
            <div>
              <label className="block text-sm font-bold text-gray-700 mb-1">Source</label>
              <input 
                type="text" 
                name="source"
                value={formData.source}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] text-sm"
                placeholder="LinkedIn, Referral..."
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-bold text-gray-700 mb-1">Email</label>
            <input 
              required
              type="email" 
              name="email"
              value={formData.email}
              onChange={handleChange}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] text-sm"
              placeholder="john@example.com"
            />
          </div>

          <div>
            <label className="block text-sm font-bold text-gray-700 mb-1">Pipeline Stage</label>
            <select 
              name="stage"
              value={formData.stage}
              onChange={handleChange}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] text-sm bg-white"
            >
              {RECRUITMENT_STAGES.map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>

          {/* Footer */}
          <div className="mt-6 pt-4 border-t border-gray-100 flex justify-end gap-3">
            <button 
              type="button" 
              onClick={onClose}
              className="px-4 py-2 text-sm font-bold text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors"
            >
              Cancel
            </button>
            <button 
              type="submit" 
              disabled={isSubmitting}
              className="bg-[var(--color-primary)] hover:bg-orange-700 text-white px-6 py-2 rounded-lg text-sm font-bold transition-all shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? 'Saving...' : 'Add Candidate'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
