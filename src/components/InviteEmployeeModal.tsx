import { useState } from 'react';
import { X, UserPlus, Mail, User, Shield, Loader2, CheckCircle2, Copy, Phone } from 'lucide-react';
import {
  auth, sendPasswordResetEmail
} from '../lib/firebase';
import { useRole, type UserRole } from '../contexts/RoleContext';
import { toast } from '../lib/toast';
import { apiFetch } from '../lib/api';
import { getBackendUrl } from '../lib/backendUrl';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { TEAM_CONFIG } from '../config/teamConfig'; // used only for auto-fill UX

const ROLES: { value: UserRole; label: string; desc: string }[] = [
  { value: 'admin',         label: 'Admin / Manager',   desc: 'Full access — sees all data, manages team' },
  { value: 'it_admin',      label: 'IT Administrator',  desc: 'System configuration, integrations, and technical support' },
  { value: 'team_lead',     label: 'Team Lead',         desc: "Sees their team's data and performance" },
  { value: 'sales_rep',     label: 'Sales Rep',         desc: 'Sees only their own contacts, deals & calls' },
  { value: 'support_agent', label: 'Support Agent',     desc: 'Handles tickets and escalations assigned to them' },
  { value: 'viewer',        label: 'Viewer (Read-only)', desc: 'Reports and dashboards only — cannot edit' },
];



interface Props {
  onClose: () => void;
}

export default function InviteEmployeeModal({ onClose }: Props) {
  useEscapeKey(onClose);
  const { refreshRole } = useRole();

  const [name, setName]           = useState('');
  const [email, setEmail]         = useState('');
  const [role, setRole]           = useState<UserRole>('sales_rep');
  const [did, setDid]             = useState('');
  const [tempPassword, setTempPassword] = useState('');
  const [loading, setLoading]     = useState(false);
  const [done, setDone]           = useState(false);
  const [copiedPassword, setCopiedPassword] = useState(false);

  // TEAM_CONFIG used only for auto-fill UX on known team emails — not a gate

  const handleEmailChange = (val: string) => {
    setEmail(val);
    const config = TEAM_CONFIG[val.trim().toLowerCase()];
    if (config) {
      setRole(config.role);
      setDid(config.assignedNumber);
      if (!name) setName(config.name);
    }
  };

  const generatePassword = () => {
    const requiredSets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$'];
    const chars = requiredSets.join('');
    const bytes = new Uint32Array(16);
    crypto.getRandomValues(bytes);
    const required = requiredSets.map((set, index) => set[bytes[index] % set.length]);
    const rest = Array.from(bytes.slice(required.length), value => chars[value % chars.length]);
    const password = [...required, ...rest];
    for (let i = password.length - 1; i > 0; i--) {
      const j = bytes[i] % (i + 1);
      [password[i], password[j]] = [password[j], password[i]];
    }
    return password.join('');
  };

  const handleInvite = async () => {
    if (!name.trim() || !email.trim()) {
      toast.error('Please fill in name and email');
      return;
    }
    if (!email.includes('@') || !email.includes('.')) {
      toast.error('Please enter a valid email address');
      return;
    }

    const pwd = tempPassword || generatePassword();
    setLoading(true);

    try {
      const backendUrl = getBackendUrl();
      const res = await apiFetch(`${backendUrl}/api/admin/create-user`, {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          password: pwd,
          role,
          assignedNumber: did.trim() || null
        })
      });

      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.error || 'Failed to create user');
      }

      // Send password reset email via client SDK (does not require signed-in state)
      try {
        await sendPasswordResetEmail(auth, email.trim());
      } catch (resetErr) {
        console.warn('Could not send password reset email automatically:', resetErr);
      }

      setTempPassword(pwd);
      setDone(true);
      refreshRole();
      toast.success(`${name} invited! Password reset email sent.`);
    } catch (err) {
      const error = err as Error;
      setLoading(false);
      toast.error('Failed to invite employee: ' + (error.message || 'Unknown error'));
    } finally {
      setLoading(false);
    }
  };

  const handleCopyPassword = () => {
    navigator.clipboard.writeText(tempPassword);
    setCopiedPassword(true);
    setTimeout(() => setCopiedPassword(false), 2000);
  };



  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-200 max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div className="px-6 py-5 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-orange-50 to-white flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-500 text-white flex items-center justify-center shadow-md">
              <UserPlus size={20} />
            </div>
            <div>
              <h2 className="text-lg font-bold text-gray-900">Invite Employee</h2>
              <p className="text-xs text-gray-500">Add a new team member to UweGrow</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-100">
            <X size={20} />
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1">
          {!done ? (
            <div className="space-y-5">

              {/* Name */}
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Full Name</label>
                <div className="relative">
                  <User size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="text"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    placeholder="e.g. Carwyn H"
                    className="w-full pl-9 pr-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                    autoFocus
                  />
                </div>
              </div>

              {/* Email */}
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Work Email</label>
                <div className="relative">
                  <Mail size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="email"
                    value={email}
                    onChange={e => handleEmailChange(e.target.value)}
                    placeholder="carwyn@humefreight.com.au"
                    className="w-full pl-9 pr-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                  />
                </div>
              </div>

              {/* Role Selector */}
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">
                  <Shield size={11} className="inline mr-1" />Role & Permissions
                </label>
                <div className="space-y-2">
                  {ROLES.map(r => (
                    <label key={r.value} className={`flex items-start gap-3 p-3 rounded-xl border-2 cursor-pointer transition-all ${
                      role === r.value ? 'border-orange-400 bg-orange-50' : 'border-gray-200 hover:border-gray-300 bg-white'
                    }`}>
                      <input
                        type="radio"
                        name="role"
                        value={r.value}
                        checked={role === r.value}
                        onChange={() => setRole(r.value)}
                        className="mt-0.5 accent-orange-500"
                      />
                      <div>
                        <p className={`text-sm font-bold ${role === r.value ? 'text-orange-700' : 'text-gray-800'}`}>{r.label}</p>
                        <p className="text-xs text-gray-500 mt-0.5">{r.desc}</p>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              {/* ── Telephony Configuration ── */}
              <div className="border border-orange-100 bg-orange-50/40 rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Phone size={14} className="text-orange-500" />
                  <p className="text-xs font-bold text-gray-700 uppercase tracking-wide">Telephony Configuration</p>
                </div>

                <div>
                  <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wide">Direct Line / Assigned Phone</label>
                  <input
                    type="text"
                    value={did}
                    onChange={e => setDid(e.target.value)}
                    placeholder="+61482086541"
                    className="mt-1 w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                  />
                  <p className="text-[10px] text-gray-400 mt-1">
                    Used to map external inbound/outbound calls to this user.
                  </p>
                </div>
              </div>

              <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-700">
                <strong>How it works:</strong> We'll create an account for {name || 'this employee'} and send them a <strong>password reset email</strong> so they can set their own secure password.
              </div>

              <button
                onClick={handleInvite}
                disabled={loading || !name.trim() || !email.trim()}
                className="w-full flex items-center justify-center gap-2 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-3 rounded-xl text-sm transition-all shadow-md shadow-orange-500/20 active:scale-95"
              >
                {loading ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={16} />}
                {loading ? 'Creating account...' : `Invite ${name || 'Employee'}`}
              </button>
            </div>
          ) : (
            /* ── Success State ── */
            <div className="space-y-5 text-center">
              <div className="w-16 h-16 bg-green-50 rounded-full flex items-center justify-center mx-auto">
                <CheckCircle2 size={36} className="text-green-500" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-gray-900">{name} is invited! 🎉</h3>
                <p className="text-sm text-gray-500 mt-1">
                  A password reset link has been sent to <strong>{email}</strong>. They can set their own password and login immediately.
                </p>
                {did && (
                  <p className="text-xs text-orange-600 font-medium mt-2">
                    📞 Assigned to phone number: {did}
                  </p>
                )}
              </div>
              <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 text-left space-y-2">
                <p className="text-xs font-bold text-gray-500 uppercase tracking-wider">Temporary Password (backup)</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 text-sm font-mono text-gray-800 bg-white border border-gray-200 rounded-lg px-3 py-2 truncate">
                    {tempPassword}
                  </code>
                  <button
                    onClick={handleCopyPassword}
                    className="p-2 text-gray-500 hover:text-orange-600 hover:bg-orange-50 rounded-lg transition-colors"
                  >
                    {copiedPassword ? <CheckCircle2 size={15} className="text-green-500" /> : <Copy size={15} />}
                  </button>
                </div>
                <p className="text-[10px] text-gray-400">Share this only if the reset email doesn't arrive. They should change it after first login.</p>
              </div>
              <button
                onClick={onClose}
                className="w-full bg-orange-500 hover:bg-orange-600 text-white font-bold py-3 rounded-xl text-sm transition-all active:scale-95"
              >
                Done
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
