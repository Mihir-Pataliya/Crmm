import { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { db, doc, updateDoc, updateProfile } from '../lib/firebase';
import { toast } from 'react-hot-toast';
import { CheckCircle2 } from 'lucide-react';
import { TEAM_CONFIG } from '../config/teamConfig';

export default function RequireProfileCompletion({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!user) return;
    
    // Check if team config already specifies their name
    const configName = user.email ? TEAM_CONFIG[user.email.toLowerCase().trim()]?.name : null;
    if (configName) return;

    // Check if displayName is missing or looks like an email prefix
    const emailPrefix = user.email?.split('@')[0]?.toLowerCase();
    const currentName = user.displayName?.toLowerCase();

    if (!user.displayName || currentName === emailPrefix || currentName === 'user' || currentName === 'admin' || currentName === 'sales') {
      setIsOpen(true);
    }
  }, [user]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstName.trim() || !lastName.trim()) return;

    setLoading(true);
    const fullName = `${firstName.trim()} ${lastName.trim()}`;
    
    try {
      if (user) {
        // Update Auth Profile
        await updateProfile(user, { displayName: fullName });
        
        // Update Firestore User Document
        await updateDoc(doc(db, 'users', user.uid), {
          name: fullName
        });
        
        toast.success('Profile updated successfully!');
        setIsOpen(false);
      }
    } catch (err) {
      console.error('Failed to update profile:', err);
      toast.error('Failed to update profile.');
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return <>{children}</>;

  return (
    <>
      {children}
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-200">
          <div className="px-6 py-5 border-b border-slate-100 bg-slate-50/50 flex flex-col items-center text-center">
            <div className="w-12 h-12 rounded-full bg-blue-100 flex items-center justify-center mb-3">
              <CheckCircle2 className="text-blue-600" size={24} />
            </div>
            <h2 className="text-xl font-bold text-slate-800">Complete Your Profile</h2>
            <p className="text-sm text-slate-500 mt-1">
              Please enter your full name to continue using the CRM. This name will be visible to your team.
            </p>
          </div>
          
          <form onSubmit={handleSave} className="p-6">
            <div className="space-y-4 mb-6">
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">
                  First Name
                </label>
                <input
                  type="text"
                  required
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-colors"
                  placeholder="e.g. John"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">
                  Last Name
                </label>
                <input
                  type="text"
                  required
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-colors"
                  placeholder="e.g. Smith"
                />
              </div>
            </div>
            
            <button 
              type="submit" 
              className="w-full h-11 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-xl shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              disabled={loading || !firstName.trim() || !lastName.trim()}
            >
              {loading ? 'Saving...' : 'Save & Continue'}
            </button>
          </form>
        </div>
      </div>
    </>
  );
}
