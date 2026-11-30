// ── Contacted engine ─────────────────────────────────────────────────────────
// Matches call_logs to contacts by normalized phone and stamps each contact
// with its latest call so Contacts / Companies / detail pages can show
// "Contacted — last contacted 2h ago by Carwyn" everywhere.
//
// Stage automation (HubSpot-style, NEVER downgrades):
//   not_called ──any call──▶ attempted ──answered call──▶ contacted
// Stages at or past 'contacted' (followup_required, interested, quoting,
// gatekeeper, not_interested, converted) are left untouched.
//
// Pure helpers + batched Firestore writers. Called by useContactedReconciler
// once when the CRM opens — the dialer / telephony write paths are untouched.

import {
  db, collection, query, where, orderBy, limit, getDocs, writeBatch, doc,
} from './firebase';
import { normalizedPhoneForLookup } from '../utils/normalizePhone';

export function callTimestampMs(call: any): number {
  const ts = call?.timestamp;
  if (!ts) return 0;
  if (typeof ts === 'string') return new Date(ts).getTime() || 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  if (typeof ts.toDate === 'function') {
    try { return ts.toDate().getTime(); } catch { return 0; }
  }
  return 0;
}

// A call counts as "connected" when Twilio reports it answered/completed.
// Everything else (busy, no-answer, missed, failed, canceled…) is an attempt.
export function isConnectedCall(call: any): boolean {
  return String(call?.status || '').toLowerCase() === 'completed';
}

export interface ContactCallMatch {
  latestCall: any;
  latestConnectedCall: any | null;
  callCount: number;
}

export function matchContactsToCalls(
  contacts: any[],
  callLogs: any[],
): Map<string, ContactCallMatch> {
  const byKey = new Map<string, any[]>();
  for (const call of callLogs) {
    const key = normalizedPhoneForLookup(call?.phoneNumber);
    if (!key) continue;
    const arr = byKey.get(key);
    if (arr) arr.push(call);
    else byKey.set(key, [call]);
  }
  for (const arr of byKey.values()) {
    arr.sort((a, b) => callTimestampMs(b) - callTimestampMs(a));
  }
  const out = new Map<string, ContactCallMatch>();
  for (const contact of contacts) {
    if (!contact?.id) continue;
    const key = normalizedPhoneForLookup(contact?.phone);
    if (!key) continue;
    const calls = byKey.get(key);
    if (!calls || calls.length === 0) continue;
    out.set(contact.id, {
      latestCall: calls[0],
      latestConnectedCall: calls.find(isConnectedCall) || null,
      callCount: calls.length,
    });
  }
  return out;
}

const STAGE_RANK: Record<string, number> = {
  not_called: 0,
  attempted: 1,
  contacted: 2,
  followup_required: 3,
  gatekeeper: 3,
  interested: 4,
  quoting: 5,
  not_interested: 6,
  converted: 7,
};

export function computeContactUpdates(
  contact: any,
  match: ContactCallMatch,
): Record<string, unknown> | null {
  const updates: Record<string, unknown> = {};
  const latestMs = callTimestampMs(match.latestCall);
  const existingMs = contact.lastContactedAt
    ? new Date(contact.lastContactedAt).getTime() || 0
    : 0;
  if (latestMs > existingMs) {
    updates.lastContactedAt = new Date(latestMs).toISOString();
    updates.lastContactedBy =
      match.latestCall.userName || match.latestCall.userEmail || '';
    updates.lastCallDirection = match.latestCall.direction || '';
    updates.lastCallOutcome = match.latestCall.status || '';
  }
  const stage = String(contact.leadStage || contact.status || 'not_called');
  const rank = STAGE_RANK[stage] ?? 0;
  let target: string | null = null;
  if (match.latestConnectedCall && rank < STAGE_RANK.contacted) {
    target = 'contacted';
  } else if (!match.latestConnectedCall && rank < STAGE_RANK.attempted) {
    target = 'attempted';
  }
  if (target) {
    updates.leadStage = target;
    updates.status = target;
  }
  if (Object.keys(updates).length === 0) return null;
  updates.contactedUpdatedAt = new Date().toISOString();
  return updates;
}

// Company roll-up: a company counts as contacted when any of its contacts is.
// Link order: contact.companyId → companies/{id}; else contact.company name.
export function computeCompanyUpdates(
  companies: any[],
  contacts: any[],
  matches: Map<string, ContactCallMatch>,
): Map<string, Record<string, unknown>> {
  const byId = new Map<string, any>();
  const byName = new Map<string, any>();
  for (const co of companies) {
    if (!co?.id) continue;
    byId.set(co.id, co);
    const name = String(co.name || '').trim().toLowerCase();
    if (name) byName.set(name, co);
  }
  const latestByCompany = new Map<string, { ms: number; by: string }>();
  for (const contact of contacts) {
    const match = matches.get(contact?.id);
    if (!match) continue;
    const company =
      (contact.companyId && byId.get(contact.companyId)) ||
      byName.get(String(contact.company || '').trim().toLowerCase());
    if (!company) continue;
    const ms = callTimestampMs(match.latestCall);
    const prev = latestByCompany.get(company.id);
    if (!prev || ms > prev.ms) {
      latestByCompany.set(company.id, {
        ms,
        by: match.latestCall.userName || match.latestCall.userEmail || '',
      });
    }
  }
  const out = new Map<string, Record<string, unknown>>();
  for (const [companyId, info] of latestByCompany) {
    const company = byId.get(companyId);
    if (!company) continue;
    const existingMs = company.lastContactedAt
      ? new Date(company.lastContactedAt).getTime() || 0
      : 0;
    if (info.ms > existingMs) {
      out.set(companyId, {
        lastContactedAt: new Date(info.ms).toISOString(),
        lastContactedBy: info.by,
        contactedUpdatedAt: new Date().toISOString(),
      });
    }
  }
  return out;
}

export async function fetchRecentCallLogs(
  teamIds: string[],
  maxLogs = 400,
): Promise<any[]> {
  const ids = [...new Set(teamIds.filter(Boolean))].slice(0, 10);
  if (ids.length === 0) return [];
  const q = query(
    collection(db, 'call_logs'),
    where('userId', 'in', ids),
    orderBy('timestamp', 'desc'),
    limit(maxLogs),
  );
  const snap = await getDocs(q);
  return snap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
}

export async function applyContactedStamps(
  contacts: any[],
  companies: any[],
  callLogs: any[],
): Promise<number> {
  const matches = matchContactsToCalls(contacts, callLogs);
  if (matches.size === 0) return 0;
  const ops: Array<{ ref: any; data: Record<string, any> }> = [];
  for (const contact of contacts) {
    const match = matches.get(contact?.id);
    if (!match) continue;
    const updates = computeContactUpdates(contact, match);
    if (updates) ops.push({ ref: doc(db, 'contacts', contact.id), data: updates });
  }
  const companyUpdates = computeCompanyUpdates(companies, contacts, matches);
  for (const [companyId, data] of companyUpdates) {
    ops.push({ ref: doc(db, 'companies', companyId), data });
  }
  const CHUNK = 450;
  for (let i = 0; i < ops.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + CHUNK)) batch.update(op.ref, op.data);
    await batch.commit();
  }
  return ops.length;
}
