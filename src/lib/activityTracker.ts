/**
 * Activity Tracking Service
 * Logs user presence, logins, page visits, calls, and emails to Firestore.
 * The admin dashboard reads this to show team activity.
 */

import { db, auth } from './firebase';
import {
  doc, setDoc, collection, addDoc, serverTimestamp, updateDoc
} from 'firebase/firestore';

export type ActivityType =
  | 'login'
  | 'logout'
  | 'crm_opened'
  | 'page_view'
  | 'call_made'
  | 'call_received'
  | 'email_sent'
  | 'contact_created'
  | 'contact_updated'
  | 'company_created'
  | 'company_updated'
  | 'deal_created'
  | 'deal_updated'
  | 'job_created'
  | 'job_updated'
  | 'escalation_raised';

export interface ActivityEvent {
  userId: string;
  userEmail: string;
  userName: string;
  type: ActivityType;
  description: string;
  meta?: Record<string, any>;
  timestamp: any;
}

const getCurrentUserProfile = () => {
  const user = auth.currentUser;
  if (!user) return null;
  const email = (user.email || '').toLowerCase();
  const name = user.displayName || email.split('@')[0] || 'Unknown';
  return { user, email, name };
};

// ── Presence (online/offline/away) ──────────────────────────────────────────
export async function setPresence(status: 'online' | 'offline' | 'away') {
  const profile = getCurrentUserProfile();
  if (!profile) return;
  try {
    await setDoc(doc(db, 'presence', profile.user.uid), {
      userId: profile.user.uid,
      email: profile.email,
      name: profile.name,
      status,
      lastSeen: serverTimestamp(),
      heartbeatAt: serverTimestamp(),
      userAgent: navigator.userAgent,
    }, { merge: true });
  } catch (err) {
    console.warn('[ActivityTracker] Failed to update presence:', err);
  }
}

// ── Log a single activity event ──────────────────────────────────────────────
export async function logActivity(
  type: ActivityType,
  description: string,
  meta?: Record<string, any>
) {
  const profile = getCurrentUserProfile();
  if (!profile) return;
  try {
    await addDoc(collection(db, 'activity_log'), {
      userId: profile.user.uid,
      userEmail: profile.email,
      userName: profile.name,
      type,
      description,
      meta: meta || {},
      timestamp: serverTimestamp(),
    });
  } catch (err) {
    console.warn('[ActivityTracker] Failed to log activity:', err);
  }
}

// ── Log login time ───────────────────────────────────────────────────────────
export async function logLogin() {
  await setPresence('online');
  await logActivity('login', 'Signed in to CRM');
  // Also update user doc with last login
  const user = auth.currentUser;
  if (!user) return;
  try {
    await updateDoc(doc(db, 'users', user.uid), {
      lastLogin: serverTimestamp(),
      lastSeen: serverTimestamp(),
    });
  } catch { /* user doc may not exist yet */ }
}

// ── Log logout ───────────────────────────────────────────────────────────────
export async function logLogout() {
  try {
    await Promise.race([
      Promise.allSettled([
        logActivity('logout', 'Signed out of CRM'),
        setPresence('offline')
      ]),
      new Promise(resolve => setTimeout(resolve, 600))
    ]);
  } catch (err) {
    console.warn('[ActivityTracker] Failed logLogout:', err);
  }
}

// ── Heartbeat — keep presence fresh while tab is open ────────────────────────
let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
let heartbeatStartedForUid: string | null = null;
let removeBeforeUnload: (() => void) | null = null;
let removeVisibilityChange: (() => void) | null = null;

export function startPresenceHeartbeat(options: { logOpen?: boolean } = {}) {
  const user = auth.currentUser;
  if (!user) return;

  if (heartbeatStartedForUid === user.uid && heartbeatInterval) return;

  stopPresenceHeartbeat();
  heartbeatStartedForUid = user.uid;
  setPresence('online');
  if (options.logOpen) {
    logActivity('crm_opened', 'Opened CRM workspace', {
      path: window.location.pathname,
      visibility: document.visibilityState,
    });
  }

  heartbeatInterval = setInterval(() => {
    setPresence(document.hidden ? 'away' : 'online');
    const currentUser = auth.currentUser;
    if (currentUser) {
      updateDoc(doc(db, 'users', currentUser.uid), { lastSeen: serverTimestamp() }).catch(() => {});
    }
  }, 30_000);

  // Mark offline on page unload
  const handleBeforeUnload = () => {
    setPresence('offline');
  };
  window.addEventListener('beforeunload', handleBeforeUnload);
  removeBeforeUnload = () => window.removeEventListener('beforeunload', handleBeforeUnload);

  // Mark away when tab hidden
  const handleVisibilityChange = () => {
    if (document.hidden) {
      setPresence('away');
    } else {
      setPresence('online');
    }
  };
  document.addEventListener('visibilitychange', handleVisibilityChange);
  removeVisibilityChange = () => document.removeEventListener('visibilitychange', handleVisibilityChange);
}

export function stopPresenceHeartbeat() {
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
  }
  removeBeforeUnload?.();
  removeVisibilityChange?.();
  removeBeforeUnload = null;
  removeVisibilityChange = null;
  heartbeatStartedForUid = null;
}
