import { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import { Link, useNavigate } from 'react-router-dom';
import {
  Zap, Mail, Lock, Eye, EyeOff, Loader2,
  AlertCircle, CheckCircle2, User, ArrowRight, Building2, Phone, Truck
} from 'lucide-react';

type Mode = 'login' | 'signup';

const COMPANY_DOMAIN = 'humefreight.com.au';
const COMPANY_DOMAINS = ['humefreight.com.au', 'uwegrow.com.au'];

function getDomainStatus(email: string): 'empty' | 'valid' | 'invalid' {
  const trimmed = email.trim();
  if (!trimmed.includes('@')) return 'empty';
  const parts = trimmed.split('@');
  if (!parts[1] || parts[1].length < 3) return 'invalid';
  return 'valid';
}

export default function Login() {
  const { user, loading: authLoading, loginWithEmail, signupWithEmail } = useAuth();
  const { role, loading: roleLoading } = useRole();
  const navigate = useNavigate();

  const [mode, setMode]         = useState<Mode>('login');
  const [name, setName]         = useState('');
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [showPw, setShowPw]     = useState(false);
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState('');
  const [success, setSuccess]   = useState('');

  // Automatically redirect if already authenticated
  useEffect(() => {
    if (!authLoading && !roleLoading && user && role !== 'customer') navigate('/', { replace: true });
  }, [user, role, authLoading, roleLoading, navigate]);

  const domainStatus = getDomainStatus(email);

  const switchMode = (m: Mode) => {
    setMode(m);
    setError('');
    setSuccess('');
    setPassword('');
    setConfirmPw('');
  };

  // ── LOGIN ──────────────────────────────────────────────────────────────────
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }
    setError(''); setLoading(true);
    try {
      await loginWithEmail(cleanEmail, password);
      navigate('/', { replace: true });
    } catch (err: any) {
      console.error('[Login] Login error:', err);
      setError(friendlyError(err?.code || err?.message || 'unknown'));
    } finally { setLoading(false); }
  };

  // ── SIGN UP ────────────────────────────────────────────────────────────────
  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    const domain = cleanEmail.split('@')[1];
    if (!COMPANY_DOMAINS.includes(domain) && cleanEmail !== 'vishwakarmaankur128@gmail.com') {
      setError(`Sign up is restricted to verified company email addresses (@${COMPANY_DOMAINS.join(', @')}).`);
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPw) {
      setError('Passwords do not match.');
      return;
    }
    setError(''); setLoading(true);
    try {
      await signupWithEmail(email, password, name);
      setSuccess('Account created! Check your email to verify your address, then sign in.');
      setMode('login');
      setPassword(''); setConfirmPw('');
    } catch (err: any) {
      setError(friendlyError(err.code));
    } finally { setLoading(false); }
  };

  return (
    <div className="min-h-screen bg-[#0a0a0f] flex">

      {/* ── Left Panel — Branding ── */}
      <div className="hidden lg:flex lg:w-5/12 xl:w-1/2 relative flex-col items-center justify-center p-12 overflow-hidden">
        {/* Animated background */}
        <div className="absolute inset-0">
          <div className="absolute inset-0 bg-gradient-to-br from-orange-600/20 via-transparent to-indigo-600/10" />
          <div className="absolute top-1/4 left-1/4 w-72 h-72 bg-orange-500/15 rounded-full blur-3xl animate-pulse" style={{ animationDuration: '4s' }} />
          <div className="absolute bottom-1/3 right-1/4 w-56 h-56 bg-indigo-500/10 rounded-full blur-3xl animate-pulse" style={{ animationDuration: '6s' }} />
          <div className="absolute top-1/2 left-1/2 w-40 h-40 bg-orange-400/10 rounded-full blur-2xl animate-pulse" style={{ animationDuration: '5s' }} />
          {/* Grid pattern */}
          <div className="absolute inset-0 opacity-[0.03]"
            style={{ backgroundImage: 'linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)', backgroundSize: '40px 40px' }} />
        </div>

        <div className="relative z-10 max-w-sm text-center">
          {/* Logo */}
          <div className="inline-flex items-center gap-3 mb-10">
            <img src="/logo.png" alt="UweGrow Logo" className="w-14 h-14 object-contain rounded-2xl shadow-2xl shadow-orange-500/20" />
            <div className="text-left">
              <p className="text-2xl font-black text-white tracking-tight">UweGrow</p>
              <p className="text-xs text-orange-400/80 font-medium tracking-widest uppercase">Freight Platform</p>
            </div>
          </div>

          <h1 className="text-4xl font-black text-white mb-4 leading-tight">
            Your team's<br />
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-orange-400 to-orange-300">command centre</span>
          </h1>
          <p className="text-gray-400 text-base leading-relaxed mb-10">
            Contacts, calls, freight jobs, and real-time quoting — all in one place.
          </p>

          {/* Feature pills */}
          {[
            { icon: <Phone size={18} />, label: 'Twilio Telephony' },
            { icon: <Mail size={18} />, label: 'Email & Mailbox' },
            { icon: <Truck size={18} />, label: 'Live Freight Quoting' },
          ].map(f => (
            <div key={f.label} className="flex items-center gap-3 mb-3 text-left">
              <div className="w-9 h-9 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-white flex-shrink-0">
                {f.icon}
              </div>
              <span className="text-sm font-medium text-white/90">{f.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* ── Right Panel — Auth Form ── */}
      <div className="flex-1 flex items-center justify-center p-6 lg:p-12">
        <div className="w-full max-w-md">

          {/* Mobile logo */}
          <div className="flex lg:hidden items-center gap-2 justify-center mb-8">
            <img src="/logo.png" alt="UweGrow Logo" className="w-10 h-10 object-contain rounded-xl shadow-lg shadow-orange-500/20" />
            <span className="text-xl font-black text-white">UweGrow</span>
          </div>

          {/* Tab switcher */}
          <div className="flex bg-white/5 border border-white/10 rounded-2xl p-1 mb-8">
            {(['login', 'signup'] as Mode[]).map(m => (
              <button
                key={m}
                onClick={() => switchMode(m)}
                className={`flex-1 py-2.5 rounded-xl text-sm font-bold transition-all duration-200 ${
                  mode === m
                    ? 'bg-orange-500 text-white shadow-lg shadow-orange-500/30'
                    : 'text-gray-400 hover:text-gray-200'
                }`}
              >
                {m === 'login' ? 'Sign In' : 'Create Account'}
              </button>
            ))}
          </div>

          <div className="bg-white/[0.04] backdrop-blur-xl border border-white/10 rounded-3xl p-8 shadow-2xl">

            {/* Title */}
            <div className="mb-7">
              <h2 className="text-2xl font-black text-white">
                {mode === 'login' ? 'Welcome back 👋' : 'Join your team 🚀'}
              </h2>
              <p className="text-gray-500 text-sm mt-1">
                {mode === 'login'
                  ? 'Sign in to your Hume Freight workspace'
                  : 'Create your account with your company email'}
              </p>
            </div>

            {/* Success banner */}
            {success && (
              <div className="flex items-start gap-3 bg-green-500/10 border border-green-500/30 text-green-400 text-sm rounded-2xl px-4 py-3 mb-5">
                <CheckCircle2 size={16} className="flex-shrink-0 mt-0.5" />
                {success}
              </div>
            )}

            {/* Error banner */}
            {error && (
              <div className="flex items-start gap-3 bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-2xl px-4 py-3 mb-5">
                <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />
                {error}
              </div>
            )}

            <form onSubmit={mode === 'login' ? handleLogin : handleSignup} className="space-y-4">

              {/* Full name — signup only */}
              {mode === 'signup' && (
                <div>
                  <label className="block text-[11px] font-bold text-gray-400 mb-1.5 uppercase tracking-widest">Full Name</label>
                  <div className="relative">
                    <User size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500" />
                    <input
                      type="text"
                      value={name}
                      onChange={e => setName(e.target.value)}
                      placeholder="e.g. John Smith"
                      required
                      className="w-full pl-11 pr-4 py-3.5 bg-white/5 border border-white/10 rounded-xl text-white placeholder-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/50 focus:border-orange-500/50 transition-all"
                    />
                  </div>
                </div>
              )}

              {/* Email */}
              <div>
                <label className="block text-[11px] font-bold text-gray-400 mb-1.5 uppercase tracking-widest">Email Address</label>
                <div className="relative">
                  <Mail size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500" />
                  <input
                    type="email"
                    value={email}
                    onChange={e => { setEmail(e.target.value); setError(''); }}
                    placeholder={`you@${COMPANY_DOMAIN}`}
                    required
                    className={`w-full pl-11 pr-12 py-3.5 bg-white/5 border rounded-xl text-white placeholder-gray-600 text-sm focus:outline-none focus:ring-2 transition-all ${
                      domainStatus === 'invalid'
                        ? 'border-red-500/50 focus:ring-red-500/30'
                        : domainStatus === 'valid'
                        ? 'border-green-500/40 focus:ring-green-500/30'
                        : 'border-white/10 focus:ring-orange-500/50 focus:border-orange-500/50'
                    }`}
                  />
                  {/* Domain indicator */}
                  <div className="absolute right-3.5 top-1/2 -translate-y-1/2">
                    {domainStatus === 'valid' && <CheckCircle2 size={16} className="text-green-400" />}
                    {domainStatus === 'invalid' && <AlertCircle size={16} className="text-red-400" />}
                  </div>
                </div>

                {/* Domain validation message */}
                {domainStatus === 'invalid' && (
                  <div className="flex items-center gap-2 mt-2 px-3 py-2 bg-red-500/10 border border-red-500/20 rounded-xl">
                    <Building2 size={12} className="text-red-400 flex-shrink-0" />
                    <p className="text-[11px] text-red-400">
                      Only <strong>@{COMPANY_DOMAIN}</strong> email addresses are accepted.
                    </p>
                  </div>
                )}
                {domainStatus === 'valid' && (
                  <p className="text-[11px] text-green-400 mt-1.5 ml-1 flex items-center gap-1">
                    <CheckCircle2 size={11} /> Company email verified ✓
                  </p>
                )}
              </div>

              {/* Password */}
              <div>
                <label className="block text-[11px] font-bold text-gray-400 mb-1.5 uppercase tracking-widest">Password</label>
                <div className="relative">
                  <Lock size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500" />
                  <input
                    type={showPw ? 'text' : 'password'}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder={mode === 'signup' ? 'Min 8 characters' : '••••••••'}
                    required
                    className="w-full pl-11 pr-11 py-3.5 bg-white/5 border border-white/10 rounded-xl text-white placeholder-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/50 focus:border-orange-500/50 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw(v => !v)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-300 transition-colors"
                  >
                    {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {/* Password strength indicator for signup */}
                {mode === 'signup' && password && (
                  <div className="flex gap-1 mt-2">
                    {[...Array(4)].map((_, i) => (
                      <div
                        key={i}
                        className={`flex-1 h-1 rounded-full transition-all duration-300 ${
                          i < getStrength(password)
                            ? ['bg-red-500', 'bg-orange-500', 'bg-yellow-500', 'bg-green-500'][getStrength(password) - 1]
                            : 'bg-white/10'
                        }`}
                      />
                    ))}
                    <span className="text-[10px] text-gray-500 ml-1 self-center">
                      {['', 'Weak', 'Fair', 'Good', 'Strong'][getStrength(password)]}
                    </span>
                  </div>
                )}
              </div>

              {/* Confirm password — signup only */}
              {mode === 'signup' && (
                <div>
                  <label className="block text-[11px] font-bold text-gray-400 mb-1.5 uppercase tracking-widest">Confirm Password</label>
                  <div className="relative">
                    <Lock size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500" />
                    <input
                      type={showPw ? 'text' : 'password'}
                      value={confirmPw}
                      onChange={e => setConfirmPw(e.target.value)}
                      placeholder="Repeat password"
                      required
                      className={`w-full pl-11 pr-4 py-3.5 bg-white/5 border rounded-xl text-white placeholder-gray-600 text-sm focus:outline-none focus:ring-2 transition-all ${
                        confirmPw && confirmPw !== password
                          ? 'border-red-500/50 focus:ring-red-500/30'
                          : confirmPw && confirmPw === password
                          ? 'border-green-500/40 focus:ring-green-500/30'
                          : 'border-white/10 focus:ring-orange-500/50 focus:border-orange-500/50'
                      }`}
                    />
                    {confirmPw && confirmPw === password && (
                      <CheckCircle2 size={16} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-green-400" />
                    )}
                  </div>
                </div>
              )}

              {/* Submit */}
              <button
                type="submit"
                disabled={loading || domainStatus === 'invalid'}
                className="w-full py-4 bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white font-black rounded-xl transition-all shadow-xl shadow-orange-500/30 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 active:scale-[0.98] text-sm mt-2"
              >
                {loading
                  ? <><Loader2 size={18} className="animate-spin" /> {mode === 'login' ? 'Signing in...' : 'Creating account...'}</>
                  : <>{mode === 'login' ? 'Sign In' : 'Create Account'} <ArrowRight size={16} /></>
                }
              </button>
            </form>

            {/* Company domain notice */}
            <div className="mt-6 flex items-start gap-2.5 p-3.5 bg-orange-500/8 border border-orange-500/20 rounded-xl">
              <Building2 size={15} className="text-orange-400 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold text-orange-300">Company Access Only</p>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  This CRM is private. Only <strong className="text-gray-400">@{COMPANY_DOMAIN}</strong> email addresses can access the system.
                </p>
              </div>
            </div>
            <p className="mt-5 text-center text-xs text-gray-500">
              Customer?{' '}
              <Link to="/customer/login" className="font-bold text-orange-400 hover:text-orange-300">
                Sign in to the Customer Portal
              </Link>
            </p>
          </div>

          <p className="text-center text-[11px] text-gray-600 mt-6">
            © {new Date().getFullYear()} Hume Freight · Private CRM System
          </p>
        </div>
      </div>
    </div>
  );
}

function getStrength(pw: string): number {
  let s = 0;
  if (pw.length >= 8)  s++;
  if (pw.length >= 12) s++;
  if (/[A-Z]/.test(pw) && /[0-9]/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  return Math.min(s, 4);
}

function friendlyError(code: any): string {
  const map: Record<string, string> = {
    'auth/user-not-found':        'No account found with this email. Please check your credentials or try signing up.',
    'auth/wrong-password':        'Incorrect password. Please try again.',
    'auth/invalid-email':         'Please enter a valid email address.',
    'auth/invalid-credential':    'Invalid email or password. Please verify your credentials and try again.',
    'auth/too-many-requests':     'Too many attempts. Access temporarily blocked. Please wait a moment and try again.',
    'auth/email-already-in-use':  'An account with this email already exists. Try signing in.',
    'auth/weak-password':         'Password must be at least 8 characters.',
    'auth/wrong-domain':          `Only @${COMPANY_DOMAIN} email addresses are accepted.`,
    'auth/suspended':             'Your account has been suspended. Contact your administrator.',
    'auth/network-request-failed':'Network connection error. Please check your internet connection.',
  };
  const rawCode = typeof code === 'string' ? code : (code?.code || code?.message || 'unknown');
  const strCode = String(rawCode).trim();
  if (map[strCode]) return map[strCode];

  const match = strCode.match(/auth\/[a-z0-9-]+/i);
  if (match && map[match[0].toLowerCase()]) {
    return map[match[0].toLowerCase()];
  }

  if (strCode.toLowerCase().includes('network') || strCode.toLowerCase().includes('offline')) {
    return 'Network connection error. Please check your internet connection.';
  }

  return 'Unable to sign in. Please verify your email and password and try again.';
}
