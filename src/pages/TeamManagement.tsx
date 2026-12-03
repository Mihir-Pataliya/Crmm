import { useState, useEffect } from 'react';
import {
  Users, UserPlus, Crown, Briefcase, Headphones, Eye,
  Shield, MoreVertical, CheckCircle2, ChevronRight,
  XCircle, Search, Mail, Trash2, Edit2, AlertTriangle, Database, Server
} from 'lucide-react';
import { db, collection, onSnapshot, doc, updateDoc, deleteDoc, getDocs, query, limit } from '../lib/firebase';
import { useRole, type TeamMember, type UserRole } from '../contexts/RoleContext';
import { useAuth } from '../contexts/AuthContext';
import InviteEmployeeModal from '../components/InviteEmployeeModal';
import EditEmployeeModal from '../components/EditEmployeeModal';
import { toast } from '../lib/toast';

const ROLE_META: Record<UserRole, { label: string; icon: React.ElementType; color: string; bg: string }> = {
  admin:         { label: 'Admin',          icon: Crown,       color: 'text-orange-600',  bg: 'bg-orange-50 border-orange-200' },
  team_lead:     { label: 'Team Lead',      icon: Shield,      color: 'text-purple-600',  bg: 'bg-purple-50 border-purple-200' },
  sales_rep:     { label: 'Sales Rep',      icon: Briefcase,   color: 'text-blue-600',    bg: 'bg-blue-50 border-blue-200' },
  support_agent: { label: 'Support Agent',  icon: Headphones,  color: 'text-green-600',   bg: 'bg-green-50 border-green-200' },
  viewer:        { label: 'Viewer',         icon: Eye,         color: 'text-gray-600',    bg: 'bg-gray-50 border-gray-200' },
  it_admin:      { label: 'IT Admin',       icon: Server,      color: 'text-indigo-600',  bg: 'bg-indigo-50 border-indigo-200' },
  customer:      { label: 'Customer Portal', icon: UserPlus,   color: 'text-slate-600',   bg: 'bg-slate-50 border-slate-200' },
};

export default function TeamManagement() {
  const { user } = useAuth();
  const { isAdmin } = useRole();
  const [allMembers, setAllMembers] = useState<TeamMember[]>([]);
  const [showInvite, setShowInvite] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingMember, setEditingMember] = useState<TeamMember | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  // Live-subscribe to users collection
  useEffect(() => {
    const unsubscribe = onSnapshot(query(collection(db, 'users'), limit(100)), snap => {
      const members = snap.docs
        .filter((userDoc) => userDoc.data().role !== 'customer')
        .map(d => ({ uid: d.id, ...d.data() } as TeamMember));
      setAllMembers(members);
    });
    return () => unsubscribe();
  }, []);

  const filtered = allMembers.filter(m => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q) || m.role.includes(q);
  });


  const handleMigrateTelephony = async () => {
    if (!confirm('Run retroactive assignment for Call Logs and Messages?')) return;
    try {
      const logsSnap = await getDocs(collection(db, 'call_logs'));
      let logsCount = 0;
      
      const cleanPhone = (num: string) => {
        if (!num) return '';
        let part = num;
        if (part.includes('sip:')) part = part.split('sip:')[1];
        if (part.includes('@')) part = part.split('@')[0];
        return part.replace(/[^\d]/g, '');
      };

      const isMatchingNumber = (incoming: string, target: string) => {
        const c1 = cleanPhone(incoming);
        const c2 = cleanPhone(target);
        if (!c1 || !c2) return false;
        return c1 === c2 || (c1.length >= 9 && c2.length >= 9 && (c1.endsWith(c2) || c2.endsWith(c1)));
      };

      for (const d of logsSnap.docs) {
        const data = d.data();
        if (!data.userId) {
          const externalNo = data.phoneNumber || '';
          let matchUid = null;
          
          for (const member of allMembers) {
            if (isMatchingNumber(member.assignedNumber || '', externalNo) || isMatchingNumber(member.phoneExtension || '', externalNo)) {
              matchUid = member.uid;
              break;
            }
          }
          if (matchUid) {
            await updateDoc(doc(db, 'call_logs', d.id), { userId: matchUid });
            logsCount++;
          }
        }
      }

      const msgsSnap = await getDocs(collection(db, 'messages'));
      let msgsCount = 0;
      for (const d of msgsSnap.docs) {
        const data = d.data();
        if (!data.userId) {
          const number = data.direction === 'inbound' ? data.to : data.from;
          let matchUid = null;
          for (const member of allMembers) {
            if (isMatchingNumber(member.assignedNumber || '', number)) {
              matchUid = member.uid;
              break;
            }
          }
          if (matchUid) {
            await updateDoc(doc(db, 'messages', d.id), { userId: matchUid });
            msgsCount++;
          }
        }
      }

      toast.success(`Migration complete! Assigned ${logsCount} calls and ${msgsCount} messages.`);
    } catch (err: any) {
      toast.error(`Migration failed: ${err.message}`);
    }
  };

  const handleToggleStatus = async (member: TeamMember) => {
    try {
      const newStatus = member.status === 'active' ? 'inactive' : 'active';
      await updateDoc(doc(db, 'users', member.uid), { status: newStatus });
      toast.success(`${member.name} ${newStatus === 'active' ? 'reactivated' : 'deactivated'}`);
      setOpenMenuId(null);
    } catch {
      toast.error('Failed to update status');
    }
  };

  const handleDelete = async (member: TeamMember) => {
    if (!confirm(`Remove ${member.name} from the team? Their assigned data will remain.`)) return;
    try {
      await deleteDoc(doc(db, 'users', member.uid));
      toast.success(`${member.name} removed from team`);
      setOpenMenuId(null);
    } catch {
      toast.error('Failed to remove member');
    }
  };

  const stats = {
    total:   allMembers.length,
    active:  allMembers.filter(m => m.status === 'active').length,
    admins:  allMembers.filter(m => m.role === 'admin').length,
    reps:    allMembers.filter(m => m.role === 'sales_rep').length,
    support: allMembers.filter(m => m.role === 'support_agent').length,
  };

  if (!isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center h-96 space-y-4 text-center">
        <AlertTriangle size={48} className="text-amber-400" />
        <h2 className="text-xl font-bold text-gray-800">Admin Access Required</h2>
        <p className="text-sm text-gray-500 max-w-sm">
          Only administrators can manage team members. Contact your admin for access.
        </p>
      </div>
    );
  }

  return (
    <div className="h-[calc(100vh-58px)] overflow-y-auto custom-scrollbar" style={{ background: 'var(--color-bg)' }}>
      <div className="fade-up" style={{ padding: '28px 28px 40px', maxWidth: 1600, margin: '0 auto' }}>
      
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16, marginBottom: 28 }}>
        <div>
          <nav style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#94a3b8', marginBottom: 6 }}>
            <span style={{ fontWeight: 600 }}>CRM</span>
            <ChevronRight size={12} />
            <span style={{ color: '#f97316', fontWeight: 700 }}>Team Management</span>
          </nav>
          <h1 style={{ fontSize: 26, fontWeight: 900, color: '#0f172a', letterSpacing: '-0.04em', margin: 0, lineHeight: 1.1 }}>
            Team Portal
          </h1>
          <p style={{ color: '#64748b', fontSize: 13, marginTop: 5, fontWeight: 500 }}>
            Manage employees, roles, and access levels.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={handleMigrateTelephony}
            className="flex items-center gap-2 bg-gray-100 text-gray-700 px-4 py-2.5 rounded-xl font-bold text-sm hover:bg-gray-200 transition-all border border-gray-200 shadow-sm"
          >
            <Database size={16} />
            Migrate Telephony Data
          </button>
          <button
            onClick={() => setShowInvite(true)}
            className="flex items-center gap-2 bg-[var(--color-primary)] text-white px-5 py-2.5 rounded-xl font-bold text-sm hover:bg-orange-700 transition-all shadow-md shadow-orange-500/20"
          >
            <UserPlus size={16} />
            Invite Employee
          </button>
        </div>
      </div>

      {/* Stats Row */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-5 mb-6">
        {[
          { label: 'Total Members', value: stats.total,   color: 'text-gray-800',   bg: 'bg-white' },
          { label: 'Active',        value: stats.active,  color: 'text-green-600',  bg: 'bg-green-50/50' },
          { label: 'Admins',        value: stats.admins,  color: 'text-orange-600', bg: 'bg-orange-50/50' },
          { label: 'Sales Reps',    value: stats.reps,    color: 'text-blue-600',   bg: 'bg-blue-50/50' },
          { label: 'Support',       value: stats.support, color: 'text-teal-600',   bg: 'bg-teal-50/50' },
        ].map(s => (
          <div key={s.label} className={`${s.bg} rounded-2xl p-5 shadow-sm transition-all border border-transparent hover:shadow-md hover:border-indigo-50 group`}>
            <p className={`text-3xl font-black ${s.color}`}>{s.value}</p>
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mt-1">{s.label}</p>
          </div>
        ))}
      </div>

      {/* Search & Table */}
      <div className="bg-white rounded-2xl shadow-sm border border-transparent hover:border-indigo-50 transition-all">
        {/* Toolbar */}
        <div className="flex items-center gap-3 px-6 py-5 border-b border-gray-50">
          <div className="relative flex-1 max-w-xs">
            <Search size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search team members..."
              className="w-full pl-11 pr-4 py-2.5 bg-gray-50 border-none rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20"
            />
          </div>
          <span className="text-xs font-bold text-gray-400 bg-gray-50 px-3 py-1.5 rounded-lg ml-auto">
            {filtered.length} member{filtered.length !== 1 ? 's' : ''}
          </span>
        </div>

        {/* Table */}
        <div className="overflow-visible">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs font-bold text-gray-500 uppercase tracking-wider border-b border-gray-100">
                <th className="text-left px-5 py-3">Member</th>
                <th className="text-left px-5 py-3">Role</th>
                <th className="text-left px-5 py-3">Status</th>
                <th className="text-left px-5 py-3">Joined</th>
                <th className="text-right px-5 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-center py-16 text-gray-400 text-sm">
                    <Users size={32} className="mx-auto mb-3 text-gray-300" />
                    No team members yet. Invite your first employee!
                  </td>
                </tr>
              )}
              {filtered.map(member => {
                const roleMeta = ROLE_META[member.role] || ROLE_META['sales_rep'];
                const RoleIcon = roleMeta.icon;
                const isMe = member.uid === user?.uid;
                const initials = member.name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);

                return (
                  <tr key={member.uid} className={`hover:bg-gray-50/50 transition-colors group ${member.status === 'inactive' ? 'opacity-50' : ''}`}>
                    {/* Member */}
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-400 to-orange-600 text-white flex items-center justify-center font-bold text-xs flex-shrink-0 shadow-sm">
                          {initials}
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold text-gray-900 truncate flex items-center gap-1.5">
                            {member.name}
                            {isMe && <span className="text-[10px] text-orange-500 font-bold bg-orange-50 border border-orange-100 px-1.5 py-0.5 rounded-full">You</span>}
                          </p>
                          <p className="text-xs text-gray-500 truncate flex items-center gap-1">
                            <Mail size={10} />
                            {member.email}
                          </p>
                        </div>
                      </div>
                    </td>

                    {/* Role */}
                    <td className="px-5 py-4">
                      <span className={`inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full border ${roleMeta.bg} ${roleMeta.color}`}>
                        <RoleIcon size={11} />
                        {roleMeta.label}
                      </span>
                    </td>

                    {/* Status */}
                    <td className="px-5 py-4">
                      <span className={`inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full border ${
                        member.status === 'active'
                          ? 'text-green-700 bg-green-50 border-green-200'
                          : 'text-red-700 bg-red-50 border-red-200'
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${member.status === 'active' ? 'bg-green-500' : 'bg-red-500'}`} />
                        {member.status === 'active' ? 'Active' : 'Inactive'}
                      </span>
                    </td>

                    {/* Joined */}
                    <td className="px-5 py-4 text-xs text-gray-500">
                      {member.createdAt ? new Date(member.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                    </td>

                    {/* Actions */}
                    <td className="px-5 py-4 text-right">
                      {!isMe && (
                        <div className="relative inline-block">
                          <button
                            onClick={() => setOpenMenuId(openMenuId === member.uid ? null : member.uid)}
                            className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
                          >
                            <MoreVertical size={15} />
                          </button>
                          {openMenuId === member.uid && (
                            <div className="absolute right-0 top-8 bg-white border border-gray-200 rounded-xl shadow-xl z-20 py-1 w-44 animate-in fade-in zoom-in-95 duration-150">
                              <button
                                onClick={() => { setEditingMember(member); setOpenMenuId(null); }}
                                className="w-full flex items-center gap-2 px-3 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50 text-left"
                              >
                                <Edit2 size={12} /> Edit Settings & Role
                              </button>
                              <button
                                onClick={() => handleToggleStatus(member)}
                                className="w-full flex items-center gap-2 px-3 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50 text-left"
                              >
                                {member.status === 'active' ? <XCircle size={12} /> : <CheckCircle2 size={12} />}
                                {member.status === 'active' ? 'Deactivate' : 'Reactivate'}
                              </button>
                              <hr className="my-1 border-gray-100" />
                              <button
                                onClick={() => handleDelete(member)}
                                className="w-full flex items-center gap-2 px-3 py-2 text-xs font-bold text-red-600 hover:bg-red-50 text-left"
                              >
                                <Trash2 size={12} /> Remove Member
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {showInvite && (
        <InviteEmployeeModal onClose={() => setShowInvite(false)} />
      )}

      {editingMember && (
        <EditEmployeeModal member={editingMember} onClose={() => setEditingMember(null)} />
      )}

      {/* Close dropdown on outside click */}
      {openMenuId && (
        <div className="fixed inset-0 z-10" onClick={() => setOpenMenuId(null)} />
      )}
      </div>
    </div>
  );
}
