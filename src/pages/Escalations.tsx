import { useState, useEffect } from 'react';
import {
  AlertTriangle, CheckCircle2, Clock, Plus, ChevronDown, ChevronRight,
  Filter, Search, User, MessageSquare, ArrowUpRight,
  AlertCircle, Zap, Eye
} from 'lucide-react';
import {
  db, collection, query, where, onSnapshot,
  doc, updateDoc, limit
} from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import RaiseEscalationModal from '../components/RaiseEscalationModal';
import { toast } from '../lib/toast';

export type EscalationStatus = 'open' | 'in_review' | 'resolved';
export type EscalationUrgency = 'low' | 'medium' | 'high' | 'critical';

export interface Escalation {
  id: string;
  title: string;
  description: string;
  contactName?: string;
  dealTitle?: string;
  urgency: EscalationUrgency;
  status: EscalationStatus;
  raisedBy: string;
  raisedByName: string;
  assignedTo?: string;
  assignedToName?: string;
  createdAt: string;
  resolvedAt?: string;
  notes: Array<{ author: string; text: string; timestamp: string }>;
  userId: string;
}

const URGENCY_META: Record<EscalationUrgency, { label: string; color: string; bg: string; icon: React.ElementType }> = {
  low:      { label: 'Low',      color: 'text-gray-600',  bg: 'bg-gray-50 border-gray-200',   icon: Eye },
  medium:   { label: 'Medium',   color: 'text-blue-600',  bg: 'bg-blue-50 border-blue-200',   icon: AlertCircle },
  high:     { label: 'High',     color: 'text-orange-600',bg: 'bg-orange-50 border-orange-200',icon: AlertTriangle },
  critical: { label: 'Critical', color: 'text-red-600',   bg: 'bg-red-50 border-red-200',     icon: Zap },
};

const STATUS_META: Record<EscalationStatus, { label: string; color: string; bg: string }> = {
  open:      { label: 'Open',      color: 'text-red-700',    bg: 'bg-red-50 border-red-200' },
  in_review: { label: 'In Review', color: 'text-amber-700',  bg: 'bg-amber-50 border-amber-200' },
  resolved:  { label: 'Resolved',  color: 'text-green-700',  bg: 'bg-green-50 border-green-200' },
};

export default function Escalations() {
  const { user } = useAuth();
  const { isAdmin, isTeamLead, teamMembers, myTeamMemberIds } = useRole();
  const [escalations, setEscalations] = useState<Escalation[]>([]);
  const [showRaise, setShowRaise] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<EscalationStatus | 'all'>('all');
  const [urgencyFilter, setUrgencyFilter] = useState<EscalationUrgency | 'all'>('all');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  // Fetch escalations based on role
  useEffect(() => {
    if (!user) return;

    let q;
    if (isAdmin) {
      q = query(collection(db, 'escalations'), limit(100));
    } else {
      q = query(
        collection(db, 'escalations'),
        where('raisedBy', 'in', myTeamMemberIds.length > 0 ? myTeamMemberIds.slice(0, 10) : [user.uid]),
        limit(100)
      );
    }

    const unsub = onSnapshot(q, snap => {
      const fetched = snap.docs.map(d => ({ id: d.id, ...d.data() } as Escalation));
      // Sort in memory to bypass composite index requirements
      fetched.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      setEscalations(fetched);
    }, err => console.error("Escalations load error:", err));
    return () => unsub();
  }, [user, isAdmin, isTeamLead, myTeamMemberIds]);

  const filtered = escalations.filter(e => {
    const matchesSearch = !searchQuery.trim() ||
      e.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (e.contactName || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      e.raisedByName.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStatus  = statusFilter === 'all'  || e.status === statusFilter;
    const matchesUrgency = urgencyFilter === 'all' || e.urgency === urgencyFilter;
    return matchesSearch && matchesStatus && matchesUrgency;
  });

  const handleStatusChange = async (esc: Escalation, newStatus: EscalationStatus) => {
    try {
      await updateDoc(doc(db, 'escalations', esc.id), {
        status: newStatus,
        ...(newStatus === 'resolved' ? { resolvedAt: new Date().toISOString() } : {}),
      });
      toast.success(`Escalation marked as ${STATUS_META[newStatus].label}`);
    } catch {
      toast.error('Failed to update status');
    }
  };

  const handleAssign = async (esc: Escalation, assigneeUid: string) => {
    const member = teamMembers.find(m => m.uid === assigneeUid);
    try {
      await updateDoc(doc(db, 'escalations', esc.id), {
        assignedTo: assigneeUid,
        assignedToName: member?.name || assigneeUid,
        status: 'in_review',
      });
      toast.success(`Assigned to ${member?.name || assigneeUid}`);
    } catch {
      toast.error('Failed to assign');
    }
  };

  const handleAddNote = async (esc: Escalation) => {
    if (!noteText.trim()) return;
    setSavingNote(true);
    try {
      const newNote = {
        author: user?.displayName || user?.email || 'You',
        text: noteText.trim(),
        timestamp: new Date().toISOString(),
      };
      const updatedNotes = [...(esc.notes || []), newNote];
      await updateDoc(doc(db, 'escalations', esc.id), { notes: updatedNotes });
      setNoteText('');
    } catch {
      toast.error('Failed to add note');
    } finally {
      setSavingNote(false);
    }
  };

  const stats = {
    open:      escalations.filter(e => e.status === 'open').length,
    in_review: escalations.filter(e => e.status === 'in_review').length,
    resolved:  escalations.filter(e => e.status === 'resolved').length,
    critical:  escalations.filter(e => e.urgency === 'critical' && e.status !== 'resolved').length,
  };

  return (
    <div className="h-[calc(100vh-58px)] overflow-y-auto custom-scrollbar" style={{ background: 'var(--color-bg)' }}>
      <div className="fade-up" style={{ padding: '28px 28px 40px', maxWidth: 1600, margin: '0 auto' }}>
      
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16, marginBottom: 28 }}>
        <div>
          <nav style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#94a3b8', marginBottom: 6 }}>
            <span style={{ fontWeight: 600 }}>CRM</span>
            <ChevronRight size={12} />
            <span style={{ color: '#f97316', fontWeight: 700 }}>Escalations</span>
          </nav>
          <h1 style={{ fontSize: 26, fontWeight: 900, color: '#0f172a', letterSpacing: '-0.04em', margin: 0, lineHeight: 1.1 }}>
            Escalation Tracker
          </h1>
          <p style={{ color: '#64748b', fontSize: 13, marginTop: 5, fontWeight: 500 }}>
            Track, assign, and resolve escalated issues.
          </p>
        </div>
        <button
          onClick={() => setShowRaise(true)}
          className="flex items-center gap-2 bg-[var(--color-primary)] text-white px-5 py-2.5 rounded-xl font-bold text-sm hover:bg-orange-700 transition-all shadow-md shadow-orange-500/20"
        >
          <Plus size={16} />
          Raise Escalation
        </button>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-5 mb-6">
        {[
          { label: 'Open',       value: stats.open,      color: 'text-red-600',    bg: 'bg-red-50/50',    border: 'border-transparent hover:border-red-100' },
          { label: 'In Review',  value: stats.in_review, color: 'text-amber-600',  bg: 'bg-amber-50/50',  border: 'border-transparent hover:border-amber-100' },
          { label: 'Resolved',   value: stats.resolved,  color: 'text-green-600',  bg: 'bg-green-50/50',  border: 'border-transparent hover:border-green-100' },
          { label: 'Critical',   value: stats.critical,  color: 'text-red-700',    bg: 'bg-red-50',   border: 'border-red-100' },
        ].map(s => (
          <div key={s.label} className={`bg-white rounded-2xl p-5 shadow-sm transition-all border ${s.border} hover:shadow-md group`}>
            <p className={`text-3xl font-black ${s.color}`}>{s.value}</p>
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mt-1">{s.label}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl shadow-sm px-5 py-4 flex flex-wrap gap-4 items-center mb-6">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search escalations..."
            className="pl-8 pr-4 py-2.5 bg-gray-50 border-none rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20 w-60"
          />
        </div>
        <div className="flex items-center gap-3">
          <div className="h-8 w-px bg-gray-200 mx-1"></div>
          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value as any)}
            className="text-sm font-medium px-4 py-2.5 bg-gray-50 border-none rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500/20 text-gray-700 cursor-pointer"
          >
            <option value="all">All Statuses</option>
            <option value="open">Open</option>
            <option value="in_review">In Review</option>
            <option value="resolved">Resolved</option>
          </select>
          <select
            value={urgencyFilter}
            onChange={e => setUrgencyFilter(e.target.value as any)}
            className="text-sm font-medium px-4 py-2.5 bg-gray-50 border-none rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500/20 text-gray-700 cursor-pointer"
          >
            <option value="all">All Urgencies</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>
        <span className="text-xs font-bold text-gray-400 ml-auto bg-gray-50 px-3 py-1.5 rounded-lg">{filtered.length} escalation{filtered.length !== 1 ? 's' : ''}</span>
      </div>

      {/* Escalation List */}
      <div className="space-y-3">
        {filtered.length === 0 && (
          <div className="bg-white rounded-2xl border border-gray-200 p-16 text-center">
            <CheckCircle2 size={40} className="mx-auto mb-3 text-gray-300" />
            <p className="font-bold text-gray-600">No escalations found</p>
            <p className="text-xs text-gray-400 mt-1">All clear! Raise an escalation if something needs urgent attention.</p>
          </div>
        )}

        {filtered.map(esc => {
          const urgencyMeta = URGENCY_META[esc.urgency];
          const statusMeta  = STATUS_META[esc.status];
          const UrgencyIcon = urgencyMeta.icon;
          const isExpanded  = expanded === esc.id;

          return (
            <div key={esc.id} className={`bg-white rounded-2xl shadow-sm overflow-hidden transition-all border border-transparent hover:shadow-md ${
              esc.urgency === 'critical' && esc.status !== 'resolved' ? 'border-red-200 ring-2 ring-red-500/20' : 'hover:border-indigo-50'
            }`}>
              {/* Row Header */}
              <div
                className="flex items-start gap-4 p-5 cursor-pointer hover:bg-gray-50/50 transition-colors"
                onClick={() => setExpanded(isExpanded ? null : esc.id)}
              >
                {/* Urgency Icon */}
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 border ${urgencyMeta.bg}`}>
                  <UrgencyIcon size={16} className={urgencyMeta.color} />
                </div>

                {/* Content */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-bold text-gray-900 text-sm leading-tight">{esc.title}</p>
                      {esc.contactName && (
                        <p className="text-xs text-gray-500 mt-0.5 flex items-center gap-1">
                          <User size={10} />{esc.contactName}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <span className={`text-xs font-bold px-2.5 py-1 rounded-full border ${urgencyMeta.bg} ${urgencyMeta.color}`}>
                        {urgencyMeta.label}
                      </span>
                      <span className={`text-xs font-bold px-2.5 py-1 rounded-full border ${statusMeta.bg} ${statusMeta.color}`}>
                        {statusMeta.label}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 mt-2 text-[11px] text-gray-400">
                    <span className="flex items-center gap-1">
                      <User size={10} /> Raised by {esc.raisedByName}
                    </span>
                    {esc.assignedToName && (
                      <span className="flex items-center gap-1">
                        <ArrowUpRight size={10} /> Assigned to {esc.assignedToName}
                      </span>
                    )}
                    <span className="flex items-center gap-1">
                      <Clock size={10} /> {new Date(esc.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    {esc.notes?.length > 0 && (
                      <span className="flex items-center gap-1">
                        <MessageSquare size={10} /> {esc.notes.length} note{esc.notes.length !== 1 ? 's' : ''}
                      </span>
                    )}
                  </div>
                </div>

                <ChevronDown size={16} className={`text-gray-400 flex-shrink-0 mt-1 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
              </div>

              {/* Expanded Panel */}
              {isExpanded && (
                <div className="border-t border-gray-100 p-5 space-y-5 bg-gray-50/50">
                  {/* Description */}
                  {esc.description && (
                    <div className="bg-white rounded-xl border border-gray-200 p-4">
                      <p className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Description</p>
                      <p className="text-sm text-gray-700 leading-relaxed">{esc.description}</p>
                    </div>
                  )}

                  {/* Actions Row (admin/team lead) */}
                  {(isAdmin || isTeamLead) && (
                    <div className="flex flex-wrap gap-3">
                      {/* Status Change */}
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-bold text-gray-500">Status:</p>
                        <div className="flex gap-1">
                          {(Object.keys(STATUS_META) as EscalationStatus[]).map(s => (
                            <button
                              key={s}
                              onClick={() => handleStatusChange(esc, s)}
                              className={`text-xs font-bold px-3 py-1.5 rounded-lg border transition-all ${
                                esc.status === s
                                  ? `${STATUS_META[s].bg} ${STATUS_META[s].color} border-current`
                                  : 'text-gray-500 border-gray-200 hover:border-gray-300 bg-white'
                              }`}
                            >
                              {STATUS_META[s].label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Assign To */}
                      {teamMembers.length > 0 && (
                        <div className="flex items-center gap-2">
                          <p className="text-xs font-bold text-gray-500">Assign to:</p>
                          <select
                            value={esc.assignedTo || ''}
                            onChange={e => handleAssign(esc, e.target.value)}
                            className="text-xs px-3 py-1.5 bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                          >
                            <option value="">Unassigned</option>
                            {teamMembers.map(m => (
                              <option key={m.uid} value={m.uid}>{m.name}</option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Notes Timeline */}
                  {(esc.notes?.length > 0) && (
                    <div className="space-y-2">
                      <p className="text-xs font-bold text-gray-500 uppercase tracking-wider">Notes & Updates</p>
                      {esc.notes.map((note, i) => (
                        <div key={i} className="flex gap-3 items-start">
                          <div className="w-7 h-7 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center text-xs font-bold flex-shrink-0 mt-0.5">
                            {note.author.charAt(0).toUpperCase()}
                          </div>
                          <div className="bg-white rounded-xl border border-gray-200 px-4 py-3 flex-1">
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-xs font-bold text-gray-700">{note.author}</span>
                              <span className="text-[10px] text-gray-400">
                                {new Date(note.timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                              </span>
                            </div>
                            <p className="text-xs text-gray-600 leading-relaxed">{note.text}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Add Note */}
                  {esc.status !== 'resolved' && (
                    <div className="flex gap-3 items-end">
                      <textarea
                        value={noteText}
                        onChange={e => setNoteText(e.target.value)}
                        placeholder="Add an update or note..."
                        rows={2}
                        className="flex-1 text-xs px-3 py-2.5 bg-white border border-gray-200 rounded-xl resize-none focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                      />
                      <button
                        onClick={() => handleAddNote(esc)}
                        disabled={!noteText.trim() || savingNote}
                        className="px-4 py-2.5 bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold rounded-xl transition-all disabled:opacity-50 flex-shrink-0"
                      >
                        Add Note
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {showRaise && <RaiseEscalationModal onClose={() => setShowRaise(false)} />}
      </div>
    </div>
  );
}
