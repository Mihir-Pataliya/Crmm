#!/usr/bin/env node
/**
 * repair-unassigned-call-logs.cjs — Phase B2 one-off repair tool.
 *
 * Finds call_logs docs that were clobbered before Phase B (userId='unassigned'
 * AND empty assignedNumber) and re-attributes them.
 *
 * Attribution sources (in order of preference):
 *   1. --mirror <path> : local JSON export of call_logs records (disk mirror),
 *      keyed by CallSid. Every record in the mirror already carries correct
 *      userId/userName/assignedNumber, so no Twilio API call is needed.
 *   2. Twilio Calls API fallback: fetches the call record for the SID and
 *      attributes it by matching From/To (last-9 digits) against the Firestore
 *      `users` collection's assignedNumber values. Needs TWILIO_ACCOUNT_SID
 *      and TWILIO_AUTH_TOKEN (same names the server uses).
 *
 * Writes are done with set(..., { merge: true }) — only the attribution
 * fields are touched, never destructive.
 *
 * Usage (run from the project ROOT on the Mac):
 *   node server/scripts/repair-unassigned-call-logs.cjs                  # dry-run
 *   node server/scripts/repair-unassigned-call-logs.cjs --mirror ./twilio_recordings.json
 *   node server/scripts/repair-unassigned-call-logs.cjs --mirror ./twilio_recordings.json --execute   # real writes
 *   node server/scripts/repair-unassigned-call-logs.cjs --limit 25        # inspect only first 25
 *
 * Without --execute this script ONLY reads and prints a table. Nothing is written.
 */

const fs = require('fs');
const path = require('path');

// ── Minimal .env loader mirroring server/index.js (reads <cwd>/.env, then <cwd>/server/.env) ──
function loadEnvFile(p) {
  try {
    if (!fs.existsSync(p)) return;
    const text = fs.readFileSync(p, 'utf8');
    for (const line of text.split('\n')) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!m || process.env[m[1]] !== undefined) continue;
      let v = m[2];
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      process.env[m[1]] = v;
    }
  } catch (e) {
    console.warn(`[repair] could not read ${p}: ${e.message}`);
  }
}
loadEnvFile(path.join(process.cwd(), '.env'));
loadEnvFile(path.join(process.cwd(), 'server', '.env'));

const args = process.argv.slice(2);
const EXECUTE = args.includes('--execute');
const mirrorIdx = args.indexOf('--mirror');
const MIRROR_PATH = mirrorIdx >= 0 ? args[mirrorIdx + 1] : null;
const limitIdx = args.indexOf('--limit');
const LIMIT = limitIdx >= 0 ? parseInt(args[limitIdx + 1], 10) : Infinity;

function digits(s) { return String(s || '').replace(/[^\d]/g, ''); }
function tail9(s) { const d = digits(s); return d.length >= 9 ? d.slice(-9) : d; }

function toE164(phone) {
  if (!phone) return '';
  let cleaned = String(phone).replace(/[^\d+]/g, '').replace(/\+(?=\+)/g, '');
  if (cleaned.startsWith('061') && cleaned.length === 12) return '+' + cleaned.substring(1);
  if (cleaned.startsWith('61') && cleaned.length === 11) return '+' + cleaned;
  if (cleaned.startsWith('04') && cleaned.length === 10) return '+61' + cleaned.substring(1);
  if (cleaned.startsWith('4') && cleaned.length === 9) return '+61' + cleaned;
  if (cleaned.startsWith('0') && cleaned.length === 10) return '+61' + cleaned.substring(1);
  if (!cleaned.startsWith('+') && cleaned.length > 0) return '+' + cleaned;
  return cleaned;
}

// ── Mirror: JSON array (or {records:[...]}) of call_logs records keyed by CallSid ──
function loadMirror(p) {
  if (!p) return new Map();
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  const arr = Array.isArray(raw) ? raw : (raw.records || raw.call_logs || []);
  const map = new Map();
  for (const r of arr) {
    const sid = r.callSid || r.id || r.CallSid;
    if (sid) map.set(String(sid), r);
  }
  console.log(`[repair] mirror loaded: ${map.size} records from ${p}`);
  return map;
}

async function fetchTwilioCall(accountSid, authToken, callSid) {
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Calls/${callSid}.json`, {
    headers: { Authorization: 'Basic ' + Buffer.from(`${accountSid}:${authToken}`).toString('base64') },
  });
  if (!res.ok) throw new Error(`Twilio API ${res.status}`);
  return res.json();
}

async function main() {
  console.log(`[repair] mode: ${EXECUTE ? 'EXECUTE (will write with merge)' : 'DRY-RUN (read-only)'}`);

  // Dynamic import of the ESM firebaseAdmin (same init the server uses).
  const { admin, hasFirestore } = await import('../firebaseAdmin.js');
  if (!hasFirestore) {
    console.error('[repair] Firestore unavailable — check GOOGLE_APPLICATION_CREDENTIALS / FIREBASE_SERVICE_ACCOUNT_JSON / server/firebase-service-account.json');
    process.exit(2);
  }
  const db = admin.firestore();

  const mirror = MIRROR_PATH ? loadMirror(MIRROR_PATH) : new Map();

  // Build attribution map from Firestore users: last-9(phone) -> {uid, name, email, phone}
  const userMap = new Map();
  const usersSnap = await db.collection('users').get();
  for (const u of usersSnap.docs) {
    const d = u.data() || {};
    const phone = d.assignedNumber || d.phone || '';
    const t9 = tail9(phone);
    if (t9) {
      userMap.set(t9, { uid: u.id, name: d.displayName || d.name || '', email: d.email || '', phone: toE164(phone) });
    }
  }
  console.log(`[repair] attribution map: ${userMap.size} users with assigned numbers`);

  // Phase B clobber pattern: userId='unassigned' AND empty assignedNumber.
  const snap = await db.collection('call_logs').where('userId', '==', 'unassigned').get();
  const clobbered = snap.docs.filter(d => !((d.data() || {}).assignedNumber || ''));
  console.log(`[repair] call_logs with userId='unassigned': ${snap.size}; clobbered (empty assignedNumber): ${clobbered.length}`);

  const twilioSid = process.env.TWILIO_ACCOUNT_SID;
  const twilioTok = process.env.TWILIO_AUTH_TOKEN;

  const rows = [];
  let examined = 0;
  for (const d of clobbered) {
    if (examined >= LIMIT) break;
    examined += 1;
    const data = d.data() || {};
    const callSid = data.callSid || d.id;
    const row = { docId: d.id, callSid, from: data.from || data.phoneNumber || '', to: data.to || '', status: '—', patch: null };

    const m = mirror.get(String(callSid));
    if (m) {
      row.patch = { userId: m.userId, userName: m.userName, userEmail: m.userEmail || '', assignedNumber: m.assignedNumber };
      row.status = 'mirror';
    } else if (twilioSid && twilioTok) {
      try {
        const call = await fetchTwilioCall(twilioSid, twilioTok, callSid);
        row.from = call.from || row.from;
        row.to = call.to || row.to;
        const hit = userMap.get(tail9(call.from)) || userMap.get(tail9(call.to));
        if (hit) {
          row.patch = { userId: hit.uid, userName: hit.name, userEmail: hit.email, assignedNumber: hit.phone };
          row.status = 'twilio';
        } else {
          row.status = 'no-match';
        }
      } catch (e) {
        row.status = `twilio-error: ${e.message}`;
      }
    } else {
      row.status = 'not-in-mirror (no Twilio creds)';
    }
    rows.push(row);
  }

  // ── Print table ──
  console.log('\nSID (prefix)   | from -> to                    | source  | -> userId -> assignedNumber');
  console.log('─'.repeat(100));
  for (const r of rows) {
    const legs = `${(r.from || '?').slice(0, 16)} -> ${(r.to || '?').slice(0, 16)}`;
    const target = r.patch ? `${String(r.patch.userId).slice(0, 12)} ${r.patch.assignedNumber}` : '—';
    console.log(`${String(r.callSid).slice(0, 12).padEnd(15)} | ${legs.padEnd(30)} | ${String(r.status).padEnd(28)} | ${target}`);
  }

  const writable = rows.filter(r => r.patch);
  console.log(`\n[repair] examined=${examined} repairable=${writable.length} needs-review=${rows.length - writable.length}`);

  if (!EXECUTE) {
    console.log('[repair] DRY-RUN complete — no writes performed. Re-run with --execute to apply.');
    return;
  }
  let written = 0;
  for (const r of writable) {
    await db.collection('call_logs').doc(r.docId).set(
      { userId: r.patch.userId, userName: r.patch.userName, userEmail: r.patch.userEmail, assignedNumber: r.patch.assignedNumber },
      { merge: true }
    );
    written += 1;
  }
  console.log(`[repair] EXECUTE complete — ${written} docs updated (merge).`);
}

main().catch(e => { console.error('[repair] fatal:', e); process.exit(1); });
