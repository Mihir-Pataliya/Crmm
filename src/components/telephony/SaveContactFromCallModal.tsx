import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, UserPlus, Building2, Phone, Mail, FileText, CheckCircle2, UserCheck } from 'lucide-react';
import { db, collection, addDoc, doc, updateDoc, getDocs, setDoc, query, limit, where } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useRole } from '../../contexts/RoleContext';
import { toast } from '../../lib/toast';

interface SaveContactModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialPhone: string;
  initialName?: string;
  initialCompany?: string;
  initialNotes?: string;
  callLogId?: string;
  onSaved?: (contact: { name: string; company: string; phone: string }) => void;
}

export default function SaveContactFromCallModal({
  isOpen,
  onClose,
  initialPhone,
  initialName = '',
  initialCompany = '',
  initialNotes = '',
  callLogId,
  onSaved
}: SaveContactModalProps) {
  const { user } = useAuth();
  const { isAdmin } = useRole();
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [contactType, setContactType] = useState('Shipper');
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const cleanInitName = (initialName && !initialName.toLowerCase().includes('unknown') && !initialName.toLowerCase().includes('twilio') && !initialName.toLowerCase().includes('phone call')) ? initialName : '';
      const cleanInitComp = (initialCompany && !initialCompany.toLowerCase().includes('direct')) ? initialCompany : '';
      setName(cleanInitName);
      setCompany(cleanInitComp);
      setPhone(initialPhone || '');
      setNotes(initialNotes || '');
      setEmail('');
      setContactType('Shipper');
    }
  }, [isOpen, initialPhone, initialName, initialCompany, initialNotes]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error('Please enter a contact name.');
      return;
    }
    if (!phone.trim()) {
      toast.error('Please enter a phone number.');
      return;
    }

    setIsSubmitting(true);
    try {
      const initials = name
        .trim()
        .split(/\s+/)
        .map(n => n[0])
        .join('')
        .toUpperCase()
        .slice(0, 2);

      const contactData = {
        name: name.trim(),
        company: company.trim() || '',
        phone: phone.trim(),
        email: email.trim() || '',
        contactType,
        type: contactType.toLowerCase(),
        role: contactType,
        notes: notes.trim() || '',
        initials,
        userId: user?.uid || 'company',
        createdBy: user?.email || '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      // ── Instant 0ms Optimistic UI ──
      toast.success(`"${name.trim()}" saved to Contacts tab!`);
      if (onSaved) {
        onSaved({ name: name.trim(), company: company.trim(), phone: phone.trim() });
      }
      onClose();

      // ── Background Firestore Sync ──
      // 1. Primary write to Firestore contacts
      addDoc(collection(db, 'contacts'), contactData).then((docRef) => {
        console.log('[SaveContactModal] Successfully wrote contact to Firestore:', docRef.id);
      }).catch(err => {
        console.error('[SaveContactModal] Background write error to contacts:', err);
      });

      // 2. Register company in companies collection if provided
      if (company.trim()) {
        getDocs(query(collection(db, 'companies'), limit(50))).then(compSnap => {
          const exists = compSnap.docs.some(d => ((d.data() as any).name || '').toLowerCase() === company.trim().toLowerCase());
          if (!exists) {
            addDoc(collection(db, 'companies'), {
              name: company.trim(),
              phone: phone.trim(),
              createdAt: new Date().toISOString(),
              userId: user?.uid || 'company'
            }).catch(() => {});
          }
        }).catch(() => {});
      }

      // 3. Update current call log in Firestore if provided
      if (callLogId) {
        updateDoc(doc(db, 'call_logs', callLogId), {
          contactName: name.trim(),
          company: company.trim() || '',
          enrichedAt: new Date().toISOString()
        }).catch(err => {
          console.warn('[SaveContactModal] Update call log error:', err);
        });
      }

      // 4. Update recent matching call logs in background (limited to recent 50)
      const cleanPhone = phone.replace(/[^\d]/g, '');
      if (cleanPhone.length >= 7) {
        const qLogs = (!isAdmin && user?.uid)
          ? query(collection(db, 'call_logs'), where('userId', '==', user.uid), limit(50))
          : query(collection(db, 'call_logs'), limit(50));

        getDocs(qLogs).then(snap => {
          snap.forEach(d => {
            const dPhone = ((d.data() as any).phoneNumber || '').replace(/[^\d]/g, '');
            if (dPhone && (dPhone === cleanPhone || dPhone.endsWith(cleanPhone) || cleanPhone.endsWith(dPhone))) {
              updateDoc(doc(db, 'call_logs', d.id), {
                contactName: name.trim(),
                company: company.trim() || ''
              }).catch(() => {});
            }
          });
        }).catch(() => {});
      }

      // 5. Log CRM activity in background
      addDoc(collection(db, 'activities'), {
        type: 'contact_created',
        description: `Saved new contact from call history: ${name.trim()} (${company.trim() || 'No Company'}) - ${phone.trim()}`,
        timestamp: new Date().toISOString(),
        userId: user?.uid || 'company'
      }).catch(() => {});
    } catch (err: any) {
      console.error('[SaveContactModal] Error saving contact:', err);
      toast.error('Failed to save contact: ' + err.message);
      setIsSubmitting(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div 
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm transition-opacity duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div 
        className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden relative z-10 animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="bg-slate-900 text-white p-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-orange-500/20 text-orange-400 flex items-center justify-center border border-orange-500/30">
              <UserPlus size={20} />
            </div>
            <div>
              <h3 className="text-base font-black tracking-tight">Save to Contacts Tab</h3>
              <p className="text-xs text-slate-400">Save caller info directly to your CRM directory</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-300 hover:text-white transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Modal Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1.5">
              Contact Name <span className="text-orange-500">*</span>
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Sarah Jenkins"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                <Building2 size={12} className="text-slate-400" /> Company / Account
              </label>
              <input
                type="text"
                placeholder="e.g. Apex Logistics"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1.5">
                Contact Type
              </label>
              <select
                value={contactType}
                onChange={(e) => setContactType(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500"
              >
                <option value="Shipper">Shipper (Customer)</option>
                <option value="Carrier">Carrier (Transporter)</option>
                <option value="Broker">Broker / 3PL</option>
                <option value="Lead">Cold Calling Lead</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                <Phone size={12} className="text-slate-400" /> Phone Number <span className="text-orange-500">*</span>
              </label>
              <input
                type="text"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                <Mail size={12} className="text-slate-400" /> Email (Optional)
              </label>
              <input
                type="email"
                placeholder="contact@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1.5 flex items-center gap-1">
              <FileText size={12} className="text-slate-400" /> Notes / Interaction History
            </label>
            <textarea
              rows={2}
              placeholder="e.g. Regular freight from Melbourne to Sydney, requires tail lift"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 resize-none font-medium"
            />
          </div>

          {/* Actions */}
          <div className="pt-3 flex items-center justify-end gap-2.5 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-all"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2.5 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-md shadow-orange-500/20 active:scale-95 transition-all flex items-center gap-1.5"
            >
              {isSubmitting ? (
                <>Saving Contact...</>
              ) : (
                <>
                  <UserCheck size={14} />
                  Save to Contacts Tab
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
