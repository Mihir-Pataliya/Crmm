import { useState, useEffect } from 'react';
import { db, collection, query, onSnapshot, where, addDoc } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import { 
  Phone, PhoneIncoming, PhoneOutgoing, MessageSquare, 
  FileText, Clock, Send, ShieldAlert, Calendar, Video, CalendarClock
} from 'lucide-react';
import { useDialer } from '../contexts/DialerContext';

interface TimelineViewerProps {
  contactId: string;
  contactPhone: string;
  contactName: string;
  /** Extra phone numbers to match (e.g. all company lines). */
  extraPhones?: string[];
  /** Tasks linked by this id (defaults to contactId). */
  taskLinkId?: string;
}

// Build AU phone variations (+61 / 04xx / digits) for server-side pre-filtering.
function phoneVariations(raw: string | undefined | null): string[] {
  const cleanPhone = (raw || '').replace(/[^\d+]/g, '');
  const variations = [raw || '', cleanPhone];
  const digitsOnly = cleanPhone.replace(/\+/g, '');
  if (digitsOnly.length > 3) {
    if (digitsOnly.startsWith('61')) {
      variations.push('0' + digitsOnly.slice(2));
      variations.push('+' + digitsOnly);
      variations.push(digitsOnly);
    } else if (digitsOnly.startsWith('0')) {
      variations.push('+61' + digitsOnly.slice(1));
      variations.push('61' + digitsOnly.slice(1));
      variations.push(digitsOnly);
    }
  }
  return variations.filter(Boolean);
}

export default function TimelineViewer({ contactId, contactPhone, contactName, extraPhones, taskLinkId }: TimelineViewerProps) {
  const { user } = useAuth();
  const { isAdmin } = useRole();
  const { openDialer } = useDialer();
  
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedFilter, setFeedFilter] = useState<'all' | 'call' | 'sms' | 'note' | 'task'>('all');
  const feedItems = feedFilter === 'all' ? items : items.filter(i => i.type === feedFilter);
  
  // Note Composer State
  const [newNote, setNewNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  useEffect(() => {
    const extraList = extraPhones || [];
    if (!contactId && !contactPhone && extraList.length === 0 && !(taskLinkId)) {
      const timer = setTimeout(() => {
        setLoading(false);
      }, 0);
      return () => clearTimeout(timer);
    }

    const cleanPhone = (contactPhone || '').replace(/[^\d+]/g, '');

    // Phone variations across the primary + extra numbers (server-side prefilter)
    const uniqueVariations = [
      ...new Set([contactPhone, ...extraList].flatMap(phoneVariations)),
    ].slice(0, 30);
    const allClean = uniqueVariations
      .map(v => v.replace(/[^\d]/g, ''))
      .filter(d => d.length >= 8);
    const phoneMatches = (raw: string | undefined | null): boolean => {
      const p = (raw || '').replace(/[^\d]/g, '');
      if (!p || p.length < 8) return false;
      return allClean.some(c => p.endsWith(c.slice(-8)) || c.endsWith(p.slice(-8)));
    };

    // Data streams
    let calls: any[] = [];
    let sms: any[] = [];
    let activities: any[] = [];
    let taskItems: any[] = [];

    // Helper to merge and sort
    const mergeData = () => {
      const combined = [...calls, ...sms, ...activities, ...taskItems];
      combined.sort((a, b) => {
        const getMs = (ts: any) => {
          if (!ts) return 0;
          if (ts.seconds) return ts.seconds * 1000;
          if (typeof ts === 'number') return ts;
          return new Date(ts).getTime();
        };
        return getMs(b.timestamp) - getMs(a.timestamp);
      });
      setItems(combined);
      setLoading(false);
    };

    // 1. Fetch Calls
    const callConstraints: any[] = [where('phoneNumber', 'in', uniqueVariations)];
    if (!isAdmin && user?.uid) {
      callConstraints.push(where('userId', '==', user.uid));
    }

    const callsUnsub = uniqueVariations.length > 0
      ? onSnapshot(
          query(collection(db, 'call_logs'), ...callConstraints),
          (snap) => {
            const logs = snap.docs.map(d => ({ id: d.id, ...d.data(), type: 'call' }));
            calls = logs.filter(log => phoneMatches((log as any).phoneNumber));
            mergeData();
          },
          (err) => {
            console.warn('[TimelineViewer] call_logs query notice:', err);
            mergeData();
          }
        )
      : () => {};

    // 2. Fetch SMS
    const smsConstraints: any[] = [where('phoneNumber', 'in', uniqueVariations)];
    if (!isAdmin && user?.uid) {
      smsConstraints.push(where('userId', '==', user.uid));
    }

    const smsUnsub = uniqueVariations.length > 0
      ? onSnapshot(
          query(collection(db, 'messages'), ...smsConstraints),
          (snap) => {
            const msgs = snap.docs.map(d => ({ id: d.id, ...d.data(), type: 'sms' }));
            sms = msgs.filter(msg => phoneMatches((msg as any).phoneNumber));
            mergeData();
          },
          (err) => {
            console.warn('[TimelineViewer] messages query notice:', err);
            mergeData();
          }
        )
      : () => {};

    // 3. Fetch Notes/Activities (Server-side filtered by contactId)
    let activitiesUnsub = () => {};
    if (contactId) {
      activitiesUnsub = onSnapshot(
        query(collection(db, 'activities'), where('contactId', '==', contactId)), 
        (snap) => {
          activities = snap.docs.map(d => ({ id: d.id, ...d.data(), type: 'note' }));
          mergeData();
        }
      );
    }

    // 4. Fetch Follow-up Tasks linked to this record
    const linkId = taskLinkId || contactId;
    let tasksUnsub = () => {};
    if (linkId) {
      tasksUnsub = onSnapshot(
        query(collection(db, 'tasks'), where('linkedId', '==', linkId)),
        (snap) => {
          taskItems = snap.docs.map(d => ({
            id: d.id,
            ...d.data(),
            type: 'task',
            timestamp: (d.data() as any).createdAt || (d.data() as any).dueAt,
          }));
          mergeData();
        },
        () => mergeData()
      );
    }

    mergeData();

    return () => {
      callsUnsub();
      smsUnsub();
      activitiesUnsub();
      tasksUnsub();
    };
  }, [contactId, contactPhone, extraPhones, taskLinkId, user?.uid, isAdmin]);

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNote.trim() || !contactId || !user) return;
    
    setSavingNote(true);
    try {
      await addDoc(collection(db, 'activities'), {
        contactId,
        type: 'note',
        description: newNote.trim(),
        userId: user.uid,
        userName: user.displayName || user.email || 'Team Member',
        timestamp: new Date().toISOString()
      });
      setNewNote('');
    } catch (err) {
      console.error('Error saving note:', err);
      alert('Failed to save note');
    } finally {
      setSavingNote(false);
    }
  };

  const formatTime = (ts: any) => {
    if (!ts) return 'Unknown';
    if (ts.seconds) return new Date(ts.seconds * 1000).toLocaleString();
    return new Date(ts).toLocaleString();
  };

  if (loading) {
    return <div className="p-8 text-center text-gray-500 animate-pulse">Loading timeline...</div>;
  }

  return (
    <div className="flex flex-col h-full bg-gray-50/50">
      {/* Note Composer (contact timelines only) */}
      {contactId && (
        <div className="p-6 border-b border-gray-200 bg-white">
          <form onSubmit={handleSaveNote} className="space-y-3">
            <textarea
              value={newNote}
              onChange={(e) => setNewNote(e.target.value)}
              placeholder={`Log a manual note for ${contactName}...`}
              className="w-full h-20 p-3 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20 resize-none"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={!newNote.trim() || savingNote}
                className="flex items-center gap-2 px-6 py-2 bg-gray-900 disabled:bg-gray-200 text-white disabled:text-gray-400 text-sm font-bold rounded-xl hover:bg-black active:scale-95 transition-all shadow-sm"
              >
                <FileText size={16} />
                {savingNote ? 'Saving...' : 'Save Note'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Type filter chips */}
      <div className="px-6 pt-4 pb-1 flex gap-2 flex-wrap bg-white border-b border-gray-100">
        {([['all', 'All'], ['call', 'Calls'], ['sms', 'SMS'], ['note', 'Notes'], ['task', 'Follow-ups']] as const).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setFeedFilter(key)}
            className={`px-3 py-1 rounded-full text-[11px] font-bold transition-colors ${
              feedFilter === key
                ? 'bg-gray-900 text-white'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Feed */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {items.length === 0 ? (
          <div className="text-center p-8 text-gray-400">
            <ShieldAlert className="mx-auto h-8 w-8 text-gray-300 mb-2" />
            <p className="font-bold text-gray-700">No activity logged yet.</p>
            <p className="text-xs mt-1">Calls, SMS, follow-ups and notes will appear here automatically.</p>
          </div>
        ) : feedItems.length === 0 ? (
          <div className="text-center p-8 text-gray-400">
            <p className="font-bold text-gray-700">Nothing under this filter.</p>
            <p className="text-xs mt-1">Try another filter above.</p>
          </div>
        ) : (
          feedItems.map((item) => {
            // -- RENDER NOTE --
            if (item.type === 'note') {
              return (
                <div key={item.id} className="relative pl-10 group">
                  <div className="absolute left-3 top-2 w-px h-full bg-gray-200 group-last:hidden" />
                  <div className="absolute left-0 top-1 w-6 h-6 rounded-full bg-gray-800 text-white flex items-center justify-center border-4 border-white shadow-sm z-10">
                    <FileText size={10} />
                  </div>
                  <div className="bg-white border border-gray-100 rounded-xl p-4 shadow-sm hover:shadow-md transition-shadow">
                    <div className="flex justify-between items-start mb-2">
                      <p className="text-xs font-bold text-gray-900">
                        {item.userName || 'Team Member'} <span className="text-gray-400 font-normal">logged a note</span>
                      </p>
                      <span className="text-[10px] text-gray-400 font-mono">{formatTime(item.timestamp)}</span>
                    </div>
                    <p className="text-sm text-gray-700 whitespace-pre-wrap">{item.description}</p>
                  </div>
                </div>
              );
            }

            // -- RENDER CALL --
            if (item.type === 'call') {
              const isMissed = (item.direction || '').toLowerCase() === 'missed' || (item.notes || '').toLowerCase().includes('missed');
              const isInbound = item.direction === 'inbound';
              
              let bgColor = 'bg-blue-500';
              if (isMissed) bgColor = 'bg-red-500';
              else if (!isInbound) bgColor = 'bg-green-500';

              return (
                <div key={item.id} className="relative pl-10 group">
                  <div className="absolute left-3 top-2 w-px h-full bg-gray-200 group-last:hidden" />
                  <div className={`absolute left-0 top-1 w-6 h-6 rounded-full ${bgColor} text-white flex items-center justify-center border-4 border-white shadow-sm z-10`}>
                    {isInbound ? <PhoneIncoming size={10} /> : <PhoneOutgoing size={10} />}
                  </div>
                  <div className="bg-white border border-gray-100 rounded-xl p-4 shadow-sm hover:shadow-md transition-shadow">
                    <div className="flex justify-between items-start mb-2">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-bold text-gray-900">
                          {isMissed ? 'Missed Call' : isInbound ? 'Inbound Call' : 'Outbound Call'}
                        </p>
                        <button
                          onClick={() => openDialer(contactPhone, contactName, 'outbound')}
                          className="p-1 text-gray-400 hover:text-orange-500 hover:bg-orange-50 rounded"
                          title="Call back"
                        >
                          <Phone size={12} />
                        </button>
                      </div>
                      <span className="text-[10px] text-gray-400 font-mono flex items-center gap-1">
                        <Clock size={10} /> {formatTime(item.timestamp)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-gray-500 mb-2">
                      <span className="bg-gray-100 px-2 py-0.5 rounded-md font-mono">{item.duration || '00:00'}</span>
                      {item.userId && <span>Agent: {item.userId.substring(0,5)}</span>}
                    </div>
                    {item.notes && (
                      <p className="text-sm text-gray-700 bg-yellow-50/50 p-2 border border-yellow-100 rounded-lg">{item.notes}</p>
                    )}
                  </div>
                </div>
              );
            }

            // -- RENDER SMS --
            if (item.type === 'sms') {
              const isMe = item.direction === 'outbound';
              return (
                <div key={item.id} className="relative pl-10 group">
                  <div className="absolute left-3 top-2 w-px h-full bg-gray-200 group-last:hidden" />
                  <div className={`absolute left-0 top-1 w-6 h-6 rounded-full ${isMe ? 'bg-orange-500' : 'bg-indigo-500'} text-white flex items-center justify-center border-4 border-white shadow-sm z-10`}>
                    <MessageSquare size={10} />
                  </div>
                  <div className="bg-white border border-gray-100 rounded-xl p-4 shadow-sm hover:shadow-md transition-shadow">
                    <div className="flex justify-between items-start mb-2">
                      <p className="text-xs font-bold text-gray-900">
                        {isMe ? 'You sent an SMS' : `${contactName} replied via SMS`}
                      </p>
                      <span className="text-[10px] text-gray-400 font-mono">{formatTime(item.timestamp)}</span>
                    </div>
                    <p className="text-sm text-gray-800">{item.text}</p>
                  </div>
                </div>
              );
            }


            // -- RENDER MEETING --
            if (item.type === 'meeting') {
              const isTeams = item.provider === 'microsoft_teams';
              return (
                <div key={item.id} className="relative pl-10 group">
                  <div className="absolute left-3 top-2 w-px h-full bg-gray-200 group-last:hidden" />
                  <div className={`absolute left-0 top-1 w-6 h-6 rounded-full ${isTeams ? 'bg-[#5b5fc7]' : 'bg-gray-800'} text-white flex items-center justify-center border-4 border-white shadow-sm z-10`}>
                    {isTeams ? <Video size={10} /> : <Calendar size={10} />}
                  </div>
                  <div className="bg-white border border-gray-100 rounded-xl p-4 shadow-sm hover:shadow-md transition-shadow">
                    <div className="flex justify-between items-start mb-2">
                      <p className="text-xs font-bold text-gray-900">
                        {item.userName || 'Team Member'} <span className="text-gray-400 font-normal">scheduled a meeting</span>
                      </p>
                      <span className="text-[10px] text-gray-400 font-mono">{formatTime(item.timestamp)}</span>
                    </div>
                    <div className="mt-2">
                      <h4 className="font-bold text-sm text-gray-900">{item.subject}</h4>
                      <p className="text-xs text-gray-500 mt-1 flex items-center gap-1">
                        <Clock size={12} />
                        {new Date(item.startTime).toLocaleString()} ({item.duration} min)
                      </p>
                      {item.meetLink && (
                        <a 
                          href={item.meetLink} 
                          target="_blank" 
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 mt-3 px-3 py-1.5 bg-[#eef1fc] text-[#5b5fc7] text-xs font-bold rounded-lg hover:bg-[#d8dcf0] transition-colors"
                        >
                          <Video size={12} /> Join Microsoft Teams Meeting
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            }

            // -- RENDER FOLLOW-UP TASK --
            if (item.type === 'task') {
              const done = item.status === 'done';
              const due = item.dueAt ? new Date(item.dueAt).toLocaleString() : '';
              return (
                <div key={item.id} className="relative pl-10 group">
                  <div className="absolute left-3 top-2 w-px h-full bg-gray-200 group-last:hidden" />
                  <div className={`absolute left-0 top-1 w-6 h-6 rounded-full ${done ? 'bg-emerald-500' : 'bg-indigo-500'} text-white flex items-center justify-center border-4 border-white shadow-sm z-10`}>
                    <CalendarClock size={10} />
                  </div>
                  <div className="bg-white border border-gray-100 rounded-xl p-4 shadow-sm hover:shadow-md transition-shadow">
                    <div className="flex justify-between items-start mb-2">
                      <p className="text-xs font-bold text-gray-900">
                        {item.createdByName || 'Team Member'} <span className="text-gray-400 font-normal">{done ? 'completed a follow-up' : 'set a follow-up'}</span>
                      </p>
                      <span className="text-[10px] text-gray-400 font-mono">{formatTime(item.timestamp)}</span>
                    </div>
                    <p className="text-sm font-semibold text-gray-800">{item.title}</p>
                    <div className="flex items-center gap-2 mt-2 text-xs flex-wrap">
                      {due && (
                        <span className={`px-2 py-0.5 rounded-md font-bold ${done ? 'bg-gray-100 text-gray-500' : 'bg-indigo-50 text-indigo-700'}`}>
                          Due {due}
                        </span>
                      )}
                      <span className={`px-2 py-0.5 rounded-md font-bold ${done ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                        {done ? 'Done' : 'Open'}
                      </span>
                      {item.priority === 'high' && (
                        <span className="px-2 py-0.5 rounded-md font-bold bg-red-50 text-red-700">HIGH</span>
                      )}
                    </div>
                    {item.notes && (
                      <p className="text-sm text-gray-700 mt-2">{item.notes}</p>
                    )}
                  </div>
                </div>
              );
            }

            return null;
          })
        )}
      </div>
    </div>
  );
}
