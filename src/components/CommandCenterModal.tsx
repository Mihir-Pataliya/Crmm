import { useState, useEffect } from 'react';
import { X, Phone, Mail, Truck, Loader2, ArrowRight } from 'lucide-react';
import { db, collection, query, where, getDocs, orderBy, limit } from '../lib/firebase';
import EmailThreadViewer from './EmailThreadViewer';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';

interface CommandCenterModalProps {
  entity: any;
  type: 'contact' | 'job' | 'call';
  onClose: () => void;
}

export default function CommandCenterModal({ entity, type, onClose }: CommandCenterModalProps) {
  const { user } = useAuth();
  const { isAdmin, isTeamLead, myTeamMemberIds } = useRole();
  
  const [jobs, setJobs] = useState<any[]>([]);
  const [calls, setCalls] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Derive stable contact details
  let contactName = '';
  let contactEmail = '';
  let contactPhone = '';

  if (type === 'contact') {
    contactName = entity.name || '';
    contactEmail = entity.email || '';
    contactPhone = entity.phone || '';
  } else if (type === 'job') {
    contactName = entity.shipper || entity.carrier || 'Unknown Contact';
    contactEmail = entity.shipperEmail || entity.carrierEmail || '';
    contactPhone = entity.shipperContact || entity.carrierContact || '';
  } else if (type === 'call') {
    contactName = entity.name || entity.from || entity.to || 'Unknown';
    contactPhone = entity.direction === 'inbound' ? entity.from : entity.to;
  }

  useEffect(() => {
    if (!user) return;
    
    const fetch360Data = async () => {
      setLoading(true);
      try {
        const cleanPhone = (contactPhone || '').replace(/[^\d]/g, '');

        // 1. Fetch Jobs
        let jobsQuery;
        if (isAdmin || isTeamLead) {
          jobsQuery = query(collection(db, 'freight_jobs'), orderBy('createdAt', 'desc'), limit(10));
        } else {
          jobsQuery = query(collection(db, 'freight_jobs'), where('assignedToId', '==', user.uid), limit(10));
        }
        
        const jSnap = await getDocs(jobsQuery);
        let relatedJobs = jSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
        
        // Client-side exact match on name/phone for jobs
        if (contactName || contactPhone) {
          relatedJobs = relatedJobs.filter(j => {
            const matchesName = contactName && (j.shipper?.includes(contactName) || j.carrier?.includes(contactName));
            const matchesPhone = contactPhone && cleanPhone && (j.shipperContact?.includes(cleanPhone) || j.carrierContact?.includes(cleanPhone));
            return matchesName || matchesPhone;
          });
        }

        // 2. Fetch Calls
        let callsQuery;
        if (isAdmin || isTeamLead) {
          callsQuery = query(collection(db, 'call_logs'), orderBy('timestamp', 'desc'), limit(50));
        } else {
          callsQuery = query(collection(db, 'call_logs'), where('userId', '==', user.uid), limit(50));
        }

        const cSnap = await getDocs(callsQuery);
        let relatedCalls = cSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));

        // Client-side filter matching phone
        if (cleanPhone) {
          relatedCalls = relatedCalls.filter(c => {
            const f = (c.from || '').replace(/[^\d]/g, '');
            const t = (c.to || '').replace(/[^\d]/g, '');
            return f.includes(cleanPhone) || t.includes(cleanPhone) || cleanPhone.includes(f) || cleanPhone.includes(t);
          });
        }

        setJobs(relatedJobs);
        setCalls(relatedCalls);
      } catch (err) {
        console.error('Failed to fetch 360 data:', err);
      } finally {
        setLoading(false);
      }
    };

    fetch360Data();
  }, [user, isAdmin, isTeamLead, myTeamMemberIds, contactName, contactPhone]);

  return (
    <>
      <div className="fixed inset-0 bg-gray-900/40 backdrop-blur-sm z-[100]" onClick={onClose} />
      <div className="fixed inset-4 md:inset-10 bg-gray-100 rounded-2xl shadow-2xl z-[110] flex flex-col overflow-hidden border border-gray-200">
        
        {/* Header */}
        <div className="bg-white px-6 py-4 border-b border-gray-200 flex justify-between items-center shrink-0">
          <div>
            <h2 className="text-xl font-black text-gray-900 flex items-center gap-2">
              <span className="bg-orange-100 text-orange-600 p-1.5 rounded-lg">
                {type === 'job' ? <Truck size={20} /> : type === 'contact' ? <Phone size={20} /> : <Mail size={20} />}
              </span>
              360° View: {contactName}
            </h2>
            <div className="flex gap-4 mt-1 text-sm text-gray-500">
              {contactPhone && <span>📞 {contactPhone}</span>}
              {contactEmail && <span>📧 {contactEmail}</span>}
            </div>
          </div>
          <button onClick={onClose} className="p-2 bg-gray-100 hover:bg-gray-200 rounded-full text-gray-600 transition-colors">
            <X size={20} />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 h-full">
            
            {/* Column 1: Freight Jobs & Calls */}
            <div className="lg:col-span-1 flex flex-col gap-6">
              
              {/* Jobs Widget */}
              <div className="bg-white rounded-xl border border-gray-200 shadow-sm flex flex-col h-[300px]">
                <div className="p-4 border-b border-gray-100 font-bold text-gray-800 flex items-center justify-between">
                  <span>Related Freight Jobs</span>
                  <span className="bg-gray-100 px-2 py-0.5 rounded text-xs text-gray-500">{jobs.length}</span>
                </div>
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {loading ? (
                    <div className="flex justify-center py-10"><Loader2 size={24} className="animate-spin text-gray-400" /></div>
                  ) : jobs.length === 0 ? (
                    <div className="text-center text-gray-400 py-10 text-sm">No related jobs found.</div>
                  ) : (
                    jobs.map(j => (
                      <div key={j.id} className="border border-gray-100 p-3 rounded-xl hover:bg-gray-50 cursor-pointer transition-colors">
                        <div className="flex justify-between items-start mb-2">
                          <span className="font-mono text-xs font-bold text-orange-600">{j.jobRef}</span>
                          <span className="text-[10px] uppercase font-bold text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">{j.status}</span>
                        </div>
                        <div className="text-xs text-gray-500 flex items-center gap-1">
                          <span className="truncate max-w-[100px]">{j.pickupAddress || 'Unknown'}</span>
                          <ArrowRight size={12} />
                          <span className="truncate max-w-[100px]">{j.deliveryAddress || 'Unknown'}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Call Logs Widget */}
              <div className="bg-white rounded-xl border border-gray-200 shadow-sm flex flex-col flex-1 min-h-[300px]">
                <div className="p-4 border-b border-gray-100 font-bold text-gray-800 flex items-center justify-between">
                  <span>Recent Call Logs</span>
                  <span className="bg-gray-100 px-2 py-0.5 rounded text-xs text-gray-500">{calls.length}</span>
                </div>
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {loading ? (
                     <div className="flex justify-center py-10"><Loader2 size={24} className="animate-spin text-gray-400" /></div>
                  ) : calls.length === 0 ? (
                    <div className="text-center text-gray-400 py-10 text-sm">No recent calls found.</div>
                  ) : (
                    calls.map(c => (
                      <div key={c.id} className="border border-gray-100 p-3 rounded-xl flex justify-between items-center hover:bg-gray-50">
                        <div>
                          <p className="text-sm font-bold capitalize text-gray-800">
                            {c.direction} Call
                          </p>
                          <p className="text-xs text-gray-500">
                            {c.timestamp ? new Date(c.timestamp.toDate ? c.timestamp.toDate() : c.timestamp).toLocaleString() : 'Unknown date'}
                          </p>
                        </div>
                        <span className={`text-[10px] font-bold px-2 py-1 rounded-full uppercase tracking-wider ${
                          c.status === 'completed' ? 'bg-green-100 text-green-700' : 
                          c.status === 'missed' ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-700'
                        }`}>
                          {c.status}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

            </div>

            {/* Column 2: Email Threads */}
            <div className="lg:col-span-2 flex flex-col">
              {contactEmail ? (
                <div className="flex-1 h-full">
                  <EmailThreadViewer contactEmail={contactEmail} contactName={contactName} />
                </div>
              ) : (
                <div className="flex-1 bg-white rounded-xl border border-gray-200 flex flex-col items-center justify-center text-center p-10 h-full">
                  <Mail size={48} className="text-gray-200 mb-4" />
                  <h3 className="font-bold text-gray-800 text-lg">No Email Address Provided</h3>
                  <p className="text-gray-500 text-sm max-w-sm mt-2">
                    Update the contact record with an email address to view their Outlook email thread history here.
                  </p>
                </div>
              )}
            </div>

          </div>
        </div>
      </div>
    </>
  );
}
