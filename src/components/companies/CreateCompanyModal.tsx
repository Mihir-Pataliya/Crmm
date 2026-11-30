import { useState, useEffect, useId, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { X, Building2, Phone, Globe, MapPin, Plus, Trash2, Users, Star, Sparkles } from 'lucide-react';
import { collection, addDoc, doc, updateDoc, onSnapshot, query } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { toast } from '../../lib/toast';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { companySchema } from '../../lib/schemas';
import type { Company, CompanyNumber } from '../../lib/schemas';
import { logActivity } from '../../lib/activityTracker';
import { apiFetch } from '../../lib/api';
import { doesContactMatchCompany, extractDomain, isDomainMatch } from '../../lib/domainMatcher';

interface CreateCompanyModalProps {
  onClose: () => void;
  companyToEdit?: Company | null;
  onSaved?: (company: Company) => void;
  initialName?: string;
  initialPhone?: string;
}

const PHONE_LABELS = [
  'Main Office',
  'Reception',
  'Dispatch / Operations',
  'Accounts / Billing',
  'Sales',
  'Customer Support',
  'After Hours',
  'Mobile',
  'Toll-Free',
  'Direct Line'
];

const INDUSTRIES = [
  'Freight & Logistics',
  'Warehousing & Storage',
  'Manufacturing',
  'Wholesale & Distribution',
  'Retail & E-commerce',
  'Construction & Building',
  'Agriculture & Farming',
  'Mining & Resources',
  'Automotive & Transport',
  'Technology & Software',
  'Professional Services',
  'Other'
];

const LIFECYCLE_STAGES = [
  'Lead',
  'Subscriber',
  'Marketing Qualified Lead',
  'Sales Qualified Lead',
  'Opportunity',
  'Customer',
  'Evangelist',
  'Other'
];

const LEAD_STATUSES = [
  'New',
  'Open',
  'In Progress',
  'Connected',
  'Attempted to Contact',
  'Open Deal',
  'Unqualified',
  'Bad Timing'
];

export default function CreateCompanyModal({
  onClose,
  companyToEdit,
  onSaved,
  initialName = '',
  initialPhone = ''
}: CreateCompanyModalProps) {
  useEscapeKey(onClose);
  const { user } = useAuth();
  const titleId = useId();

  const [name, setName] = useState(companyToEdit?.name || initialName || '');
  const [domain, setDomain] = useState(companyToEdit?.domain || '');
  const [website, setWebsite] = useState(companyToEdit?.website || '');
  const [email, setEmail] = useState(companyToEdit?.email || '');
  const [companyOwner, setCompanyOwner] = useState(companyToEdit?.companyOwner || user?.displayName || user?.email || 'No owner');
  const [industry, setIndustry] = useState(companyToEdit?.industry || 'Freight & Logistics');
  const [lifecycleStage, setLifecycleStage] = useState(companyToEdit?.lifecycleStage || 'Lead');
  const [leadStatus, setLeadStatus] = useState(companyToEdit?.leadStatus || 'New');
  const [rating, setRating] = useState(companyToEdit?.rating || 'good');
  const [city, setCity] = useState(companyToEdit?.city || '');
  const [state, setState] = useState(companyToEdit?.state || '');
  const [postalCode, setPostalCode] = useState(companyToEdit?.postalCode || '');
  const [streetAddress, setStreetAddress] = useState(companyToEdit?.streetAddress || '');
  const [country, setCountry] = useState(companyToEdit?.country || 'Australia');
  const [abn, setAbn] = useState(companyToEdit?.abn || '');
  const [description, setDescription] = useState(companyToEdit?.description || '');
  const [notes, setNotes] = useState(companyToEdit?.notes || '');
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>(companyToEdit?.contactIds || []);
  
  // Available contacts in CRM to link
  const [availableContacts, setAvailableContacts] = useState<any[]>([]);

  // Phone numbers repeater
  const [phoneNumbers, setPhoneNumbers] = useState<CompanyNumber[]>(() => {
    if (companyToEdit?.phoneNumbers && companyToEdit.phoneNumbers.length > 0) {
      return companyToEdit.phoneNumbers;
    }
    if (initialPhone || companyToEdit?.phone) {
      return [{
        id: crypto.randomUUID(),
        label: 'Main Office',
        number: initialPhone || companyToEdit?.phone || '',
        isPrimary: true,
        notes: ''
      }];
    }
    return [{
      id: crypto.randomUUID(),
      label: 'Main Office',
      number: '',
      isPrimary: true,
      notes: ''
    }];
  });

  const [isSubmitting, setIsSubmitting] = useState(false);

  // Load existing contacts from both API and Firestore to allow associating
  useEffect(() => {
    // 1. Fetch from backend API
    apiFetch('/api/contacts')
      .then(res => res.json())
      .then(data => {
        if (data?.contacts && Array.isArray(data.contacts)) {
          setAvailableContacts(prev => {
            const map = new Map<string, any>();
            data.contacts.forEach((c: any) => map.set(c.id, c));
            prev.forEach((c: any) => map.set(c.id, c));
            return Array.from(map.values());
          });
        }
      })
      .catch(err => console.warn('[CreateCompanyModal] Contacts API notice:', err));

    // 2. Also listen to Firestore contacts
    const q = query(collection(db, 'contacts'));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setAvailableContacts(prev => {
        const map = new Map<string, any>();
        prev.forEach((c: any) => map.set(c.id, c));
        list.forEach((c: any) => map.set(c.id, c));
        return Array.from(map.values());
      });
    }, (err) => console.warn('[CreateCompanyModal] Contacts fetch error:', err));
    return () => unsub();
  }, []);

  // Target company reference for live domain matching
  const targetCompanyRef = useMemo(() => {
    const cleanD = extractDomain(domain || website);
    return { name, domain: cleanD, website, email };
  }, [name, domain, website, email]);

  // Auto-detect & auto-check contacts whose corporate email domain matches company domain/website
  useEffect(() => {
    if (!domain && !website && !name) return;
    const cleanD = extractDomain(domain || website);
    if (!cleanD && !name.trim()) return;

    const matched = availableContacts.filter(c => doesContactMatchCompany(c, targetCompanyRef));
    if (matched.length > 0) {
      setSelectedContactIds(prev => {
        const s = new Set(prev);
        let added = false;
        matched.forEach(c => {
          if (!s.has(c.id)) {
            s.add(c.id);
            added = true;
          }
        });
        return added ? Array.from(s) : prev;
      });
    }
  }, [domain, website, name, availableContacts, targetCompanyRef]);

  // Contacts sorted with domain-matched contacts at the top
  const sortedContacts = useMemo(() => {
    return [...availableContacts].sort((a, b) => {
      const matchA = doesContactMatchCompany(a, targetCompanyRef);
      const matchB = doesContactMatchCompany(b, targetCompanyRef);
      if (matchA && !matchB) return -1;
      if (!matchA && matchB) return 1;
      return (a.name || '').localeCompare(b.name || '');
    });
  }, [availableContacts, targetCompanyRef]);

  // Auto clean domain when website or name changes
  const handleWebsiteChange = (val: string) => {
    setWebsite(val);
    if (!domain) {
      try {
        const cleaned = val.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0].trim();
        if (cleaned.includes('.')) setDomain(cleaned.toLowerCase());
      } catch {
        // ignore
      }
    }
  };

  // Add another phone number row
  const addPhoneNumberRow = () => {
    setPhoneNumbers(prev => [
      ...prev,
      {
        id: crypto.randomUUID(),
        label: prev.length === 1 ? 'Dispatch / Operations' : prev.length === 2 ? 'Accounts / Billing' : 'Direct Line',
        number: '',
        isPrimary: prev.length === 0,
        notes: ''
      }
    ]);
  };

  // Remove phone number row
  const removePhoneNumberRow = (id?: string) => {
    if (phoneNumbers.length <= 1) {
      // Clear fields rather than remove last one
      setPhoneNumbers([{ id: crypto.randomUUID(), label: 'Main Office', number: '', isPrimary: true, notes: '' }]);
      return;
    }
    setPhoneNumbers(prev => {
      const filtered = prev.filter(p => p.id !== id);
      if (!filtered.some(p => p.isPrimary) && filtered.length > 0) {
        filtered[0].isPrimary = true;
      }
      return filtered;
    });
  };

  // Update phone number row
  const updatePhoneNumberRow = (id: string | undefined, field: keyof CompanyNumber, val: any) => {
    setPhoneNumbers(prev => prev.map(p => {
      if (p.id === id) {
        return { ...p, [field]: val };
      }
      if (field === 'isPrimary' && val === true) {
        return { ...p, isPrimary: false };
      }
      return p;
    }));
  };

  const handleToggleContact = (cId: string) => {
    setSelectedContactIds(prev => 
      prev.includes(cId) ? prev.filter(id => id !== cId) : [...prev, cId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error('Please enter a company name.');
      return;
    }

    setIsSubmitting(true);

    try {
      // Clean and sanitize numbers
      const validNumbers = phoneNumbers
        .map(p => ({
          ...p,
          label: (p.label || 'Main Office').trim(),
          number: (p.number || '').trim()
        }))
        .filter(p => p.number.length > 0);

      // Primary phone
      const primaryItem = validNumbers.find(p => p.isPrimary) || validNumbers[0];
      const primaryPhone = primaryItem?.number || '';

      const cleanDomain = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];

      const companyPayload = {
        name: name.trim(),
        domain: cleanDomain,
        website: website.trim() ? (website.trim().startsWith('http') ? website.trim() : `https://${website.trim()}`) : (cleanDomain ? `https://${cleanDomain}` : ''),
        phone: primaryPhone,
        phoneNumbers: validNumbers,
        email: email.trim(),
        companyOwner: companyOwner.trim(),
        companyOwnerId: user?.uid || '',
        industry,
        city: city.trim(),
        state: state.trim(),
        postalCode: postalCode.trim(),
        streetAddress: streetAddress.trim(),
        country: country.trim() || 'Australia',
        lifecycleStage,
        leadStatus,
        rating,
        description: description.trim(),
        notes: notes.trim(),
        contactIds: selectedContactIds,
        abn: abn.trim(),
        userId: user?.uid || 'company',
        createdBy: user?.email || '',
        updatedAt: new Date().toISOString()
      };

      const parsed = companySchema.safeParse(companyPayload);
      if (!parsed.success) {
        toast.error(parsed.error.issues[0]?.message || 'Invalid company details.');
        setIsSubmitting(false);
        return;
      }

      if (companyToEdit?.id) {
        // Update existing
        await updateDoc(doc(db, 'companies', companyToEdit.id), {
          ...parsed.data,
          updatedAt: new Date().toISOString()
        });

        // Also update any contacts selected to link to this company
        for (const cId of selectedContactIds) {
          try {
            await updateDoc(doc(db, 'contacts', cId), {
              companyId: companyToEdit.id,
              company: name.trim()
            });
          } catch (e) {
            console.warn('[CreateCompanyModal] Link contact error:', e);
          }
        }

        logActivity('company_updated', `Updated company: ${name.trim()}`);
        toast.success(`Company "${name.trim()}" updated successfully!`);
        if (onSaved) onSaved({ id: companyToEdit.id, ...parsed.data });
      } else {
        // Create new
        const newRecord = {
          ...parsed.data,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        const docRef = await addDoc(collection(db, 'companies'), newRecord);

        // Update contacts selected to link to this new company
        for (const cId of selectedContactIds) {
          try {
            await updateDoc(doc(db, 'contacts', cId), {
              companyId: docRef.id,
              company: name.trim()
            });
          } catch (e) {
            console.warn('[CreateCompanyModal] Link contact error:', e);
          }
        }

        logActivity('company_created', `Created company: ${name.trim()}`);
        toast.success(`Company "${name.trim()}" added to Companies tab!`);
        if (onSaved) onSaved({ id: docRef.id, ...newRecord });
      }

      onClose();
    } catch (err: any) {
      console.error('[CreateCompanyModal] Submit error:', err);
      toast.error(`Failed to save company: ${err.message || 'Unknown error'}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden animate-scaleIn">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-500/10 border border-orange-500/20 flex items-center justify-center text-orange-600">
              <Building2 size={20} />
            </div>
            <div>
              <h2 id={titleId} className="text-lg font-bold text-slate-900">
                {companyToEdit ? 'Edit Company' : 'Create Company'}
              </h2>
              <p className="text-xs text-slate-500">
                Save company details, domain, address, and all associated company phone numbers.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200/50 rounded-xl transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Section 1: Basic Company Info */}
          <div className="space-y-4">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
              <Building2 size={13} className="text-orange-500" />
              Company Details
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Company Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Hume Freight, BHP, Linfox"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Domain / Website
                </label>
                <div className="relative">
                  <Globe size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="e.g. humefreight.com.au"
                    value={website}
                    onChange={e => handleWebsiteChange(e.target.value)}
                    className="w-full pl-9 pr-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Industry
                </label>
                <select
                  value={industry}
                  onChange={e => setIndustry(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all cursor-pointer"
                >
                  {INDUSTRIES.map(ind => (
                    <option key={ind} value={ind}>{ind}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Company Owner
                </label>
                <input
                  type="text"
                  placeholder="Assigned agent or rep"
                  value={companyOwner}
                  onChange={e => setCompanyOwner(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Lifecycle Stage
                </label>
                <select
                  value={lifecycleStage}
                  onChange={e => setLifecycleStage(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all cursor-pointer"
                >
                  {LIFECYCLE_STAGES.map(stage => (
                    <option key={stage} value={stage}>{stage}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Lead Status
                </label>
                <select
                  value={leadStatus}
                  onChange={e => setLeadStatus(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all cursor-pointer"
                >
                  {LEAD_STATUSES.map(status => (
                    <option key={status} value={status}>{status}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Review / Quality Rating
                </label>
                <select
                  value={rating}
                  onChange={e => setRating(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all cursor-pointer"
                >
                  <option value="unrated">⚪ Unrated</option>
                  <option value="excellent">🌟 Excellent (5/5)</option>
                  <option value="good">👍 Good (4/5)</option>
                  <option value="fair">👌 Fair (3/5)</option>
                  <option value="poor">⚠️ Poor (2/5)</option>
                  <option value="terrible">🚫 Terrible (1/5)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Section 2: Associated Company Phone Numbers (Repeater) */}
          <div className="p-4 bg-orange-50/50 rounded-2xl border border-orange-100 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-orange-800 flex items-center gap-1.5">
                  <Phone size={13} className="text-orange-600" />
                  Associated Company Phone Numbers
                </div>
                <p className="text-[11px] text-orange-700/80 mt-0.5">
                  Save all departmental & office numbers (Reception, Dispatch, Accounts, Mobile, etc.)
                </p>
              </div>
              <button
                type="button"
                onClick={addPhoneNumberRow}
                className="flex items-center gap-1 px-3 py-1.5 bg-white border border-orange-200 hover:border-orange-300 text-orange-700 hover:text-orange-800 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer active:scale-95"
              >
                <Plus size={13} />
                Add Number
              </button>
            </div>

            <div className="space-y-2.5 pt-1">
              {phoneNumbers.map((phoneItem) => (
                <div
                  key={phoneItem.id}
                  className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-2.5 bg-white rounded-xl border border-orange-200/70 shadow-xs"
                >
                  <div className="w-full sm:w-44 flex-shrink-0">
                    <select
                      value={phoneItem.label}
                      onChange={e => updatePhoneNumberRow(phoneItem.id, 'label', e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-700 focus:outline-none focus:ring-1 focus:ring-orange-500 cursor-pointer"
                    >
                      {PHONE_LABELS.map(lbl => (
                        <option key={lbl} value={lbl}>{lbl}</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex-1 relative">
                    <Phone size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="tel"
                      placeholder="e.g. +61 2 9876 5432, 1300 000 000"
                      value={phoneItem.number}
                      onChange={e => updatePhoneNumberRow(phoneItem.id, 'number', e.target.value)}
                      className="w-full pl-8 pr-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-orange-500 transition-all"
                    />
                  </div>

                  <div className="flex items-center justify-between sm:justify-start gap-2 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => updatePhoneNumberRow(phoneItem.id, 'isPrimary', true)}
                      title={phoneItem.isPrimary ? 'Primary Company Number' : 'Set as Primary'}
                      className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                        phoneItem.isPrimary
                          ? 'bg-amber-100 text-amber-800 border border-amber-300 shadow-xs'
                          : 'bg-slate-100 text-slate-500 hover:bg-slate-200 border border-transparent'
                      }`}
                    >
                      <Star size={11} className={phoneItem.isPrimary ? 'fill-amber-500 text-amber-500' : ''} />
                      {phoneItem.isPrimary ? 'Primary' : 'Make Primary'}
                    </button>

                    <button
                      type="button"
                      onClick={() => removePhoneNumberRow(phoneItem.id)}
                      disabled={phoneNumbers.length === 1 && !phoneItem.number}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer disabled:opacity-30"
                      title="Remove number"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Section 3: Associated Contacts Picker */}
          <div className="space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users size={13} className="text-orange-500" />
                Associated Contacts in CRM ({selectedContactIds.length} selected)
              </div>
            </div>
            <p className="text-xs text-slate-500">
              Link people already in your Contacts tab to this company. Contacts matching this company's domain are automatically fetched and selected.
            </p>

            {/* Auto Domain Match Banner */}
            {(() => {
              const matchedCount = availableContacts.filter(c => doesContactMatchCompany(c, targetCompanyRef)).length;
              const cleanD = extractDomain(domain || website);
              if (matchedCount > 0 && cleanD) {
                return (
                  <div className="flex items-center gap-2 px-3 py-2 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-semibold animate-in fade-in duration-150">
                    <Sparkles size={14} className="text-emerald-600 flex-shrink-0" />
                    <span>
                      {matchedCount} contact{matchedCount > 1 ? 's' : ''} matching corporate domain <strong className="text-emerald-950 font-bold">@{cleanD}</strong> automatically fetched &amp; associated!
                    </span>
                  </div>
                );
              }
              return null;
            })()}

            <div className="max-h-48 overflow-y-auto p-2 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
              {sortedContacts.length === 0 ? (
                <div className="p-3 text-center text-xs text-slate-400">
                  No contacts found in CRM. You can create contacts later and link them anytime.
                </div>
              ) : (
                sortedContacts.map(c => {
                  const isSelected = selectedContactIds.includes(c.id);
                  const isDomMatch = extractDomain(c.email) && isDomainMatch(domain || website, c.email);
                  return (
                    <label
                      key={c.id}
                      className={`flex items-center justify-between p-2 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                        isSelected ? 'bg-orange-100/70 text-orange-950 border border-orange-200' : 'bg-white hover:bg-slate-100/80 text-slate-700 border border-slate-100'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleContact(c.id)}
                          className="w-4 h-4 text-orange-600 rounded border-slate-300 focus:ring-orange-500 cursor-pointer flex-shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate">{c.name}</div>
                          <div className="text-[11px] text-slate-500 truncate">{c.role || c.contactType || 'Contact'} {c.email ? `• ${c.email}` : ''} {c.phone ? `• ${c.phone}` : ''}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0 ml-2">
                        {isDomMatch ? (
                          <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                            Domain Match (@{extractDomain(c.email)})
                          </span>
                        ) : c.company && c.company.toLowerCase() !== name.trim().toLowerCase() ? (
                          <span className="text-[10px] text-slate-400 font-normal">
                            currently: {c.company}
                          </span>
                        ) : null}
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Section 4: Address & Profile Details */}
          <div className="space-y-4 pt-2 border-t border-slate-100">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
              <MapPin size={13} className="text-orange-500" />
              Company Profile & Location
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Street Address
                </label>
                <input
                  type="text"
                  placeholder="e.g. 100 Miller Street"
                  value={streetAddress}
                  onChange={e => setStreetAddress(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  City / Suburb
                </label>
                <input
                  type="text"
                  placeholder="e.g. North Sydney, Brisbane"
                  value={city}
                  onChange={e => setCity(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  State / Region
                </label>
                <input
                  type="text"
                  placeholder="e.g. NSW, QLD, VIC"
                  value={state}
                  onChange={e => setState(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Postal Code
                </label>
                <input
                  type="text"
                  placeholder="e.g. 2060, 4000"
                  value={postalCode}
                  onChange={e => setPostalCode(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  ABN / Tax Number
                </label>
                <input
                  type="text"
                  placeholder="e.g. 51 824 753 556"
                  value={abn}
                  onChange={e => setAbn(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Description / Notes
              </label>
              <textarea
                rows={2}
                placeholder="Key information, freight needs, operating hours, notes..."
                value={description}
                onChange={e => setDescription(e.target.value)}
                className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all resize-none"
              />
            </div>
          </div>

          {/* Footer Actions */}
          <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 rounded-xl border border-slate-200 text-slate-700 text-sm font-bold hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-bold shadow-md shadow-orange-500/20 hover:shadow-orange-500/30 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
            >
              {isSubmitting ? 'Saving Company...' : companyToEdit ? 'Save Changes' : 'Create Company'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
