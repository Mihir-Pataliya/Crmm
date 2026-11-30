// ── useContactedReconciler ──────────────────────────────────────────────────
// Runs the contacted engine once per CRM session (and at most every 30 min
// afterwards). Self-contained: loads contacts + companies + the team's recent
// call_logs, then stamps contacts/companies with their latest call data.
//
// Read-only on the telephony side (getDocs) and additive on the contacts
// side (merge-update of lastContactedAt* fields + never-downgrade stage
// advance). Failures are logged, never surfaced — this must never break
// opening the CRM.

import { useEffect, useRef } from 'react';
import { db, collection, getDocs, query } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useRole } from '../contexts/RoleContext';
import {
  fetchRecentCallLogs,
  applyContactedStamps,
} from '../lib/contactedEngine';

const SESSION_KEY = 'crm_contacted_reconciled_at';
const THROTTLE_MS = 30 * 60 * 1000;

let runningPromise: Promise<void> | null = null;

async function runOnce(uid: string, teamIds: string[]): Promise<void> {
  if (runningPromise) return runningPromise;
  runningPromise = (async () => {
    try {
      const last = Number(sessionStorage.getItem(SESSION_KEY) || 0);
      if (Date.now() - last < THROTTLE_MS) return;
      const [contactSnap, companySnap] = await Promise.all([
        getDocs(query(collection(db, 'contacts'))),
        getDocs(query(collection(db, 'companies'))),
      ]);
      const contacts = contactSnap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
      const companies = companySnap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
      const callLogs = await fetchRecentCallLogs(teamIds, 400);
      if (contacts.length === 0 || callLogs.length === 0) return;
      const stamped = await applyContactedStamps(contacts, companies, callLogs);
      sessionStorage.setItem(SESSION_KEY, String(Date.now()));
      if (stamped > 0) {
        console.log(`[ContactedReconciler] stamped ${stamped} contact/company records`);
      }
    } catch (e) {
      console.warn('[ContactedReconciler] skipped:', (e as any)?.message || e);
    } finally {
      runningPromise = null;
    }
  })();
  return runningPromise;
}

export function useContactedReconciler() {
  const { user } = useAuth();
  const { myTeamMemberIds } = useRole();
  const mounted = useRef(false);
  useEffect(() => {
    if (!user || mounted.current) return;
    mounted.current = true;
    const ids = myTeamMemberIds && myTeamMemberIds.length > 0
      ? myTeamMemberIds
      : [user.uid];
    // Fire-and-forget: never blocks rendering.
    runOnce(user.uid, ids);
  }, [user, myTeamMemberIds]);
}
