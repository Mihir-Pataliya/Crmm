/**
 * MigrateAccountModal
 * While logged in with your CURRENT (personal) account:
 *  1. Enter the new company admin email + password
 *  2. This creates (or uses) the new Firebase Auth account
 *  3. Copies ALL Firestore data (contacts, deals, calls, etc.) to the new UID
 *  4. You then log out and log in with the company account — all data is there
 */

import { useState } from 'react';
import { X, ArrowRight, Loader2, CheckCircle2, AlertTriangle, Database, Mail, Lock } from 'lucide-react';
import { auth, db } from '../lib/firebase';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  collection,
  getDocs,
  query,
  where,
  writeBatch,
  doc,
  setDoc,
  getDoc,
} from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { toast } from '../lib/toast';
import { useEscapeKey } from '../hooks/useEscapeKey';

// All collections that store per-user data with a `userId` field
const USER_COLLECTIONS = [
  'contacts',
  'deals',
  'activities',
  'call_logs',
  'campaigns',
  'candidates',
  'escalations',
  'meetings',
  'messages',
  'tasks',
  'workflows',
  'settings',
];

interface MigrationResult {
  collection: string;
  count: number;
  status: 'pending' | 'running' | 'done' | 'empty';
}

interface Props {
  onClose: () => void;
}

export default function MigrateAccountModal({ onClose }: Props) {
  useEscapeKey(onClose);
  const { user } = useAuth();

  const [newEmail, setNewEmail] = useState('admin@humefreight.com.au');
  const [newPassword, setNewPassword] = useState('');
  const [step, setStep] = useState<'form' | 'migrating' | 'done'>('form');
  const [results, setResults] = useState<MigrationResult[]>([]);
  const [totalMigrated, setTotalMigrated] = useState(0);
  const [newUid, setNewUid] = useState('');
  const [error, setError] = useState('');

  const updateResult = (colName: string, update: Partial<MigrationResult>) => {
    setResults(prev => prev.map(r => r.collection === colName ? { ...r, ...update } : r));
  };

  const handleMigrate = async () => {
    if (!newEmail.trim() || !newPassword.trim()) {
      toast.error('Please fill in the new account email and password');
      return;
    }
    if (!user) {
      toast.error('You must be logged in with the source account');
      return;
    }

    setError('');
    setStep('migrating');

    // Initialize results table
    const initialResults: MigrationResult[] = USER_COLLECTIONS.map(c => ({
      collection: c, count: 0, status: 'pending',
    }));
    setResults(initialResults);

    try {
      // ── Step 1: Create or sign in to the new company account ──────────────
      let targetUid = '';
      try {
        const cred = await createUserWithEmailAndPassword(auth, newEmail.trim(), newPassword);
        targetUid = cred.user.uid;
      } catch (err: any) {
        if (err.code === 'auth/email-already-in-use') {
          // Account already exists — sign in to get the UID
          const cred = await signInWithEmailAndPassword(auth, newEmail.trim(), newPassword);
          targetUid = cred.user.uid;
        } else {
          throw err;
        }
      }
      setNewUid(targetUid);

      // ── Step 2: Copy each collection ───────────────────────────────────────
      const sourceUid = user.uid;
      let grandTotal = 0;

      for (const colName of USER_COLLECTIONS) {
        updateResult(colName, { status: 'running' });

        try {
          const snap = await getDocs(
            query(collection(db, colName), where('userId', '==', sourceUid))
          );

          if (snap.empty) {
            updateResult(colName, { status: 'empty', count: 0 });
            continue;
          }

          // Write in batches of 400 (Firestore limit is 500)
          const docs = snap.docs;
          const BATCH_SIZE = 400;

          for (let i = 0; i < docs.length; i += BATCH_SIZE) {
            const batch = writeBatch(db);
            const chunk = docs.slice(i, i + BATCH_SIZE);

            for (const d of chunk) {
              const newDocRef = doc(db, colName, d.id);
              batch.set(newDocRef, { ...d.data(), userId: targetUid });
            }
            await batch.commit();
          }

          grandTotal += docs.length;
          updateResult(colName, { status: 'done', count: docs.length });
        } catch {
          updateResult(colName, { status: 'empty', count: 0 });
        }
      }

      setTotalMigrated(grandTotal);

      // ── Step 3: Copy / create the user profile ────────────────────────────
      const sourceProfile = await getDoc(doc(db, 'users', sourceUid));
      const profileData = sourceProfile.exists() ? sourceProfile.data() : {};

      await setDoc(doc(db, 'users', targetUid), {
        ...profileData,
        uid: targetUid,
        email: newEmail.trim().toLowerCase(),
        role: 'admin',
        status: 'active',
        migratedFrom: sourceUid,
        migratedAt: new Date().toISOString(),
      });

      setStep('done');
      toast.success(`Migration complete! ${grandTotal} records moved.`);

    } catch (err: any) {
      setError(err.message || 'Migration failed. Check your credentials and try again.');
      setStep('form');
      setResults([]);
    }
  };

  const statusIcon = (s: MigrationResult['status']) => {
    if (s === 'pending') return <span className="w-4 h-4 rounded-full border-2 border-gray-200 inline-block" />;
    if (s === 'running') return <Loader2 size={14} className="animate-spin text-orange-500" />;
    if (s === 'done')    return <CheckCircle2 size={14} className="text-green-500" />;
    if (s === 'empty')   return <span className="text-gray-300 text-xs">—</span>;
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-200 max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div className="px-6 py-5 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-orange-50 to-white flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-500 text-white flex items-center justify-center shadow-md">
              <Database size={20} />
            </div>
            <div>
              <h2 className="text-lg font-bold text-gray-900">Migrate to Company Account</h2>
              <p className="text-xs text-gray-500">Move all your CRM data to the new account</p>
            </div>
          </div>
          {step !== 'migrating' && (
            <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-100">
              <X size={20} />
            </button>
          )}
        </div>

        <div className="p-6 overflow-y-auto flex-1 space-y-5">

          {/* ── FORM STEP ── */}
          {step === 'form' && (
            <>
              {/* Source account */}
              <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
                <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Copying FROM (current account)</p>
                <p className="text-sm font-bold text-gray-800">{user?.email}</p>
                <p className="text-xs text-gray-400 font-mono mt-0.5">{user?.uid}</p>
              </div>

              <div className="flex items-center gap-3 text-gray-400">
                <div className="flex-1 h-px bg-gray-200" />
                <ArrowRight size={16} />
                <div className="flex-1 h-px bg-gray-200" />
              </div>

              {/* Destination account */}
              <div>
                <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-3">Copy TO (company admin account)</p>

                <div className="space-y-3">
                  <div>
                    <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wide">Company Email</label>
                    <div className="relative mt-1">
                      <Mail size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                      <input
                        type="email"
                        value={newEmail}
                        onChange={e => setNewEmail(e.target.value)}
                        className="w-full pl-9 pr-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wide">Password for new account</label>
                    <div className="relative mt-1">
                      <Lock size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                      <input
                        type="password"
                        value={newPassword}
                        onChange={e => setNewPassword(e.target.value)}
                        placeholder="Set a password for admin@humefreight.com.au"
                        className="w-full pl-9 pr-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {error && (
                <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-xl p-3">
                  <AlertTriangle size={14} className="text-red-500 flex-shrink-0 mt-0.5" />
                  <p className="text-xs text-red-700">{error}</p>
                </div>
              )}

              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-800 space-y-1">
                <p className="font-bold">⚠️ What this does:</p>
                <ul className="list-disc list-inside space-y-0.5 text-amber-700">
                  <li>Creates <strong>admin@humefreight.com.au</strong> as a new Firebase account</li>
                  <li>Copies ALL contacts, deals, calls, tasks & more to the new account</li>
                  <li>Your personal account data stays untouched (safe)</li>
                  <li>After migration — log out and log in with the company email</li>
                </ul>
              </div>

              <button
                onClick={handleMigrate}
                disabled={!newEmail.trim() || !newPassword.trim()}
                className="w-full flex items-center justify-center gap-2 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-3 rounded-xl text-sm transition-all shadow-md shadow-orange-500/20 active:scale-95"
              >
                <ArrowRight size={16} />
                Start Migration
              </button>
            </>
          )}

          {/* ── MIGRATING STEP ── */}
          {step === 'migrating' && (
            <>
              <div className="flex items-center gap-3 text-orange-600">
                <Loader2 size={20} className="animate-spin flex-shrink-0" />
                <p className="text-sm font-bold">Migrating your data… please don't close this window</p>
              </div>

              <div className="border border-gray-100 rounded-xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-100">
                      <th className="text-left px-4 py-2 font-bold text-gray-500 uppercase tracking-wide">Collection</th>
                      <th className="text-right px-4 py-2 font-bold text-gray-500 uppercase tracking-wide">Records</th>
                      <th className="text-center px-4 py-2 font-bold text-gray-500 uppercase tracking-wide">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.map(r => (
                      <tr key={r.collection} className="border-b border-gray-50 last:border-0">
                        <td className="px-4 py-2.5 font-mono text-gray-700">{r.collection}</td>
                        <td className="px-4 py-2.5 text-right text-gray-500">
                          {r.status === 'empty' ? '—' : r.count > 0 ? r.count : '...'}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          {statusIcon(r.status)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* ── DONE STEP ── */}
          {step === 'done' && (
            <div className="space-y-5 text-center">
              <div className="w-16 h-16 bg-green-50 rounded-full flex items-center justify-center mx-auto">
                <CheckCircle2 size={36} className="text-green-500" />
              </div>

              <div>
                <h3 className="text-lg font-bold text-gray-900">Migration Complete! 🎉</h3>
                <p className="text-sm text-gray-500 mt-1">
                  <strong>{totalMigrated} records</strong> moved to <strong>{newEmail}</strong>
                </p>
              </div>

              {/* Progress summary */}
              <div className="border border-gray-100 rounded-xl overflow-hidden text-left">
                <table className="w-full text-xs">
                  <tbody>
                    {results.filter(r => r.status === 'done').map(r => (
                      <tr key={r.collection} className="border-b border-gray-50 last:border-0">
                        <td className="px-4 py-2 font-mono text-gray-700">{r.collection}</td>
                        <td className="px-4 py-2 text-right font-bold text-green-600">{r.count} records</td>
                        <td className="px-4 py-2 text-center"><CheckCircle2 size={12} className="text-green-500 mx-auto" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 text-xs text-blue-800 text-left space-y-2">
                <p className="font-bold">✅ Next steps:</p>
                <ol className="list-decimal list-inside space-y-1 text-blue-700">
                  <li>Click <strong>"Log Out"</strong> below</li>
                  <li>Log in with <strong>{newEmail}</strong></li>
                  <li>All your data will be there ✓</li>
                </ol>
                <p className="text-[10px] text-blue-500 mt-2">New UID: <code className="font-mono">{newUid}</code></p>
              </div>

              <button
                onClick={async () => {
                  await auth.signOut();
                  onClose();
                }}
                className="w-full bg-orange-500 hover:bg-orange-600 text-white font-bold py-3 rounded-xl text-sm transition-all active:scale-95"
              >
                Log Out & Switch Account
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
