import { useState, useEffect } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { Phone, Mail, ArrowLeft, Briefcase, Building, Calendar, Activity, Video, Pencil, MapPin, CalendarClock } from 'lucide-react';
import LastContactedLine from '../components/LastContactedLine';
import FollowUpModal from '../components/FollowUpModal';
import { db, doc, onSnapshot } from '../lib/firebase';
import EmailThreadViewer from '../components/EmailThreadViewer';
import TimelineViewer from '../components/TimelineViewer';
import ClickToCall from '../components/ClickToCall';
import OutboundCallModal from '../components/OutboundCallModal';
import MeetingScheduler from '../components/MeetingScheduler';
import CreateContactModal from '../components/CreateContactModal';
import ComposeModal from '../components/mailbox/ComposeModal';
import { integrationService } from '../lib/integrations';
import { apiFetch } from '../lib/api';
import { toast } from '../lib/toast';
import LeadStageDropdown, { type LeadStatus } from '../components/telephony/LeadStageDropdown';
import ReviewRatingDropdown, { type ReviewRating } from '../components/common/ReviewRatingDropdown';
import { setDoc, updateDoc } from 'firebase/firestore';

function getInitialContact(id?: string, navStateContact?: any): any {
  if (navStateContact && navStateContact.id === id) return navStateContact;
  if (!id) return null;
  try {
    const single = localStorage.getItem('crm_cached_contact_' + id);
    if (single) return JSON.parse(single);
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('crm_contacts_')) {
        const raw = localStorage.getItem(key);
        if (raw) {
          const list = JSON.parse(raw);
          if (Array.isArray(list)) {
            const found = list.find((c: any) => c.id === id);
            if (found) return found;
          }
        }
      }
    }
  } catch (e) {}
  return null;
}

export default function ContactDetails() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [contact, setContact] = useState<any>(() => getInitialContact(id, (location.state as any)?.contact));
  const [loading, setLoading] = useState(!contact);
  const [activeTab, setActiveTab] = useState<'timeline' | 'emails' | 'meetings'>('timeline');
  const [showCallModal, setShowCallModal] = useState(false);
  const [showFollowUp, setShowFollowUp] = useState(false);
  const [editingContact, setEditingContact] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeDefaultTo, setComposeDefaultTo] = useState('');

  const connectedAccount = integrationService.getAccount('microsoft') || integrationService.getAccount('google');

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/contacts');
    }
  };

  const handleEmailClick = () => {
    if (!connectedAccount) {
      toast.error('Please connect an email account in Mailbox first.');
      return;
    }
    setComposeDefaultTo(contact.email);
    setComposeOpen(true);
  };

  const handleStageChange = async (newStatus: LeadStatus) => {
    if (!contact?.id) return;
    const updated = { ...contact, leadStage: newStatus, status: newStatus };
    setContact(updated);

    try {
      localStorage.setItem('crm_cached_contact_' + contact.id, JSON.stringify(updated));
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('crm_contacts_')) {
          const raw = localStorage.getItem(key);
          if (raw) {
            const list = JSON.parse(raw);
            if (Array.isArray(list)) {
              const updatedList = list.map((c: any) => c.id === contact.id ? { ...c, leadStage: newStatus, status: newStatus } : c);
              localStorage.setItem(key, JSON.stringify(updatedList));
            }
          }
        }
      }
    } catch (e) {}

    try {
      // 1. Update backend API (which automatically syncs to cold calling leads)
      const res = await apiFetch(`/api/contacts/${contact.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ leadStage: newStatus, status: newStatus })
      });
      if (res.ok) {
        toast.success(`Lead stage updated`);
      } else {
        console.warn('[ContactDetails] Backend PATCH status:', res.status);
      }
    } catch (err) {
      console.warn('[ContactDetails] Stage update warning:', err);
    }

    // 2. Also update Firestore with setDoc merge: true
    try {
      await setDoc(doc(db, 'contacts', contact.id), {
        ...contact,
        leadStage: newStatus,
        status: newStatus,
        updatedAt: new Date().toISOString()
      }, { merge: true });
    } catch (e) {
      console.warn('[ContactDetails] Firestore setDoc error:', e);
    }
  };

  const handleRatingChange = async (newRating: ReviewRating | null) => {
    if (!contact?.id) return;
    const updated = { ...contact, rating: newRating, reviewRating: newRating };
    setContact(updated);

    try {
      localStorage.setItem('crm_cached_contact_' + contact.id, JSON.stringify(updated));
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('crm_contacts_')) {
          const raw = localStorage.getItem(key);
          if (raw) {
            const list = JSON.parse(raw);
            if (Array.isArray(list)) {
              const updatedList = list.map((c: any) => c.id === contact.id ? { ...c, rating: newRating, reviewRating: newRating } : c);
              localStorage.setItem(key, JSON.stringify(updatedList));
            }
          }
        }
      }
    } catch (e) {}

    try {
      // 1. Update backend API
      const res = await apiFetch(`/api/contacts/${contact.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ rating: newRating, reviewRating: newRating })
      });
      if (res.ok) {
        toast.success(`Contact review updated`);
      } else {
        console.warn('[ContactDetails] Backend rating PATCH status:', res.status);
      }
    } catch (err) {
      console.warn('[ContactDetails] Rating update warning:', err);
    }

    // 2. Also update Firestore with setDoc merge: true
    try {
      await setDoc(doc(db, 'contacts', contact.id), {
        ...contact,
        rating: newRating,
        reviewRating: newRating,
        updatedAt: new Date().toISOString()
      }, { merge: true });
    } catch (e) {
      console.warn('[ContactDetails] Firestore setDoc error:', e);
    }
  };

  useEffect(() => {
    if (!id) return;

    let isMounted = true;

    // 1. Instant fallback / hydration from Backend API
    apiFetch(`/api/contacts/${id}`)
      .then(res => res.json())
      .then(data => {
        if (data?.contact && isMounted) {
          setContact(data.contact);
          try { localStorage.setItem('crm_cached_contact_' + id, JSON.stringify(data.contact)); } catch(e){}
          setLoading(false);
        } else if (isMounted) {
          setLoading(false);
        }
      })
      .catch(err => {
        console.warn('[ContactDetails] Backend contact fetch notice:', err);
        if (isMounted) setLoading(false);
      });

    // 2. Also subscribe to Firestore for real-time changes
    const unsubscribe = onSnapshot(doc(db, 'contacts', id), (docSnap) => {
      if (!isMounted) return;
      if (docSnap.exists()) {
        const cData = { id: docSnap.id, ...docSnap.data() };
        setContact(cData);
        try { localStorage.setItem('crm_cached_contact_' + id, JSON.stringify(cData)); } catch(e){}
        setLoading(false);
      } else {
        // Doc not in Firestore collection; stop loading so we don't hang
        setLoading(false);
      }
    }, (err) => {
      console.warn('[ContactDetails] Firestore snapshot error:', err);
      if (isMounted) setLoading(false);
    });

    // 3. Safety timeout: never leave user stuck on "Loading profile..."
    const safetyTimer = setTimeout(() => {
      if (isMounted) setLoading(false);
    }, 600);

    return () => {
      isMounted = false;
      clearTimeout(safetyTimer);
      unsubscribe();
    };
  }, [id]);

  if (loading && !contact) {
    return <div className="p-8 text-center text-gray-500">Loading profile...</div>;
  }

  if (!contact) {
    return (
      <div className="p-8 text-center">
        <h2 className="text-2xl font-bold text-gray-900 mb-4">Contact Not Found</h2>
        <button onClick={handleBack} className="text-orange-500 hover:underline">
          &larr; Back to Contacts
        </button>
      </div>
    );
  }

  const initials = contact.initials || (contact.name ? contact.name.charAt(0).toUpperCase() : '?');

  return (
    <>
    <div className="h-[calc(100vh-80px)] flex flex-col space-y-6 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-shrink-0">
        <div className="flex items-center gap-4">
          <button onClick={handleBack} className="p-2 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 text-gray-500 transition-colors cursor-pointer" title="Back to Contacts list">
            <ArrowLeft size={20} />
          </button>
          <div>
            <nav className="flex items-center gap-1 text-xs text-gray-500 mb-1">
              <span>CRM</span>
              <span className="mx-1">&gt;</span>
              <span className="cursor-pointer hover:underline" onClick={handleBack}>Contacts</span>
              <span className="mx-1">&gt;</span>
              <span className="text-[var(--color-primary)] font-bold">{contact.name}</span>
            </nav>
            <h2 className="text-3xl font-bold text-gray-900">{contact.name}</h2>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            onClick={() => setShowFollowUp(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm cursor-pointer active:scale-95"
          >
            <CalendarClock size={13} />
            Follow up
          </button>
          <button
            onClick={() => setEditingContact(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-white border border-slate-200 hover:border-orange-300 hover:bg-orange-50/50 text-slate-700 hover:text-orange-600 rounded-xl text-xs font-bold transition-all shadow-sm cursor-pointer active:scale-95"
          >
            <Pencil size={13} className="text-orange-500" />
            Edit Contact
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto grid grid-cols-12 gap-6 pb-6">
        
        {/* Left Column: Profile Card */}
        <div className="col-span-12 lg:col-span-4 space-y-6">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6">
            <div className="flex items-center gap-4 mb-6">
              <div className="w-16 h-16 rounded-full bg-orange-100 flex items-center justify-center text-orange-600 font-bold text-2xl border-2 border-orange-200">
                {initials}
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-xl font-bold text-gray-900 truncate">{contact.name}</h3>
                <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                  <span className="text-[11px] px-2 py-0.5 rounded-full font-bold bg-slate-100 text-slate-700 border border-slate-200">
                    {contact.contactType === 'Shipper' ? 'Shipper' : contact.contactType === 'Carrier' ? 'Carrier' : contact.contactType === 'lead' ? 'Lead' : contact.role || 'Contact'}
                  </span>
                  <LeadStageDropdown
                    currentStatus={contact.leadStage || contact.status}
                    onSelectStage={handleStageChange}
                    size="sm"
                  />
                  <ReviewRatingDropdown
                    currentRating={contact.rating || contact.reviewRating}
                    onSelectRating={handleRatingChange}
                    size="sm"
                    showStars
                  />
                </div>
                <div className="mt-2">
                  <LastContactedLine record={contact} style={{ fontSize: 12 }} />
                </div>
              </div>
            </div>

            <div className="flex gap-2 mb-6">
              <button
                onClick={handleEmailClick}
                className="flex-1 flex items-center justify-center gap-2 py-2 bg-orange-500 text-white rounded-xl text-sm font-bold hover:bg-orange-600 transition-colors shadow-sm"
              >
                <Mail size={16} /> Email
              </button>
              <button
                onClick={() => contact.phone && setShowCallModal(true)}
                disabled={!contact.phone}
                className="flex-1 flex items-center justify-center gap-2 py-2 bg-white border border-gray-200 text-gray-700 rounded-xl text-sm font-bold hover:bg-orange-50 hover:text-orange-600 hover:border-orange-200 transition-colors shadow-sm disabled:opacity-40"
              >
                <Phone size={16} /> Call via Twilio
              </button>
            </div>

            <div className="space-y-4 pt-6 border-t border-gray-100">
              <div className="flex items-center gap-3 text-sm">
                <Mail size={16} className="text-gray-400" />
                {contact.email ? (
                  <button onClick={handleEmailClick} className="text-blue-600 hover:underline bg-transparent border-none p-0 cursor-pointer">{contact.email}</button>
                ) : (
                  <span className="text-gray-400">No email</span>
                )}
              </div>
              <div className="flex items-center gap-3 text-sm">
                <Phone size={16} className="text-gray-400" />
                {contact.phone
                  ? <ClickToCall number={contact.phone} contactName={contact.name} size="md" />
                  : <span className="text-gray-400">No phone number</span>
                }
              </div>
              <div className="flex items-center gap-3 text-sm">
                <Building size={16} className="text-gray-400 flex-shrink-0" />
                {contact.company ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (contact.companyId) {
                        navigate(`/companies/${contact.companyId}`);
                      } else {
                        navigate(`/companies?search=${encodeURIComponent(contact.company)}`);
                      }
                    }}
                    className="text-orange-600 hover:text-orange-700 font-semibold hover:underline bg-transparent border-none p-0 cursor-pointer text-left truncate"
                    title={`View company ${contact.company}`}
                  >
                    {contact.company}
                  </button>
                ) : (
                  <span className="text-gray-400">No company</span>
                )}
              </div>
              {contact.suburb && (
                <div className="flex items-center gap-3 text-sm">
                  <MapPin size={16} className="text-gray-400" />
                  <span className="text-gray-700">{[contact.address, contact.suburb, contact.state, contact.postcode].filter(Boolean).join(', ')}</span>
                </div>
              )}
              <div className="flex items-center gap-3 text-sm">
                <Briefcase size={16} className="text-gray-400" />
                <span className="text-gray-700">{contact.role || 'No job title'}</span>
              </div>
              <div className="flex items-center gap-3 text-sm">
                <Calendar size={16} className="text-gray-400" />
                <span className="text-gray-700">Created: {contact.createdAt ? new Date(contact.createdAt).toLocaleDateString() : 'Recent'}</span>
              </div>
            </div>
          </div>
          
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6">
            <h3 className="font-bold text-gray-900 mb-4">About this contact</h3>
            <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-line">
              {contact.notes || "No additional notes have been added yet. Add notes, log calls, and view email threads to build out this contact's timeline."}
            </p>
          </div>
        </div>

        {/* Right Column: Content Viewer (Emails or Calls) */}
        <div className="col-span-12 lg:col-span-8 flex flex-col space-y-4">
          <div className="bg-white rounded-xl border border-gray-200 p-1 flex gap-1 self-start shadow-sm">
            <button 
              onClick={() => setActiveTab('timeline')}
              className={`px-4 py-2 rounded-lg text-sm font-bold flex items-center gap-2 transition-colors ${activeTab === 'timeline' ? 'bg-gray-900 text-white shadow-sm' : 'text-gray-500 hover:bg-gray-50'}`}
            >
              <Activity size={16} /> Activity Timeline
            </button>
            <button 
              onClick={() => setActiveTab('emails')}
              className={`px-4 py-2 rounded-lg text-sm font-bold flex items-center gap-2 transition-colors ${activeTab === 'emails' ? 'bg-gray-900 text-white shadow-sm' : 'text-gray-500 hover:bg-gray-50'}`}
            >
              <Mail size={16} /> Emails
            </button>
            <button 
              onClick={() => setActiveTab('meetings')}
              className={`px-4 py-2 rounded-lg text-sm font-bold flex items-center gap-2 transition-colors ${activeTab === 'meetings' ? 'bg-gray-900 text-white shadow-sm' : 'text-gray-500 hover:bg-gray-50'}`}
            >
              <Video size={16} /> Meetings
            </button>
          </div>

          <div className="flex-1 overflow-hidden bg-white rounded-2xl border border-gray-200 shadow-sm flex flex-col">
            {activeTab === 'timeline' ? (
              <TimelineViewer contactId={contact.id} contactPhone={contact.phone} contactName={contact.name} />
            ) : activeTab === 'emails' ? (
              <EmailThreadViewer contactEmail={contact.email} contactName={contact.name} />
            ) : (
              <MeetingScheduler contactId={contact.id} contactEmail={contact.email} contactName={contact.name} />
            )}
          </div>
        </div>
      </div>
    </div>
    {/* Outbound line picker */}
    {showCallModal && contact?.phone && (
      <OutboundCallModal
        toNumber={contact.phone}
        toName={contact.name}
        onClose={() => setShowCallModal(false)}
      />
    )}
    <ComposeModal 
      isOpen={composeOpen}
      onClose={() => setComposeOpen(false)}
      token={connectedAccount?.accessToken || ''}
      provider={connectedAccount?.provider === 'google' ? 'google' : 'microsoft'}
      defaultTo={composeDefaultTo}
    />
    {editingContact && (
      <CreateContactModal
        contactToEdit={contact}
        onClose={() => setEditingContact(false)}
        onSaved={(updatedC) => {
          setContact((prev: any) => ({ ...prev, ...updatedC }));
        }}
      />
    )}
    {showFollowUp && (
      <FollowUpModal
        onClose={() => setShowFollowUp(false)}
        linkedType="contact"
        linkedId={contact.id}
        linkedName={contact.name}
      />
    )}
    </>
  );
}
