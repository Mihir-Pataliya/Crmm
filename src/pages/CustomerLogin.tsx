import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, LoaderCircle, LockKeyhole, Mail, Truck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import { auth, signInWithEmailAndPassword } from '../lib/firebase';
import { customerPortalApi } from '../lib/customerPortal';

export default function CustomerLogin() {
  const { user, loading: authLoading, logout } = useAuth();
  const { role, loading: roleLoading } = useRole();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!authLoading && !roleLoading && user && role === 'customer') return <Navigate to="/customer/dashboard" replace />;

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    let signedIn = false;
    try {
      await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
      signedIn = true;
      await customerPortalApi('/api/customer/profile');
      navigate('/customer/dashboard', { replace: true });
    } catch (loginError) {
      if (signedIn) await logout();
      setError(loginError instanceof Error ? loginError.message : 'Unable to sign in. Check your details.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
      <section className="w-full max-w-md rounded-3xl border border-white/10 bg-white p-6 shadow-2xl sm:p-9">
        <div className="mb-7 flex items-center gap-3">
          <div className="rounded-2xl bg-orange-100 p-3 text-orange-700"><Truck size={24} /></div>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-700">Hume Freight</p>
            <h1 className="text-xl font-black text-slate-900">Customer Portal</h1>
          </div>
        </div>
        <p className="mb-6 text-sm leading-6 text-slate-600">
          Sign in to compare freight options and send a quote request to our team.
        </p>
        {error && (
          <div role="alert" className="mb-5 flex gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
            <AlertCircle size={17} className="mt-0.5 shrink-0" /> {error}
          </div>
        )}
        <form onSubmit={submit} className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-slate-700">Email address</span>
            <span className="relative block">
              <Mail size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="email"
                required
                className="w-full rounded-xl border border-slate-200 py-3 pl-10 pr-3 text-sm outline-none focus:border-orange-400 focus:ring-4 focus:ring-orange-100"
              />
            </span>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-slate-700">Password</span>
            <span className="relative block">
              <LockKeyhole size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                required
                className="w-full rounded-xl border border-slate-200 py-3 pl-10 pr-3 text-sm outline-none focus:border-orange-400 focus:ring-4 focus:ring-orange-100"
              />
            </span>
          </label>
          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-orange-700 disabled:opacity-60"
          >
            {busy ? <LoaderCircle size={17} className="animate-spin" /> : <>Sign in <ArrowRight size={16} /></>}
          </button>
        </form>
        <div className="mt-7 border-t border-slate-100 pt-5 text-center">
          <Link to="/login" className="text-xs font-semibold text-slate-500 hover:text-orange-700">
            Hume Freight team member? Sign in to CRM
          </Link>
        </div>
      </section>
    </main>
  );
}
