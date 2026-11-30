/**
 * wipe_and_reimport.js
 * Deletes ALL docs from freight_jobs via Firestore REST API, then re-imports
 * 381 rows from the Excel sheet with correct platform names.
 */
import xlsx from 'xlsx';
import fs from 'fs';
import os from 'os';
import path from 'path';
import firebaseEnvironment from './firebaseEnvironment.cjs';

const { isProduction, projectId, firestoreApiRoot, firestoreDocumentsUrl } = firebaseEnvironment;
const FILE_PATH  = '/Users/ankur/Downloads/gen:ds/HUME FREIGHT.xlsx';
const CARWYN_UID = '6jIHGmNddCWpkmI8Nhxw9PT4DIE3';

// ── Firebase auth (same as firebaseRest.js) ────────────────────────────────
const CLI_CLIENT_ID = process.env.FIREBASE_CLI_CLIENT_ID || '';
const CLI_CLIENT_SECRET = process.env.FIREBASE_CLI_CLIENT_SECRET || '';
let cachedToken = '', cachedExpiry = 0;

function readRefreshToken() {
  const p = path.join(os.homedir(), '.config/configstore/firebase-tools.json');
  try { return JSON.parse(fs.readFileSync(p, 'utf8')).tokens?.refresh_token; } catch { return null; }
}

async function getToken() {
  if (!isProduction) return null;
  if (!CLI_CLIENT_ID || !CLI_CLIENT_SECRET) {
    throw new Error('FIREBASE_CLI_CLIENT_ID and FIREBASE_CLI_CLIENT_SECRET are required for production import.');
  }
  if (cachedToken && Date.now() < cachedExpiry - 60000) return cachedToken;
  const rt = readRefreshToken();
  if (!rt) throw new Error('Firebase CLI refresh token not found. Run: firebase login');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLI_CLIENT_ID, client_secret: CLI_CLIENT_SECRET,
      refresh_token: rt, grant_type: 'refresh_token'
    }).toString()
  });
  if (!r.ok) throw new Error(`Token refresh failed: ${await r.text()}`);
  const d = await r.json();
  cachedToken = d.access_token;
  cachedExpiry = Date.now() + (d.expires_in || 3600) * 1000;
  return cachedToken;
}

const BASE = firestoreDocumentsUrl;

async function listAllDocs(collection, pageToken) {
  const token = await getToken();
  let url = `${BASE}/${collection}?pageSize=300`;
  if (pageToken) url += `&pageToken=${encodeURIComponent(pageToken)}`;
  const r = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!r.ok) throw new Error(`List failed: ${await r.text()}`);
  return r.json();
}

async function deleteDoc(docName) {
  const token = await getToken();
  // docName is the full resource name, e.g. projects/.../documents/freight_jobs/job_123
  const url = `${firestoreApiRoot}/${docName}`;
  const r = await fetch(url, {
    method: 'DELETE',
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
  // 404 means already gone — that's fine
  if (!r.ok && r.status !== 404) {
    throw new Error(`DELETE ${docName} failed: ${r.status} ${await r.text()}`);
  }
}

// ── Excel helpers ──────────────────────────────────────────────────────────
function excelDateToISO(serial) {
  if (!serial || typeof serial !== 'number') return null;
  const d = new Date((serial - 25569) * 86400 * 1000);
  return d.toISOString();
}

function toFirestoreValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFirestoreValue) } };
  if (typeof v === 'object') return { mapValue: { fields: toFields(v) } };
  return { stringValue: String(v) };
}
function toFields(obj) {
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, toFirestoreValue(v)]));
}

async function upsertDoc(collection, docId, data) {
  const token = await getToken();
  const name  = `projects/${projectId}/databases/(default)/documents/${collection}/${docId}`;
  const r = await fetch(`${BASE}:commit`, {
    method: 'POST',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ writes: [{ update: { name, fields: toFields(data) }, updateMask: { fieldPaths: Object.keys(data) } }] })
  });
  if (!r.ok) throw new Error(`Write failed: ${await r.text()}`);
}

// ── Main ───────────────────────────────────────────────────────────────────
async function run() {

  // STEP 1: Wipe all freight_jobs
  console.log('Step 1: Wiping all freight_jobs...');
  let totalDeleted = 0;
  let pageToken = null;

  while (true) {
    const res = await listAllDocs('freight_jobs', pageToken);
    const docs = res.documents || [];
    if (docs.length === 0) break;

    const names = docs.map(d => d.name);
    for (const name of names) {
      await deleteDoc(name);
    }
    totalDeleted += docs.length;
    console.log(`  Deleted ${totalDeleted} docs so far...`);

    if (!res.nextPageToken) break;
    pageToken = res.nextPageToken;
    await new Promise(r => setTimeout(r, 200));
  }
  console.log(`  ✓ Wiped ${totalDeleted} documents.\n`);

  // STEP 2: Import 381 jobs
  console.log('Step 2: Reading Excel...');
  const wb    = xlsx.readFile(FILE_PATH);
  const sheet = wb.Sheets['All Jobs'];
  if (!sheet) throw new Error("'All Jobs' sheet not found");
  const rows  = xlsx.utils.sheet_to_json(sheet);
  console.log(`  Parsed ${rows.length} rows.\n`);

  const platformMap = {
    'B2B': 'B2B', 'Truckit': 'Truckit', 'Truck IT': 'Truckit', 'Truck it': 'Truckit',
    'Loadshift': 'Loadshift', 'Loadshift ': 'Loadshift',
  };
  const statusMap = { 'Complete': 'delivered', 'Cancel': 'cancelled', 'Booked': 'booked' };

  let count = 0;
  for (const row of rows) {
    try {
      const jobRef = row['Job No.'];
      if (!jobRef) continue;

      const salesPerson  = (row['Sales'] || '').trim();
      const assignedToId = salesPerson.toLowerCase().includes('carwyn') ? CARWYN_UID : '';

      const customerPrice = Number(row['Cx price']) || 0;
      const carrierCost   = Number(row['Frieght ']) || 0;
      const profit        = customerPrice - carrierCost;

      const rawStatus = (row['Status'] || '').trim();
      let status = statusMap[rawStatus] || 'pending';
      if (rawStatus.toLowerCase().includes('transit'))  status = 'in_transit';
      if (rawStatus.toLowerCase().includes('deliver'))  status = 'delivered';
      if (rawStatus.toLowerCase().includes('complet'))  status = 'delivered';

      const rawPlatform = (row['Platform'] || '').trim();
      const platform    = platformMap[rawPlatform] || rawPlatform || 'Other';

      const data = {
        jobRef:         String(jobRef),
        assignedTo:     salesPerson,
        assignedToId,
        platform,
        bookedDate:     excelDateToISO(row['Book']),
        pickupDate:     excelDateToISO(row['Pickup']),
        etaDate:        excelDateToISO(row['ETA']),
        carrier:        (row['Freight'] || '').toString().trim(),
        status,
        customerPrice,
        carrierCost,
        profit,
        trackingNumber: (row['Tracking '] || '').toString().trim(),
        trackingLink:   (row['Tracking link'] || '').toString().trim(),
        portalLink:     (row['Portal Link'] || '').toString().trim(),
        createdAt:      new Date().toISOString(),
        updatedAt:      new Date().toISOString(),
      };

      // Stable doc ID — no random suffix so re-runs never duplicate
      const safeRef = String(jobRef).replace(/[^a-zA-Z0-9_-]/g, '_');
      const docId   = `job_${safeRef}`;

      await upsertDoc('freight_jobs', docId, data);
      count++;
      if (count % 20 === 0) console.log(`  Uploaded ${count}/${rows.length} jobs...`);

      await new Promise(r => setTimeout(r, 40)); // gentle rate limiting
    } catch (err) {
      console.error(`  Error on row:`, err.message);
    }
  }

  console.log(`\n✅ Done! Uploaded ${count} jobs.`);
}

run().catch(err => { console.error('Fatal:', err); process.exit(1); });
