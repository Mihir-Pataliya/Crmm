/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  auth, db,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut, onAuthStateChanged,
  sendEmailVerification, updateProfile,
  type User
} from '../lib/firebase';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { logLogin, logLogout, startPresenceHeartbeat, stopPresenceHeartbeat } from '../lib/activityTracker';

import { TEAM_CONFIG, COMPANY_FALLBACK_NUMBER } from '../config/teamConfig';



interface AuthContextType {
  user: User | null;
  loading: boolean;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  signupWithEmail: (email: string, password: string, name: string) => Promise<void>;
  logout: () => Promise<void>;
  reloadUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser]   = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadTrigger, setReloadTrigger] = useState(0);

  useEffect(() => {
    // Safety timeout: ensure loading never hangs on slow or interrupted connection
    const safetyTimer = setTimeout(() => {
      setLoading(false);
    }, 2000);

    const unsub = onAuthStateChanged(auth, (u) => {
      clearTimeout(safetyTimer);
      setUser(u);
      setLoading(false);
      if (u) {
        startPresenceHeartbeat({ logOpen: true });
      } else {
        stopPresenceHeartbeat();
      }
    });
    return () => {
      clearTimeout(safetyTimer);
      stopPresenceHeartbeat();
      unsub();
    };
  }, [reloadTrigger]);

  // Email login — authenticate and ensure Firestore user doc exists
  const loginWithEmail = async (email: string, password: string) => {
    const safeEmail = email.trim().toLowerCase();
    const config = TEAM_CONFIG[safeEmail];
    
    // 1. Authenticate with Firebase Auth
    const cred = await signInWithEmailAndPassword(auth, safeEmail, password);
    setUser(cred.user);

    // 2. Read user doc to verify not suspended (with timeout so slow network doesn't block login)
    try {
      const userDocRef = doc(db, 'users', cred.user.uid);
      const snap = await Promise.race([
        getDoc(userDocRef),
        new Promise<null>((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000))
      ]).catch(() => null);
      
      if (snap && snap.exists && snap.exists()) {
        if (snap.data()?.status === 'suspended') {
          await signOut(auth);
          setUser(null);
          throw Object.assign(new Error('SUSPENDED'), { code: 'auth/suspended' });
        }
      } else {
        // Auto-apply user doc if it doesn't exist yet (protected with timeout to avoid blocking on quota)
        try {
          await Promise.race([
            setDoc(userDocRef, {
              uid: cred.user.uid,
              name: cred.user.displayName || safeEmail.split('@')[0],
              email: safeEmail,
              status: 'active',
              createdAt: new Date().toISOString(),
              role: config?.role || 'sales_rep',
              assignedNumber: config?.assignedNumber || COMPANY_FALLBACK_NUMBER
            }, { merge: true }),
            new Promise<null>((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500))
          ]).catch(() => null);
        } catch (setErr) {
          console.warn('[AuthContext] Non-fatal auto-create user doc timeout/warning:', setErr);
        }
      }
    } catch (docErr: any) {
      if (docErr?.code === 'auth/suspended') {
        throw docErr;
      }
      console.warn('[AuthContext] Non-fatal user check warning:', docErr);
    }

    // 3. Track login & presence asynchronously (non-fatal, never blocks login)
    logLogin().catch(err => {
      console.warn('[AuthContext] Failed to log login:', err);
    });
  };

  // ── Sign Up — creates Firebase user and Firestore user profile ────────────
  const signupWithEmail = async (email: string, password: string, name: string) => {
    const safeEmail = email.trim().toLowerCase();
    const domain = safeEmail.split('@')[1];
    const allowedCompanyDomains = ['humefreight.com.au', 'uwegrow.com.au'];
    if (!allowedCompanyDomains.includes(domain) && safeEmail !== 'vishwakarmaankur128@gmail.com') {
      throw new Error(`Self-registration is restricted to verified company domains (@${allowedCompanyDomains.join(', @')}).`);
    }
    const config = TEAM_CONFIG[safeEmail];
    
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
    if (name.trim()) {
      try {
        await updateProfile(cred.user, { displayName: name.trim() });
      } catch {}
    }
    try {
      await sendEmailVerification(cred.user);
    } catch {}

    // Auto-create user profile in Firestore
    try {
      await setDoc(doc(db, 'users', cred.user.uid), {
        uid: cred.user.uid,
        name: name.trim() || config?.name || email.split('@')[0],
        email: safeEmail,
        status: 'active',
        createdAt: new Date().toISOString(),
        invitedBy: 'self-signup',
        role: config?.role || 'sales_rep',
        assignedNumber: config?.assignedNumber || COMPANY_FALLBACK_NUMBER
      }, { merge: true });
    } catch (setErr) {
      console.warn('[AuthContext] Non-fatal signup user profile save error:', setErr);
    }
  };

  const logout = async () => {
    try {
      await logLogout().catch(() => {});
    } catch {
      // ignore telemetry errors
    } finally {
      try {
        stopPresenceHeartbeat();
      } catch {}
      try {
        await signOut(auth);
      } catch (err) {
        console.error('[AuthContext] signOut error:', err);
      }
      setUser(null);
    }
  };

  const reloadUser = async () => {
    if (auth.currentUser) {
      await auth.currentUser.reload();
      setReloadTrigger(t => t + 1);
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, loginWithEmail, signupWithEmail, logout, reloadUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
