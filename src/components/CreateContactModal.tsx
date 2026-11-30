import { useState, useEffect, useContext, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { X, Pencil, UserPlus, Building2, Phone, Mail, FileText, UserCheck, ArrowRight, Building, CheckCircle2, AlertTriangle, Users } from 'lucide-react';
import toast from 'react-hot-toast';
import { collection, addDoc, doc, updateDoc, deleteDoc, onSnapshot, setDoc, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { normalizedPhoneForLookup } from '../utils/normalizePhone';
import { useAuth } from '../contexts/AuthContext';
import { ErrorContext } from '../contexts/ErrorContextTypes';
import { Logger } from '../lib/logger';
import { logActivity } from '../lib/activityTracker';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { contactSchema } from '../lib/schemas';
import type { CompanyNumber } from '../lib/schemas';
import { getBackendUrl } from '../lib/backendUrl';
import { apiFetch } from '../lib/api';


interface CreateContactModalProps {
  onClose: () => void;
  contactToEdit?: any;
  onSaved?: (contact: any) => void;
}

export default function CreateContactModal({ onClose, contactToEdit, onSaved }: CreateContactModalProps) {
  useEscapeKey(onClose);
  const navigate = useNavigate();
  const { user } = useAuth();
  const { addError } = useContext(ErrorContext);

  const [existingCompanies, setExistingCompanies] = useState<any[]>([]);
  const [recordType, setRecordType] = useState<'individual' | 'organization'>('individual');
  const [isConverting, setIsConverting] = useState(false);
  const [showConfirmConvert, setShowConfirmConvert] = useState(false);

  const [formData, setFormData] = useState({
    name: contactToEdit?.name || '',
    email: contactToEdit?.email || '',
    phone: contactToEdit?.phone || '',
    company: contactToEdit?.company || '',
    companyId: contactToEdit?.companyId || '',
    role: contactToEdit?.role || '',
    contactType: contactToEdit?.contactType || (contactToEdit?.type ? contactToEdit.type.charAt(0).toUpperCase() + contactToEdit.type.slice(1) : 'Shipper'),
    leadStage: contactToEdit?.leadStage || contactToEdit?.status || 'not_called',
    rating: contactToEdit?.rating || contactToEdit?.reviewRating || '',
    notes: contactToEdit?.notes || ''
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Duplicate guard: matched existing contact (same normalized phone or email)
  const [dupConflict, setDupConflict] = useState<any | null>(null);
  const bypassDupRef = useRef(false);

  // Subscribe to existing companies for instant autocomplete/selection
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'companies'), (snap: any) => {
      setExistingCompanies(snap.docs.map((d: any) => ({ id: d.id, ...d.data() })));
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (contactToEdit) {
      setFormData({
        name: contactToEdit.name || '',
        email: contactToEdit.email || '',
        phone: contactToEdit.phone || '',
        company: contactToEdit.company || '',
        companyId: contactToEdit.companyId || '',
        role: contactToEdit.role || '',
        contactType: contactToEdit.contactType || (contactToEdit.type ? contactToEdit.type.charAt(0).toUpperCase() + contactToEdit.type.slice(1) : 'Shipper'),
        leadStage: contactToEdit.leadStage || contactToEdit.status || 'not_called',
        rating: contactToEdit.rating || contactToEdit.reviewRating || '',
        notes: contactToEdit.notes || ''
      });
    }
  }, [contactToEdit]);

  // Handle conversion to Organization and move to Companies tab
  const handleConvertToOrganization = async () => {
    const companyName = (formData.company?.trim() || formData.name?.trim());
    if (!companyName) {
      toast.error('Please enter a Company Name or Full Name to convert to an organization.');
      return;
    }

    setIsConverting(true);
    try {
      const mainPhone = formData.phone?.trim() || '';
      const phoneNumbers: CompanyNumber[] = mainPhone ? [{
        id: crypto.randomUUID(),
        label: 'Main Office',
        number: mainPhone,
        isPrimary: true,
        notes: formData.role ? `Contact: ${formData.name} (${formData.role})` : `Primary Contact: ${formData.name}`
      }] : [];

      // Extract domain if email has one
      let domain = '';
      if (formData.email && formData.email.includes('@')) {
        const d = formData.email.split('@')[1];
        if (!['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com'].includes(d?.toLowerCase())) {
          domain = d.toLowerCase();
        }
      }

      const newCompanyData = {
        name: companyName,
        phone: mainPhone,
        phoneNumbers,
        email: formData.email?.trim() || '',
        domain,
        website: domain ? `https://${domain}` : '',
        companyOwner: user?.displayName || user?.email || 'Admin',
        companyOwnerId: user?.uid || '',
        industry: formData.contactType === 'Carrier' ? 'Freight & Logistics' : 'Wholesale & Distribution',
        lifecycleStage: 'Lead',
        leadStatus: 'New',
        notes: formData.notes?.trim() || (formData.role ? `Role: ${formData.role}` : ''),
        description: `Converted from individual contact "${formData.name.trim()}"`,
        country: 'Australia',
        contactIds: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      // 1. Create company record in 'companies'
      const companyDocRef = await addDoc(collection(db, 'companies'), newCompanyData);

      // 2. If this was an existing contact in CRM, remove from contacts collection so it moves cleanly
      if (contactToEdit?.id) {
        try {
          await deleteDoc(doc(db, 'contacts', contactToEdit.id));
        } catch (delErr) {
          console.warn('[CreateContactModal] Could not delete original contact doc:', delErr);
        }
      }

      logActivity('company_created', `Converted contact "${formData.name}" to Company "${companyName}"`);
      Logger.info('Converted contact to company', { companyId: companyDocRef.id, name: companyName });

      toast.success(`"${companyName}" has been moved to Companies!`);
      onClose();

      // Navigate straight to the newly created company profile
      navigate(`/companies/${companyDocRef.id}`);
    } catch (err: any) {
      console.error('[CreateContactModal] Conversion error:', err);
      toast.error('Failed to convert to organization: ' + (err?.message || 'Unknown error'));
    } finally {
      setIsConverting(false);
      setShowConfirmConvert(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      const parsed = contactSchema.safeParse(formData);
      if (!parsed.success) {
        toast.error(parsed.error.issues[0].message);
        setIsSubmitting(false);
        return;
      }

      // Generate initials from name
      const initials = parsed.data.name
        .trim()
        .split(/\s+/)
        .map(n => n[0])
        .join('')
        .toUpperCase()
        .slice(0, 2);

      // ── Duplicate guard: same normalized phone or same email ──
      // Best-effort and fast: one contacts fetch, then compare in memory.
      if (!bypassDupRef.current) {
        try {
          const newKey = normalizedPhoneForLookup(formData.phone.trim());
          const newEmail = formData.email.trim().toLowerCase();
          if (newKey || newEmail) {
            const snap = await getDocs(collection(db, 'contacts'));
            const dup = snap.docs
              .map(d => ({ id: d.id, ...(d.data() as any) }))
              .find(c =>
                c.id !== contactToEdit?.id && (
                  (newKey && normalizedPhoneForLookup(c.phone) === newKey) ||
                  (newEmail && String(c.email || '').trim().toLowerCase() === newEmail)
                )
              );
            if (dup) {
              setDupConflict(dup);
              setIsSubmitting(false);
              return;
            }
          }
        } catch (guardErr) {
          console.warn('[CreateContactModal] duplicate check skipped:', guardErr);
        }
      }
      bypassDupRef.current = false;

      if (contactToEdit?.id) {
        // ── UPDATE EXISTING CONTACT ──
        const updatedContact = {
          ...parsed.data,
          name: formData.name.trim(),
          email: formData.email.trim(),
          phone: formData.phone.trim(),
          company: formData.company.trim(),
          companyId: formData.companyId || '',
          role: formData.role.trim(),
          contactType: formData.contactType,
          type: (formData.contactType || 'contact').toLowerCase(),
          leadStage: formData.leadStage,
          status: formData.leadStage,
          rating: formData.rating || null,
          reviewRating: formData.rating || null,
          notes: formData.notes?.trim() || '',
          initials,
          updatedAt: new Date().toISOString()
        };

        // Optimistic UI callback
        if (onSaved) {
          onSaved({ id: contactToEdit.id, ...updatedContact });
        }

        toast.success(`Contact "${formData.name.trim()}" updated successfully!`);
        onClose();

        // 1. Background update in Firestore (merge: true works for both Firestore & API leads)
        try {
          await setDoc(doc(db, 'contacts', contactToEdit.id), updatedContact, { merge: true });
          logActivity('contact_updated', `Updated contact: ${formData.name} (${formData.company || 'No Company'})`);
          Logger.info('Contact updated', { id: contactToEdit.id, name: formData.name });
        } catch (dbErr: any) {
          console.warn('[CreateContactModal] setDoc error:', dbErr);
        }

        // 2. Also update backend API to sync with cold calling leads
        try {
          await apiFetch(`/api/contacts/${contactToEdit.id}`, {
            method: 'PATCH',
            body: JSON.stringify(updatedContact)
          });
        } catch (apiErr) {
          console.warn('[CreateContactModal] apiFetch PATCH error:', apiErr);
        }
      } else {
        // ── CREATE NEW CONTACT ──
        const newContact = {
          ...parsed.data,
          name: formData.name.trim(),
          email: formData.email.trim(),
          phone: formData.phone.trim(),
          company: formData.company.trim(),
          companyId: formData.companyId || '',
          role: formData.role.trim(),
          contactType: formData.contactType,
          type: (formData.contactType || 'contact').toLowerCase(),
          leadStage: formData.leadStage || 'not_called',
          status: formData.leadStage || 'not_called',
          rating: formData.rating || null,
          reviewRating: formData.rating || null,
          notes: formData.notes?.trim() || '',
          initials,
          userId: user?.uid || 'company',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };

        const docRef = await addDoc(collection(db, 'contacts'), newContact);
        if (onSaved) {
          onSaved({ id: docRef.id, ...newContact });
        }

        logActivity('contact_created', `Created new contact: ${formData.name} (${formData.company || 'No Company'})`);
        Logger.info('Contact created', { name: formData.name, company: formData.company });
        toast.success('Contact created successfully');

        // Notify Slack
        try {
          const idToken = await user?.getIdToken();
          if (idToken) {
            fetch(`${getBackendUrl()}/api/slack/notify-event`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${idToken}` },
              body: JSON.stringify({
                eventType: 'new_contact',
                data: {
                  contactName: formData.name,
                  company: formData.company,
                }
              })
            }).catch(() => {});
          }
        } catch (slackErr) {
          console.error('Slack notification failed:', slackErr);
        }

        onClose();
      }
    } catch (error) {
      const err = error as any;
      const message = err?.message || 'Failed to save contact';
      Logger.error('Contact save failed', { error: message });
      addError({
        message,
        code: err?.code,
        severity: 'error',
        action: 'retry'
      });
      setIsSubmitting(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  useEffect(() => {
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, []);

  return createPortal(
    <div 
      className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[9999] p-4 animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div 
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title-contact"
        className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden flex flex-col relative z-10 animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-slate-900 text-white px-6 py-5 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-orange-500/20 text-orange-400 flex items-center justify-center border border-orange-500/30">
              {contactToEdit ? <Pencil size={20} /> : <UserPlus size={20} />}
            </div>
            <div>
              <h2 id="modal-title-contact" className="text-base font-black tracking-tight">
                {contactToEdit ? 'Edit Contact Information' : 'Create New Contact'}
              </h2>
              <p className="text-xs text-slate-400">
                {contactToEdit ? 'Update details, phone, company, and CRM notes' : 'Add a new client, carrier, or lead to your directory'}
              </p>
            </div>
          </div>
          <button 
            type="button"
            onClick={onClose} 
            disabled={isSubmitting}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-300 hover:text-white transition-colors cursor-pointer disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 flex flex-col gap-4 max-h-[80vh] overflow-y-auto custom-scrollbar">
          {/* Entity Type / Convert Option */}
          <div className="bg-slate-50/80 border border-slate-200/80 rounded-2xl p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <Building2 size={13} className="text-orange-500" />
                Record Type
              </span>
              <div className="inline-flex bg-slate-200/70 p-0.5 rounded-xl text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setRecordType('individual');
                    setShowConfirmConvert(false);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs transition-all flex items-center gap-1.5 ${
                    recordType === 'individual'
                      ? 'bg-white text-slate-900 shadow-xs font-bold'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Users size={12} />
                  Individual
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRecordType('organization');
                    setShowConfirmConvert(true);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs transition-all flex items-center gap-1.5 ${
                    recordType === 'organization'
                      ? 'bg-orange-500 text-white shadow-xs font-bold'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Building2 size={12} />
                  Organization
                </button>
              </div>
            </div>

            {/* If Organization is selected or user wants to convert */}
            {(recordType === 'organization' || showConfirmConvert) && (
              <div className="bg-orange-50/80 border border-orange-200/80 rounded-xl p-3 space-y-2.5 animate-in fade-in slide-in-from-top-1 duration-150">
                <div className="flex items-start gap-2.5">
                  <div className="p-1 bg-orange-500 text-white rounded-lg flex-shrink-0 mt-0.5">
                    <Building size={14} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-xs font-bold text-slate-900">
                      Move this record to Companies tab?
                    </h4>
                    <p className="text-[11px] text-slate-600 leading-relaxed mt-0.5">
                      This will convert <strong>"{formData.company || formData.name || 'this contact'}"</strong> into a full Organization in the Companies tab with phone numbers, owner, and email.
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1 border-t border-orange-200/60">
                  <button
                    type="button"
                    onClick={() => {
                      setRecordType('individual');
                      setShowConfirmConvert(false);
                    }}
                    className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg hover:bg-orange-100/50 transition-colors"
                  >
                    Keep as Individual
                  </button>
                  <button
                    type="button"
                    onClick={handleConvertToOrganization}
                    disabled={isConverting}
                    className="px-3.5 py-1.5 bg-orange-500 hover:bg-orange-600 text-white rounded-lg text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 active:scale-95 disabled:opacity-50 cursor-pointer"
                  >
                    {isConverting ? (
                      'Moving...'
                    ) : (
                      <>
                        <Building2 size={12} />
                        Confirm & Move to Companies
                        <ArrowRight size={12} />
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
              Full Name <span className="text-orange-500">*</span>
            </label>
            <input 
              required
              type="text" 
              name="name"
              value={formData.name}
              onChange={handleChange}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
              placeholder="e.g. Amanda Jones"
            />
          </div>
          
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                <Phone size={12} className="text-slate-400" /> Phone Number
              </label>
              <input 
                type="tel" 
                name="phone"
                value={formData.phone}
                onChange={handleChange}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                placeholder="+61 400 000 000"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                <Mail size={12} className="text-slate-400" /> Email (Optional)
              </label>
              <input 
                type="email" 
                name="email"
                value={formData.email}
                onChange={handleChange}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                placeholder="contact@example.com"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <Building2 size={12} className="text-slate-400" /> Company / Account
                </span>
                {formData.companyId && (
                  <span className="text-[10px] text-emerald-600 font-semibold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                    Linked
                  </span>
                )}
              </label>
              <input 
                type="text" 
                name="company"
                list="existing-companies-datalist"
                value={formData.company}
                onChange={(e) => {
                  const val = e.target.value;
                  const matched = existingCompanies.find(c => (c.name || '').toLowerCase() === val.toLowerCase().trim());
                  setFormData(prev => ({
                    ...prev,
                    company: val,
                    companyId: matched ? matched.id : (contactToEdit?.companyId || '')
                  }));
                }}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                placeholder="e.g. Apex Logistics (or pick existing)"
              />
              <datalist id="existing-companies-datalist">
                {existingCompanies.map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Contact Type
              </label>
              <select 
                name="contactType"
                value={formData.contactType}
                onChange={handleChange}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
              >
                <option value="Shipper">Shipper (Customer)</option>
                <option value="Carrier">Carrier (Transporter)</option>
                <option value="Broker">Broker / 3PL</option>
                <option value="Lead">Cold Calling Lead</option>
                <option value="Client">Client</option>
                <option value="Other">Other</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Lead Stage
              </label>
              <select
                name="leadStage"
                value={formData.leadStage}
                onChange={handleChange}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
              >
                <option value="not_called">Not Contacted</option>
                <option value="attempted">Attempted / Ringing</option>
                <option value="contacted">Contacted / In Discussion</option>
                <option value="followup_required">Follow-up Scheduled</option>
                <option value="interested">Interested / Warm</option>
                <option value="quoting">Quoting / Pricing Sent</option>
                <option value="converted">Customer Won / Active</option>
                <option value="gatekeeper">Gatekeeper Blocked</option>
                <option value="not_interested">Not Interested / Lost</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Review / Quality Rating
              </label>
              <select
                name="rating"
                value={formData.rating}
                onChange={handleChange}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
              >
                <option value="">No Review (Unrated)</option>
                <option value="excellent">🌟 Excellent (Top Priority / High Value)</option>
                <option value="good">👍 Good (Solid Opportunity)</option>
                <option value="fair">👌 Fair (Moderate Potential)</option>
                <option value="poor">⚠️ Poor (High Friction / Tight Margins)</option>
                <option value="terrible">🚫 Terrible (Blacklist / Do Not Call)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5">
              Job Title / Role (Optional)
            </label>
            <input 
              type="text" 
              name="role"
              value={formData.role}
              onChange={handleChange}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
              placeholder="e.g. Fleet Manager, Dispatcher, Logistics Coordinator"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center gap-1">
              <FileText size={12} className="text-slate-400" /> Notes & Additional Information
            </label>
            <textarea 
              rows={3}
              name="notes"
              value={formData.notes}
              onChange={handleChange}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all resize-none"
              placeholder="Add specific notes, lane preferences, payment terms, or contact instructions..."
            />
          </div>

          {/* Duplicate warning */}
          {dupConflict && (
            <div className="mt-2 bg-amber-50 border border-amber-200 rounded-2xl p-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center flex-shrink-0">
                  <AlertTriangle size={17} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-black text-amber-900">This contact may already exist</p>
                  <p className="text-xs text-amber-800 mt-0.5">
                    <strong>{dupConflict.name}</strong>
                    {dupConflict.company ? ` — ${dupConflict.company}` : ''}
                    {dupConflict.phone ? ` · ${dupConflict.phone}` : ''}
                    <br />Same phone number or email as the one you entered.
                  </p>
                  <div className="flex gap-2 mt-3">
                    <button
                      type="button"
                      onClick={() => { onClose(); navigate(`/contacts/${dupConflict.id}`); }}
                      className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold transition-all cursor-pointer"
                    >
                      Open existing contact
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        bypassDupRef.current = true;
                        setDupConflict(null);
                        handleSubmit({ preventDefault: () => {} } as any);
                      }}
                      className="px-3.5 py-1.5 bg-white border border-amber-300 text-amber-800 rounded-lg text-xs font-bold hover:bg-amber-100/60 transition-all cursor-pointer"
                    >
                      Save anyway
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Footer */}
          <div className="mt-2 pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
            <div>
              {contactToEdit?.id && (
                <button
                  type="button"
                  onClick={() => {
                    setRecordType('organization');
                    setShowConfirmConvert(true);
                  }}
                  disabled={isSubmitting || isConverting}
                  className="px-3 py-2 text-xs font-bold text-orange-600 hover:text-orange-700 bg-orange-50 hover:bg-orange-100/80 border border-orange-200/80 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  title="Convert this record to an Organization and move to the Companies tab"
                >
                  <Building2 size={13} />
                  Convert to Organization
                </button>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <button 
                type="button" 
                onClick={onClose}
                disabled={isSubmitting || isConverting}
                className="px-4 py-2.5 text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-all cursor-pointer"
              >
                Cancel
              </button>
              <button 
                type="submit" 
                disabled={isSubmitting || isConverting}
                className="bg-orange-500 hover:bg-orange-600 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md shadow-orange-500/20 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 active:scale-95 cursor-pointer"
              >
                {isSubmitting ? (
                  'Saving...'
                ) : contactToEdit ? (
                  <>
                    <UserCheck size={14} />
                    Save Changes
                  </>
                ) : (
                  <>
                    <UserPlus size={14} />
                    Create Contact
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
