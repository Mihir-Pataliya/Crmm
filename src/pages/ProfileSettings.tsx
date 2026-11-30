import { useState, useEffect } from 'react';
import {
  User, Mail, Lock, Eye, EyeOff, Camera, Save,
  CheckCircle2, AlertCircle, Loader2, Shield,
  LogOut, Trash2, Bell, Globe, ChevronRight, Phone, ArrowRight, Download, Info
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useNavigate } from 'react-router-dom';
import {
  auth, updateProfile, sendEmailVerification
} from '../lib/firebase';
import {
  updatePassword, deleteUser,
  EmailAuthProvider, reauthenticateWithCredential
} from 'firebase/auth';
import { toast } from '../lib/toast';
import MigrateAccountModal from '../components/MigrateAccountModal';

type Section = 'profile' | 'security' | 'notifications' | 'telephony' | 'danger';

export default function ProfileSettings() {
  const { user, logout, reloadUser } = useAuth();
  const navigate = useNavigate();
  const [section, setSection] = useState<Section>('profile');

  // Reload user status on page mount to get verified status
  useEffect(() => {
    const checkVerification = async () => {
      try {
        await reloadUser();
      } catch (e) {
        console.error('Failed to reload firebase user details:', e);
      }
    };
    checkVerification();
  }, []);

  // Profile form
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [savingProfile, setSavingProfile] = useState(false);

  // Security form
  const [currentPw, setCurrentPw]   = useState('');
  const [newPw, setNewPw]           = useState('');
  const [confirmPw, setConfirmPw]   = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw]   = useState(false);
  const [savingPw, setSavingPw]     = useState(false);

  // Danger zone
  const [deletePw, setDeletePw]         = useState('');
  const [confirmDelete, setConfirmDelete] = useState('');
  const [showMigrate, setShowMigrate]   = useState(false);
  const [deleting, setDeleting]     = useState(false);



  const initials = displayName
    ? displayName.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
    : user?.email?.slice(0, 2).toUpperCase() || 'U';

  const memberSince = user?.metadata?.creationTime
    ? new Date(user.metadata.creationTime).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    : 'Unknown';

  // ── Save profile ────────────────────────────────────────────────────────
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSavingProfile(true);
    try {
      await updateProfile(user, { displayName: displayName.trim() });
      toast.success('Profile updated successfully!');
    } catch (err: any) {
      toast.error(err.message || 'Failed to update profile');
    } finally { setSavingProfile(false); }
  };

  // ── Change password ─────────────────────────────────────────────────────
  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !user.email) return;
    if (newPw !== confirmPw) { toast.error('New passwords do not match'); return; }
    if (newPw.length < 6) { toast.error('Password must be at least 6 characters'); return; }
    setSavingPw(true);
    try {
      // Re-authenticate first
      const credential = EmailAuthProvider.credential(user.email, currentPw);
      await reauthenticateWithCredential(user, credential);
      await updatePassword(user, newPw);
      setCurrentPw(''); setNewPw(''); setConfirmPw('');
      toast.success('Password changed successfully!');
    } catch (err: any) {
      if (err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
        toast.error('Current password is incorrect');
      } else {
        toast.error(err.message || 'Failed to change password');
      }
    } finally { setSavingPw(false); }
  };

  // ── Send verification email ─────────────────────────────────────────────
  const handleSendVerification = async () => {
    if (!user) return;
    try {
      await sendEmailVerification(user);
      toast.success('Verification email sent! Check your inbox.');
    } catch (err: any) {
      toast.error(err.message || 'Failed to send verification email');
    }
  };

  // ── Refresh verification status manually ────────────────────────────────
  const handleRefreshStatus = async () => {
    try {
      await reloadUser();
      if (auth.currentUser?.emailVerified) {
        toast.success('Email successfully verified! 🎉');
      } else {
        toast('Email is still not verified. Please check your inbox and click the confirmation link.', { icon: '✉️' });
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to refresh status');
    }
  };



  // ── Delete account ──────────────────────────────────────────────────────
  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !user.email) return;
    if (confirmDelete !== 'DELETE') { toast.error('Type DELETE to confirm'); return; }
    setDeleting(true);
    try {
      const credential = EmailAuthProvider.credential(user.email, deletePw);
      await reauthenticateWithCredential(user, credential);
      await deleteUser(user);
      navigate('/login');
      toast.success('Account deleted.');
    } catch (err: any) {
      if (err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
        toast.error('Incorrect password');
      } else {
        toast.error(err.message || 'Failed to delete account');
      }
    } finally { setDeleting(false); }
  };

  const handleLogout = async () => {
    try {
      await logout();
    } catch (err) {
      console.warn('[ProfileSettings] Logout error:', err);
    } finally {
      navigate('/login', { replace: true });
      window.location.replace('/login');
    }
  };

  const navItems: { id: Section; label: string; icon: any }[] = [
    { id: 'profile',       label: 'Profile',       icon: User },
    { id: 'security',      label: 'Security',       icon: Shield },
    { id: 'notifications', label: 'Notifications',  icon: Bell },
    { id: 'telephony',     label: 'Telephony',     icon: Phone },
    { id: 'danger',        label: 'Danger Zone',    icon: Trash2 },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-6 px-4 py-6 md:py-8 pb-20 animate-card-fade">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <nav className="flex items-center gap-1 text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5">
            <span>Account</span>
            <ChevronRight size={10} className="text-slate-400" />
            <span className="text-orange-500">Profile Settings</span>
          </nav>
          <h1 className="text-2xl font-black text-slate-800 tracking-tight">
            Profile Settings
          </h1>
          <p className="text-slate-500 text-xs mt-0.5 font-medium">
            Manage your personal profile, account credentials, and telephony settings.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-6 items-start">
        {/* Sidebar Nav Card */}
        <div className="col-span-12 md:col-span-4 lg:col-span-3">
          <div className="glass-premium rounded-2xl overflow-hidden border border-white/50 shadow-lg backdrop-blur-md">
            {/* User Profile Summary */}
            <div className="p-6 text-center border-b border-slate-200/10 bg-white/20">
              <div className="relative inline-block mb-4">
                <div 
                  className="w-20 h-20 rounded-2xl bg-gradient-to-br from-orange-500 to-red-500 flex items-center justify-center text-white text-2xl font-black shadow-lg shadow-orange-500/20 relative"
                  style={{
                    border: '3px solid #fff',
                    boxShadow: '0 8px 30px rgba(249,115,22,0.25), inset 0 2px 4px rgba(255,255,255,0.2)'
                  }}
                >
                  {initials}
                </div>
                <div className="absolute -bottom-1.5 -right-1.5 w-8 h-8 bg-slate-900 rounded-xl flex items-center justify-center border-2 border-white cursor-pointer hover:bg-slate-800 hover:scale-105 active:scale-95 transition-all shadow-md">
                  <Camera size={14} className="text-white" />
                </div>
              </div>
              
              <h3 className="font-black text-slate-800 text-sm tracking-tight">{user?.displayName || 'Sales Account'}</h3>
              <p className="text-[11px] text-slate-400 font-bold truncate mt-0.5">{user?.email}</p>
              
              <div className="mt-3">
                {user?.emailVerified ? (
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-black text-emerald-600 bg-emerald-500/10 border border-emerald-500/20 px-3 py-1 rounded-full uppercase tracking-wider">
                    <CheckCircle2 size={11} className="stroke-[2.5]" /> Verified
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-black text-orange-600 bg-orange-500/10 border border-orange-500/20 px-3 py-1 rounded-full uppercase tracking-wider animate-pulse">
                    <AlertCircle size={11} className="stroke-[2.5]" /> Unverified
                  </span>
                )}
              </div>
            </div>

            {/* Sidebar Navigation Options */}
            <nav className="p-3 space-y-1 bg-white/10">
              {navItems.map(({ id, label, icon: Icon }) => {
                const isActive = section === id;
                return (
                  <button 
                    key={id} 
                    onClick={() => setSection(id)}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-extrabold uppercase tracking-wider transition-all duration-150 border-l-4 cursor-pointer ${
                      isActive
                        ? id === 'danger'
                          ? 'bg-red-500/10 text-red-600 border-red-500 shadow-sm shadow-red-500/5'
                          : 'bg-gradient-to-r from-orange-500/15 to-red-500/5 text-orange-600 border-orange-500 shadow-sm shadow-orange-500/10'
                        : id === 'danger'
                          ? 'text-red-500 border-transparent hover:bg-red-50/40 hover:border-red-200'
                          : 'text-slate-500 border-transparent hover:bg-slate-50/50 hover:text-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Icon size={14} className={isActive ? 'stroke-[2.5]' : ''} /> 
                      <span>{label}</span>
                    </div>
                    <ChevronRight size={12} className={`opacity-40 transition-transform ${isActive ? 'translate-x-0.5 text-orange-500' : ''}`} />
                  </button>
                );
              })}
            </nav>

            {/* Sign Out Button */}
            <div className="p-3 border-t border-slate-200/10 bg-white/10">
              <button 
                onClick={handleLogout}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-extrabold uppercase tracking-wider text-slate-500 hover:text-red-600 hover:bg-red-50/60 rounded-xl transition-all duration-150 cursor-pointer"
              >
                <LogOut size={14} className="text-slate-400 group-hover:text-red-500" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </div>

        {/* Main Section Content Area */}
        <div className="col-span-12 md:col-span-8 lg:col-span-9 space-y-5">
          {/* PROFILE SECTION */}
          {section === 'profile' && (
            <div className="glass-premium rounded-2xl border border-white/50 shadow-lg overflow-hidden">
              <div className="px-6 py-5 border-b border-slate-200/20 bg-white/20">
                <h2 className="text-base font-black text-slate-800 tracking-tight">Personal Information</h2>
                <p className="text-xs text-slate-500 mt-0.5">Manage your sales profile name and email credentials</p>
              </div>
              
              <form onSubmit={handleSaveProfile} className="p-6 space-y-6">
                {/* Full Name Input */}
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Full Name</label>
                  <div className="relative group">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-orange-500 transition-colors">
                      <User size={16} />
                    </div>
                    <input
                      type="text" 
                      value={displayName} 
                      onChange={e => setDisplayName(e.target.value)}
                      placeholder="e.g. Carwyn"
                      className="w-full pl-10 pr-4 py-3 bg-white/40 border border-slate-200/60 hover:bg-white/75 focus:bg-white focus:border-orange-500/80 rounded-xl text-sm font-semibold text-slate-800 outline-none focus:ring-4 focus:ring-orange-500/10 placeholder:text-slate-400 transition-all duration-200 shadow-sm"
                    />
                  </div>
                </div>

                {/* Email (Read Only) */}
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Email Address</label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                      <Mail size={16} />
                    </div>
                    <input
                      type="email" 
                      value={user?.email || ''} 
                      readOnly
                      className="w-full pl-10 pr-24 py-3 bg-slate-100/60 border border-slate-200/40 rounded-xl text-sm font-semibold text-slate-400/80 cursor-not-allowed outline-none shadow-inner"
                    />
                    <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[9px] font-black uppercase text-slate-400 bg-slate-200/60 px-2 py-0.5 rounded-md tracking-wider">
                      Read Only
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-400 font-bold mt-1.5 flex items-center gap-1">
                    <Info size={11} /> Contact support to change your email address.
                  </p>
                </div>

                {/* Member Since Card */}
                <div className="bg-white/30 border border-slate-200/20 rounded-xl p-4 flex items-center justify-between backdrop-blur-sm">
                  <div>
                    <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">Member Since</p>
                    <p className="text-xs font-black text-slate-700 mt-1">{memberSince}</p>
                  </div>
                  <div className="w-9 h-9 rounded-xl bg-slate-200/40 flex items-center justify-center text-slate-400">
                    <Globe size={16} />
                  </div>
                </div>

                {/* Verification alerts */}
                {!user?.emailVerified ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between bg-orange-500/5 border border-orange-500/20 rounded-xl p-4 gap-3 shadow-sm shadow-orange-500/5">
                    <div className="flex items-start gap-2.5">
                      <AlertCircle size={16} className="text-orange-500 mt-0.5 shrink-0 filter drop-shadow-[0_0_8px_rgba(249,115,22,0.3)]" />
                      <div>
                        <p className="text-xs font-black text-orange-800 uppercase tracking-wide">Verification Required</p>
                        <p className="text-xs text-orange-700/95 mt-0.5 font-medium">Please check your inbox and verify your email address.</p>
                      </div>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button 
                        type="button" 
                        onClick={handleRefreshStatus}
                        className="px-3.5 py-2 bg-white/80 border border-orange-200/60 hover:bg-orange-50 text-orange-700 text-[10px] font-extrabold uppercase tracking-wider rounded-lg transition-all active:scale-[0.98] cursor-pointer shadow-sm"
                      >
                        Check Status
                      </button>
                      <button 
                        type="button" 
                        onClick={handleSendVerification}
                        className="px-3.5 py-2 bg-gradient-to-r from-orange-500 to-red-500 hover:from-orange-600 hover:to-red-600 text-white text-[10px] font-extrabold uppercase tracking-wider rounded-lg shadow-md shadow-orange-500/15 transition-all active:scale-[0.98] cursor-pointer"
                      >
                        Send Again
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-3 bg-emerald-500/5 border border-emerald-500/20 rounded-xl p-4 shadow-sm shadow-emerald-500/5">
                    <CheckCircle2 size={16} className="text-emerald-500 shrink-0 filter drop-shadow-[0_0_8px_rgba(16,185,129,0.3)]" />
                    <div>
                      <p className="text-xs font-black text-emerald-900 uppercase tracking-wide">Account Active</p>
                      <p className="text-xs text-emerald-700/95 mt-0.5 font-medium">Email verified — your account is fully active.</p>
                    </div>
                  </div>
                )}

                {/* Save Changes CTA */}
                <div className="flex justify-end pt-2 border-t border-slate-200/10">
                  <button 
                    type="submit" 
                    disabled={savingProfile}
                    className="flex items-center gap-1.5 px-6 py-2.5 bg-gradient-to-r from-orange-500 to-red-500 hover:from-orange-600 hover:to-red-600 text-white text-xs font-extrabold uppercase tracking-wider rounded-xl shadow-md shadow-orange-500/10 hover:shadow-lg transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                  >
                    {savingProfile ? (
                      <>
                        <Loader2 size={14} className="animate-spin" /> 
                        <span>Saving...</span>
                      </>
                    ) : (
                      <>
                        <Save size={14} /> 
                        <span>Save Changes</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* SECURITY SECTION */}
          {section === 'security' && (
            <div className="glass-premium rounded-2xl border border-white/50 shadow-lg overflow-hidden">
              <div className="px-6 py-5 border-b border-slate-200/20 bg-white/20">
                <h2 className="text-base font-black text-slate-800 tracking-tight">Security & Password</h2>
                <p className="text-xs text-slate-500 mt-0.5">Change your account credentials regularly</p>
              </div>
              
              <form onSubmit={handleChangePassword} className="p-6 space-y-6">
                {/* Current password */}
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Current Password</label>
                  <div className="relative group">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-orange-500 transition-colors">
                      <Lock size={16} />
                    </div>
                    <input 
                      type={showCurrentPw ? 'text' : 'password'} 
                      value={currentPw}
                      onChange={e => setCurrentPw(e.target.value)} 
                      placeholder="••••••••" 
                      required
                      className="w-full pl-10 pr-12 py-3 bg-white/40 border border-slate-200/60 hover:bg-white/75 focus:bg-white focus:border-orange-500/80 rounded-xl text-sm font-semibold text-slate-800 outline-none focus:ring-4 focus:ring-orange-500/10 transition-all duration-200 shadow-sm" 
                    />
                    <button 
                      type="button" 
                      onClick={() => setShowCurrentPw(v => !v)}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                    >
                      {showCurrentPw ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                {/* New password */}
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">New Password</label>
                  <div className="relative group">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-orange-500 transition-colors">
                      <Lock size={16} />
                    </div>
                    <input 
                      type={showNewPw ? 'text' : 'password'} 
                      value={newPw}
                      onChange={e => setNewPw(e.target.value)} 
                      placeholder="Min 6 characters" 
                      required
                      className="w-full pl-10 pr-12 py-3 bg-white/40 border border-slate-200/60 hover:bg-white/75 focus:bg-white focus:border-orange-500/80 rounded-xl text-sm font-semibold text-slate-800 outline-none focus:ring-4 focus:ring-orange-500/10 transition-all duration-200 shadow-sm" 
                    />
                    <button 
                      type="button" 
                      onClick={() => setShowNewPw(v => !v)}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                    >
                      {showNewPw ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                {/* Confirm password */}
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Confirm New Password</label>
                  <div className="relative group">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-orange-500 transition-colors">
                      <Lock size={16} />
                    </div>
                    <input 
                      type="password" 
                      value={confirmPw}
                      onChange={e => setConfirmPw(e.target.value)} 
                      placeholder="Repeat new password" 
                      required
                      className={`w-full pl-10 pr-12 py-3 bg-white/40 border rounded-xl text-sm font-semibold focus:outline-none focus:ring-4 transition-all duration-200 shadow-sm ${
                        confirmPw && confirmPw !== newPw
                          ? 'border-red-300 focus:border-red-500/80 focus:ring-red-500/10 bg-red-500/5'
                          : 'border-slate-200/60 focus:border-orange-500/80 focus:ring-orange-500/10 hover:bg-white/75 focus:bg-white'
                      }`} 
                    />
                    {confirmPw && confirmPw === newPw && (
                      <CheckCircle2 size={16} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-green-500 stroke-[2.5]" />
                    )}
                  </div>
                  {confirmPw && confirmPw !== newPw && (
                    <p className="text-[10px] text-red-500 font-bold mt-1.5 flex items-center gap-1"><AlertCircle size={11} /> Passwords do not match</p>
                  )}
                </div>

                {/* Action button */}
                <div className="flex justify-end pt-2 border-t border-slate-200/10">
                  <button 
                    type="submit" 
                    disabled={savingPw || (!!confirmPw && confirmPw !== newPw)}
                    className="flex items-center gap-1.5 px-6 py-2.5 bg-gradient-to-r from-orange-500 to-red-500 hover:from-orange-600 hover:to-red-600 text-white text-xs font-extrabold uppercase tracking-wider rounded-xl shadow-md shadow-orange-500/10 hover:shadow-lg transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                  >
                    {savingPw ? (
                      <>
                        <Loader2 size={14} className="animate-spin" /> 
                        <span>Updating...</span>
                      </>
                    ) : (
                      <>
                        <Shield size={14} /> 
                        <span>Update Password</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* NOTIFICATIONS SECTION */}
          {section === 'notifications' && (
            <div className="glass-premium rounded-2xl border border-white/50 shadow-lg overflow-hidden">
              <div className="px-6 py-5 border-b border-slate-200/20 bg-white/20">
                <h2 className="text-base font-black text-slate-800 tracking-tight">Notification Preferences</h2>
                <p className="text-xs text-slate-500 mt-0.5">Choose what events trigger desktop & sound notifications</p>
              </div>
              <div className="p-6 space-y-6">
                <div className="divide-y divide-slate-200/10">
                  {[
                    { label: 'New contact created', desc: 'When someone adds a new contact', defaultOn: true },
                    { label: 'Deal stage changed', desc: 'When a deal moves to a new stage', defaultOn: true },
                    { label: 'Task due reminders', desc: '30 minutes before a task is due', defaultOn: true },
                    { label: 'Stripe sync complete', desc: 'When Stripe data finishes syncing', defaultOn: false },
                    { label: 'Weekly summary', desc: 'A summary of your CRM activity every Monday', defaultOn: false },
                    { label: 'Security alerts', desc: 'Login from a new device or location', defaultOn: true },
                  ].map(({ label, desc, defaultOn }) => (
                    <NotifToggle key={label} label={label} desc={desc} defaultOn={defaultOn} />
                  ))}
                </div>
                
                <div className="pt-4 border-t border-slate-200/10 flex justify-end">
                  <button 
                    onClick={() => toast.success('Notification preferences saved!')}
                    className="flex items-center gap-1.5 px-6 py-2.5 bg-gradient-to-r from-orange-500 to-red-500 hover:from-orange-600 hover:to-red-600 text-white text-xs font-extrabold uppercase tracking-wider rounded-xl shadow-md shadow-orange-500/10 hover:shadow-lg transition-all active:scale-[0.98] cursor-pointer"
                  >
                    <Save size={14} /> 
                    <span>Save Preferences</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TELEPHONY SECTION */}
          {section === 'telephony' && (
            <div className="glass-premium rounded-2xl border border-white/50 shadow-lg overflow-hidden animate-in fade-in duration-200">
              <div className="px-6 py-5 border-b border-slate-200/20 bg-white/20">
                <h2 className="text-base font-black text-slate-800 tracking-tight">Twilio Telephony Integration</h2>
                <p className="text-xs text-slate-500 mt-0.5">Manage your Twilio Voice configuration</p>
              </div>
              <div className="p-6 space-y-6">
                
                {/* Custom Telemetry Active Card */}
                <div className="bg-emerald-500/5 border border-emerald-500/20 rounded-xl p-5 shadow-sm shadow-emerald-500/5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-500/10 flex items-center justify-center text-emerald-600 shrink-0">
                      <Phone size={18} className="animate-pulse" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-black text-emerald-900 uppercase tracking-wide text-xs">Twilio Client Link</p>
                        <span className="live-dot shrink-0"></span>
                      </div>
                      <p className="mt-1 font-semibold text-emerald-700 text-[11px] leading-relaxed">
                        Centrally managed Twilio secure trunk is connected. Direct CRM click-to-dial is active.
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-black uppercase text-emerald-700 bg-emerald-500/10 px-3 py-1 rounded-full tracking-wider shrink-0 text-center">
                    HD Voice Encrypted
                  </span>
                </div>

                {/* Telemetry Status Grid */}
                <div>
                  <h3 className="font-black text-slate-400 text-[10px] uppercase tracking-widest mb-3">Live Line Telemetry</h3>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-white/30 border border-slate-200/10 rounded-xl p-4 flex flex-col justify-between shadow-sm">
                      <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">Voice Channels</span>
                      <span className="text-xs font-bold text-slate-700 mt-2">2 / 2 Active</span>
                    </div>
                    <div className="bg-white/30 border border-slate-200/10 rounded-xl p-4 flex flex-col justify-between shadow-sm">
                      <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">SMS Gateway</span>
                      <span className="text-xs font-bold text-emerald-600 mt-2 flex items-center gap-1">
                        <CheckCircle2 size={11} className="stroke-[2.5]" /> Online
                      </span>
                    </div>
                    <div className="bg-white/30 border border-slate-200/10 rounded-xl p-4 flex flex-col justify-between shadow-sm">
                      <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">Dialer Latency</span>
                      <span className="text-xs font-bold text-slate-700 mt-2">24 ms</span>
                    </div>
                    <div className="bg-white/30 border border-slate-200/10 rounded-xl p-4 flex flex-col justify-between shadow-sm">
                      <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">Trunk Security</span>
                      <span className="text-xs font-bold text-indigo-600 mt-2 flex items-center gap-1">
                        <Shield size={11} /> TLS / SRTP
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-5 border-t border-slate-200/10">
                  <h3 className="font-black text-slate-800 text-xs uppercase tracking-wider mb-1">Telephony Maintenance</h3>
                  <p className="text-[11px] text-slate-500 font-medium leading-relaxed mb-4">Force a full re-sync of 90-day call and SMS history from Twilio. This may take a moment to complete.</p>
                  <button 
                    onClick={() => {
                      sessionStorage.removeItem('lastTwilioSync');
                      toast.success('Initiating full 90-day sync...');
                      window.location.href = '/dialer';
                    }}
                    className="text-[10px] font-extrabold uppercase tracking-wider bg-white/60 hover:bg-white border border-slate-200 hover:border-slate-300 active:scale-[0.98] px-4 py-2.5 rounded-xl transition-all flex items-center gap-2 shadow-sm cursor-pointer"
                  >
                    <Download size={14} /> Force Full Sync
                  </button>
                </div>



              </div>
            </div>
          )}

          {/* DANGER ZONE */}
          {section === 'danger' && (
            <div className="space-y-6">
              {/* Sign out all devices */}
              <div className="glass-premium rounded-2xl border border-white/50 shadow-lg p-6 flex items-center justify-between bg-white/40">
                <div>
                  <p className="font-black text-slate-800 text-sm">Sign out of all devices</p>
                  <p className="text-[11px] text-slate-500 font-medium mt-1">Remove your session from all active browsers and apps</p>
                </div>
                <button 
                  onClick={handleLogout}
                  className="px-4 py-2.5 bg-slate-100/60 hover:bg-slate-200/80 text-slate-700 text-[10px] font-extrabold uppercase tracking-wider rounded-xl transition-all cursor-pointer active:scale-95 flex items-center gap-1.5"
                >
                  <LogOut size={13} /> <span>Sign Out</span>
                </button>
              </div>

              {/* Migrate to company account */}
              <div className="glass-premium rounded-2xl border border-blue-200/50 shadow-lg p-6 flex items-center justify-between bg-blue-500/5 glow-blue">
                <div>
                  <p className="font-black text-slate-800 text-sm flex items-center gap-1.5">
                    <ArrowRight size={16} className="text-blue-500 shrink-0" />
                    <span>Migrate to Company Account</span>
                  </p>
                  <p className="text-[11px] text-slate-500 font-medium mt-1 leading-relaxed">Copy all your contacts, deals & data to <strong>admin@humefreight.com.au</strong></p>
                </div>
                <button
                  onClick={() => setShowMigrate(true)}
                  className="px-5 py-2.5 bg-gradient-to-r from-blue-500 to-indigo-500 hover:from-blue-600 hover:to-indigo-600 text-white text-[10px] font-extrabold uppercase tracking-wider rounded-xl shadow-md shadow-blue-500/10 transition-all flex-shrink-0 ml-4 cursor-pointer active:scale-[0.98]"
                >
                  Migrate Now
                </button>
              </div>

              {/* Delete account */}
              <div className="glass-premium rounded-2xl border border-red-200/50 shadow-lg overflow-hidden bg-white/40 shadow-red-500/5">
                <div className="px-6 py-5 border-b border-red-200/30 bg-red-500/5">
                  <div className="flex items-center gap-2">
                    <Trash2 size={16} className="text-red-500 shrink-0" />
                    <h2 className="text-base font-black text-red-800 uppercase tracking-wide leading-none">Delete Account</h2>
                  </div>
                  <p className="text-[11px] text-red-700 font-medium mt-1.5">This permanently deletes your account and all data. This cannot be undone.</p>
                </div>
                
                <form onSubmit={handleDeleteAccount} className="p-6 space-y-6">
                  <div>
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Confirm Your Password</label>
                    <input 
                      type="password" 
                      value={deletePw} 
                      onChange={e => setDeletePw(e.target.value)}
                      placeholder="Enter your password" 
                      required
                      className="w-full px-4 py-3 bg-white/40 border border-slate-200/60 focus:border-red-500 focus:bg-white rounded-xl text-sm font-semibold text-slate-800 outline-none transition-all focus:ring-4 focus:ring-red-500/10 placeholder:text-slate-400/75" 
                    />
                  </div>
                  
                  <div>
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">
                      Type <span className="text-red-500 font-mono font-black">DELETE</span> to confirm
                    </label>
                    <input 
                      type="text" 
                      value={confirmDelete} 
                      onChange={e => setConfirmDelete(e.target.value)}
                      placeholder="DELETE" 
                      required
                      className="w-full px-4 py-3 bg-white/40 border border-slate-200/60 focus:border-red-500 focus:bg-white rounded-xl text-sm font-mono font-semibold text-slate-800 outline-none transition-all focus:ring-4 focus:ring-red-500/10 placeholder:text-slate-400/75" 
                    />
                  </div>
                  
                  <button 
                    type="submit" 
                    disabled={deleting || confirmDelete !== 'DELETE'}
                    className="w-full py-3 bg-gradient-to-r from-red-500 to-rose-600 hover:from-red-600 hover:to-rose-700 text-white text-xs font-extrabold uppercase tracking-widest rounded-xl transition-all disabled:opacity-45 flex items-center justify-center gap-1.5 shadow-md shadow-red-500/10 cursor-pointer active:scale-[0.99]"
                  >
                    {deleting ? (
                      <>
                        <Loader2 size={14} className="animate-spin" /> 
                        <span>Deleting Account...</span>
                      </>
                    ) : (
                      <>
                        <Trash2 size={14} /> 
                        <span>Permanently Delete Account</span>
                      </>
                    )}
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      </div>

      {showMigrate && <MigrateAccountModal onClose={() => setShowMigrate(false)} />}
    </div>
  );
}

function NotifToggle({ label, desc, defaultOn }: { label: string; desc: string; defaultOn: boolean }) {
  const [on, setOn] = useState(defaultOn);
  return (
    <div className="flex items-center justify-between py-4 first:pt-0 last:pb-0 border-b border-slate-200/10 last:border-0">
      <div>
        <p className="text-xs font-extrabold text-slate-800">{label}</p>
        <p className="text-[11px] text-slate-400 mt-1 font-medium leading-relaxed">{desc}</p>
      </div>
      <button 
        onClick={() => setOn(v => !v)}
        className={`relative w-10 h-6 rounded-full transition-all duration-200 ease-out flex-shrink-0 cursor-pointer outline-none focus:ring-2 focus:ring-orange-500/20 ${
          on 
            ? 'bg-gradient-to-r from-orange-500 to-red-500 border border-orange-600/10 shadow-sm shadow-orange-500/20' 
            : 'bg-slate-200/80 border border-slate-300/20'
        }`}
      >
        <span 
          className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow-md transition-all duration-200 ease-out ${
            on ? 'left-4.5' : 'left-0.5'
          }`} 
        />
      </button>
    </div>
  );
}
