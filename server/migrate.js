import fs from 'fs';
import os from 'os';
import path from 'path';
import firebaseEnvironment from './firebaseEnvironment.cjs';

const { isProduction, firestoreDocumentsUrl } = firebaseEnvironment;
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
    throw new Error('FIREBASE_CLI_CLIENT_ID and FIREBASE_CLI_CLIENT_SECRET are required for production migration.');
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

async function run() {
  console.log('Fetching freight_jobs...');
  let docs = [];
  let pageToken = '';
  do {
    const res = await listAllDocs('freight_jobs', pageToken);
    if (res.documents) docs.push(...res.documents);
    pageToken = res.nextPageToken;
  } while (pageToken);

  console.log(`Fetched ${docs.length} total jobs.`);

  const writes = [];

  for (const doc of docs) {
    const fields = doc.fields || {};
    const updates = {};
    const updatePaths = [];

    if (fields.createdAt && fields.createdAt.stringValue) {
      updates.createdAt = { timestampValue: fields.createdAt.stringValue };
      updatePaths.push('createdAt');
    }
    if (fields.updatedAt && fields.updatedAt.stringValue) {
      updates.updatedAt = { timestampValue: fields.updatedAt.stringValue };
      updatePaths.push('updatedAt');
    }
    if (fields.date && fields.date.stringValue) {
      // The date field in profit_ledger is usually a string, but let's just stick to createdAt and updatedAt
    }

    if (updatePaths.length > 0) {
      writes.push({
        update: {
          name: doc.name,
          fields: updates
        },
        updateMask: {
          fieldPaths: updatePaths
        }
      });
    }
  }

  console.log(`Found ${writes.length} jobs to migrate.`);

  if (writes.length > 0) {
    const token = await getToken();
    
    // Commit in batches of 400
    for (let i = 0; i < writes.length; i += 400) {
      const batch = writes.slice(i, i + 400);
      const r = await fetch(`${BASE}:commit`, {
        method: 'POST',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ writes: batch })
      });
      if (!r.ok) {
        console.error(`Batch commit failed: ${await r.text()}`);
      } else {
        console.log(`Successfully migrated batch of ${batch.length}`);
      }
    }
  }
}

run().catch(console.error);
