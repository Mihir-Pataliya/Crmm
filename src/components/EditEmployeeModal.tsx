import { useState } from 'react';
import { X, User as UserIcon, Phone, Shield, Loader2, CheckCircle2 } from 'lucide-react';
import { db, updateDoc, doc } from '../lib/firebase';
import { useRole, type UserRole, type TeamMember } from '../contexts/RoleContext';
import { toast } from '../lib/toast';

const ROLES: { value: UserRole; label: string; desc: string }[] = [
  { value: 'admin',         label: 'Admin / Manager',   desc: 'Full access — sees all data, manages team' },
  { value: 'it_admin',      label: 'IT Administrator',  desc: 'System configuration, integrations, and technical support' },
  { value: 'team_lead',     label: 'Team Lead',         desc: "Sees their team's data and performance" },
  { value: 'sales_rep',     label: 'Sales Rep',         desc: 'Sees only their own contacts, deals & calls' },
  { value: 'support_agent', label: 'Support Agent',     desc: 'Handles tickets and escalations assigned to them' },
  { value: 'viewer',        label: 'Viewer (Read-only)', desc: 'Reports and dashboards only — cannot edit' },
];

interface Props {
  member: TeamMember;
  onClose: () => void;
}

export default function EditEmployeeModal({ member, onClose }: Props) {
  const { refreshRole } = useRole();

  const [role, setRole] = useState<UserRole>(member.role);
  const [assignedNumber, setAssignedNumber] = useState(member.assignedNumber || '');
  
  const [loading, setLoading] = useState(false);

  const handleSave = async () => {
    setLoading(true);
    try {
      await updateDoc(doc(db, 'users', member.uid), {
        role,
        assignedNumber: assignedNumber.trim()
      });

      toast.success(`${member.name}'s settings updated successfully.`);
      refreshRole();
      onClose();
    } catch (err: any) {
      toast.error('Failed to update employee: ' + (err.message || 'Unknown error'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="px-6 py-5 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-orange-50 to-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-500 text-white flex items-center justify-center shadow-md">
              <UserIcon size={20} />
            </div>
            <div>
              <h2 className="text-lg font-bold text-gray-900">Edit Settings</h2>
              <p className="text-xs text-gray-500">{member.name}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-100">
            <X size={20} />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Role Selector */}
          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">
              <Shield size={11} className="inline mr-1" />Role & Permissions
            </label>
            <select
              value={role}
              onChange={e => setRole(e.target.value as UserRole)}
              className="w-full pl-3 pr-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20 bg-white"
            >
              {ROLES.map(r => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </select>
          </div>

          {/* Telephony Settings */}
          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">
              <Phone size={11} className="inline mr-1" />Telephony Settings
            </label>
            
            <div className="space-y-3 p-4 bg-gray-50 border border-gray-200 rounded-xl">
              <div>
                <label className="block text-xs text-gray-600 mb-1">Direct Line (DID) / Assigned Number</label>
                <input
                  type="text"
                  value={assignedNumber}
                  onChange={e => setAssignedNumber(e.target.value)}
                  placeholder="e.g. +61482086541"
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                />
                <p className="text-[10px] text-gray-500 mt-1">Used to map external inbound/outbound calls to this user.</p>
              </div>
            </div>
          </div>

          <button
            onClick={handleSave}
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white font-bold py-3 rounded-xl text-sm transition-all shadow-md shadow-orange-500/20 active:scale-[0.98]"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
            {loading ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>
    </div>
  );
}
