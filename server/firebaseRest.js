import fs from 'fs';
import os from 'os';
import path from 'path';
import firebaseEnvironment from './firebaseEnvironment.cjs';

const { isProduction, projectId, firestoreDocumentsUrl } = firebaseEnvironment;
// OAuth client credentials for the Firebase CLI token refresh flow — env only.
const firebaseCliClientId = process.env.FIREBASE_CLI_CLIENT_ID || '';
const firebaseCliClientSecret = process.env.FIREBASE_CLI_CLIENT_SECRET || '';
let cachedAccessToken = '';
let cachedAccessTokenExpiresAt = 0;

function readFirebaseToolsTokens() {
  try {
    const configPath = path.join(os.homedir(), '.config/configstore/firebase-tools.json');
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return parsed.tokens || {};
  } catch {
    return {};
  }
}

async function getFirebaseAccessToken() {
  if (cachedAccessToken && Date.now() < cachedAccessTokenExpiresAt - 60_000) {
    return cachedAccessToken;
  }

  const tokens = readFirebaseToolsTokens();
  if (!tokens.refresh_token) {
    console.warn('Firebase CLI refresh token not found. REST fallback disabled.');
    return null;
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: firebaseCliClientId,
      client_secret: firebaseCliClientSecret,
      refresh_token: tokens.refresh_token,
      grant_type: 'refresh_token'
    }).toString()
  });

  if (!res.ok) {
    console.warn(`Firebase CLI token refresh failed: ${res.status} ${await res.text()}`);
    return null;
  }

  const data = await res.json();
  cachedAccessToken = data.access_token;
  cachedAccessTokenExpiresAt = Date.now() + ((data.expires_in || 3600) * 1000);
  return cachedAccessToken;
}

function toFirestoreValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toFirestoreValue) } };
  if (typeof value === 'object') {
    return { mapValue: { fields: objectToFirestoreFields(value) } };
  }
  return { stringValue: String(value) };
}

function objectToFirestoreFields(data) {
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, toFirestoreValue(value)])
  );
}

function documentWrite(collectionName, docId, record) {
  const documentName = `projects/${projectId}/databases/(default)/documents/${collectionName}/${docId}`;
  return {
    update: {
      name: documentName,
      fields: objectToFirestoreFields(record)
    },
    updateMask: {
      fieldPaths: Object.keys(record)
    }
  };
}

// ─── Resilient Firestore REST write path ────────────────────────────────────
// The 24/7 sync worker fires bursts of writes every 10s. Without pacing,
// retry and backoff, a burst that exceeds the Firestore quota returns 429
// RESOURCE_EXHAUSTED for every write; the sync watermark then refuses to
// advance and the next cycle re-fires the whole backlog — a self-sustaining
// 429 storm. This section adds:
//   • paced bulk chunks (100 docs per commit, short pause between chunks)
//   • exponential backoff with jitter on 429/502/503/504, honoring Retry-After
//   • a circuit breaker: after 8 consecutive throttled responses, REST writes
//     short-circuit for 5 minutes instead of hammering an exhausted quota.
//     The local disk mirror keeps every record, so nothing is lost and writes
//     resume automatically when the cooldown (or the daily quota) lifts.
//   • honest failures: bulk writes now throw instead of warn-and-pretend, so
//     the sync watermark only advances past records that actually landed.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const MAX_COMMIT_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30000;
const BULK_CHUNK_SIZE = 100;
const INTER_CHUNK_PAUSE_MS = 250;
const BREAKER_TRIP_THRESHOLD = 8;
const BREAKER_COOLDOWN_MS = 30 * 1000; // 30 seconds cooldown for transient bursts

let consecutiveThrottleErrors = 0;
let breakerTrippedUntil = 0;

export function resetFirestoreCircuitBreaker() {
  consecutiveThrottleErrors = 0;
  breakerTrippedUntil = 0;
}

function isRetryableStatus(status) {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

function parseRetryAfterMs(res) {
  try {
    const raw = res.headers.get('retry-after');
    if (!raw) return 0;
    const secs = Number(raw);
    if (Number.isFinite(secs)) return Math.min(Math.max(secs, 0) * 1000, 60000);
    const at = Date.parse(raw);
    if (!Number.isNaN(at)) return Math.min(Math.max(at - Date.now(), 0), 60000);
  } catch {}
  return 0;
}

// True while the quota circuit breaker is holding writes back. The sync
// worker checks this to defer a run's remaining records with a single log
// line instead of one error per document.
export function isFirestoreWriteCooldown() {
  if (breakerTrippedUntil && Date.now() < breakerTrippedUntil) return true;
  breakerTrippedUntil = 0;
  return false;
}

function noteWriteSuccess() {
  if (consecutiveThrottleErrors > 0 || breakerTrippedUntil) {
    console.log('[Firestore] REST write path recovered — quota circuit breaker reset.');
  }
  consecutiveThrottleErrors = 0;
  breakerTrippedUntil = 0;
}

function noteThrottledResponse(status) {
  if (status !== 429 && status !== 503) return;
  consecutiveThrottleErrors += 1;
  if (consecutiveThrottleErrors >= BREAKER_TRIP_THRESHOLD && !isFirestoreWriteCooldown()) {
    breakerTrippedUntil = Date.now() + BREAKER_COOLDOWN_MS;
    console.error(
      `[Firestore] Quota circuit breaker OPEN — pausing REST writes for ${Math.round(BREAKER_COOLDOWN_MS / 60000)} min ` +
      `after ${consecutiveThrottleErrors} consecutive throttled responses. ` +
      `Records are safe in the local disk mirror; writes resume automatically.`
    );
  }
}

async function commitWrites(writes) {
  if (!writes || !writes.length) return;
  if (isFirestoreWriteCooldown()) {
    const err = new Error('Firestore REST writes paused: quota circuit breaker is open (cooling down).');
    err.code = 'FIRESTORE_QUOTA_COOLDOWN';
    throw err;
  }
  const token = isProduction ? await getFirebaseAccessToken() : null;
  if (isProduction && !token) {
    const err = new Error('Firestore REST write skipped: no Firebase access token available.');
    err.code = 'FIRESTORE_NO_TOKEN';
    throw err;
  }
  const url = `${firestoreDocumentsUrl}:commit`;
  const body = JSON.stringify({ writes });
  let lastErr = null;
  for (let attempt = 1; attempt <= MAX_COMMIT_ATTEMPTS; attempt++) {
    let res = null;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'Content-Type': 'application/json'
        },
        body
      });
    } catch (netErr) {
      lastErr = netErr;
    }
    if (res && res.ok) {
      noteWriteSuccess();
      return;
    }
    if (res) {
      const status = res.status;
      let bodyText = '';
      try { bodyText = await res.text(); } catch {}
      lastErr = new Error(`Firestore REST write failed: ${status} ${String(bodyText).slice(0, 300)}`);
      lastErr.status = status;

      const isDailyQuotaExhausted = status === 429 && (bodyText.includes('RESOURCE_EXHAUSTED') || bodyText.includes('Quota exceeded'));
      if (isDailyQuotaExhausted) {
        breakerTrippedUntil = Date.now() + (5 * 60 * 1000);
        console.error(
          '[Firestore] Quota circuit breaker OPEN — Daily Cloud Firestore quota reached (RESOURCE_EXHAUSTED). ' +
          'Pausing REST writes for 5 min. All records are safe in local disk mirror; CRM functions normally.'
        );
        lastErr.code = 'FIRESTORE_QUOTA_COOLDOWN';
        throw lastErr;
      }

      noteThrottledResponse(status);
      if (!isRetryableStatus(status) || attempt === MAX_COMMIT_ATTEMPTS) throw lastErr;
      const retryAfterMs = parseRetryAfterMs(res);
      const backoffMs = Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS);
      const waitMs = Math.max(retryAfterMs, backoffMs) + Math.floor(Math.random() * 1000);
      console.warn(`[Firestore] REST commit got ${status} — retry ${attempt}/${MAX_COMMIT_ATTEMPTS} in ${Math.round(waitMs)}ms.`);
      await sleep(waitMs);
    } else {
      // Network-level failure: retry with plain backoff.
      if (attempt === MAX_COMMIT_ATTEMPTS) throw lastErr;
      const waitMs = Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS) + Math.floor(Math.random() * 1000);
      console.warn(`[Firestore] REST commit network error (${lastErr?.message || 'unknown'}) — retry ${attempt}/${MAX_COMMIT_ATTEMPTS} in ${Math.round(waitMs)}ms.`);
      await sleep(waitMs);
    }
  }
  throw lastErr;
}

async function upsertDocument(collectionName, docId, data) {
  if (!docId) return;
  await commitWrites([documentWrite(collectionName, docId, data)]);
}

async function upsertDocuments(collectionName, records) {
  if (!records || !records.length) return;
  const items = records.filter(r => r && r.id);
  for (let i = 0; i < items.length; i += BULK_CHUNK_SIZE) {
    const chunk = items.slice(i, i + BULK_CHUNK_SIZE);
    const writes = chunk.map(record => documentWrite(collectionName, record.id, record));
    // Throws on final failure (after retries) so callers mark these docs
    // failed honestly instead of advancing the watermark past a silent drop.
    await commitWrites(writes);
    if (i + BULK_CHUNK_SIZE < items.length) await sleep(INTER_CHUNK_PAUSE_MS);
  }
}

async function getDocument(collectionName, docId) {
  const token = isProduction ? await getFirebaseAccessToken() : null;
  if (isProduction && !token) return null;

  const res = await fetch(`${firestoreDocumentsUrl}/${collectionName}/${docId}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });

  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Firestore REST read failed: ${res.status} ${await res.text()}`);
  const json = await res.json();
  return json.fields || null;
}

export {
  getDocument,
  upsertDocument,
  upsertDocuments
};