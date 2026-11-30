/**
 * sync-sms.cjs
 * Fetches ALL SMS from Twilio and writes them to Firestore using the Twilio Node SDK.
 * Run from: /server directory (has twilio & dotenv installed)
 */
require('dotenv').config();
const twilio = require('twilio');
const fs = require('fs');
const path = require('path');
const os = require('os');
const firebaseEnvironment = require('./firebaseEnvironment.cjs');

const accountSid = process.env.TWILIO_ACCOUNT_SID;
const authToken = process.env.TWILIO_AUTH_TOKEN;

if (!accountSid || !authToken) {
  console.error('Missing TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN in .env');
  process.exit(1);
}

let firebaseToken = '';
if (firebaseEnvironment.isProduction) {
  const configPath = path.join(os.homedir(), '.config/configstore/firebase-tools.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    firebaseToken = parsed.tokens?.access_token || '';
  } catch (e) {
    console.error('Failed to read Firebase token:', e.message);
    process.exit(1);
  }

  if (!firebaseToken) {
    console.error('No Firebase access token found. Run: npx firebase-tools login');
    process.exit(1);
  }
}

const FIRESTORE_BASE = firebaseEnvironment.firestoreDocumentsUrl;

const TELEPHONY_MAP = {
  '+61361635013': 'LIELG2TLUpSbLHDoaCMlb1wi7ec2', // admin
  '+61468008008': 'i9s07c19SwWmybKsU31kAWMOXkw2', // operations
  '+61468008308': 'dh9SiuW5kAh1XFrObhMCbxeRkmA3', // bookings
  '+61482086541': '6jIHGmNddCWpkmI8Nhxw9PT4DIE3'  // sales
};

function findOwner(number) {
  if (!number) return 'unassigned';
  // Direct exact match first (e.g. +61468008308)
  if (TELEPHONY_MAP[number]) return TELEPHONY_MAP[number];
  // Normalise: strip non-digits and try matching last 9 digits
  const clean = number.replace(/\D/g, '');
  for (const [did, uid] of Object.entries(TELEPHONY_MAP)) {
    const cleanDid = did.replace(/\D/g, '');
    if (clean === cleanDid) return uid;
  }
  return 'unassigned';
}

async function upsertMessage(sid, data) {
  const url = `${FIRESTORE_BASE}/messages/${sid}`;
  const fields = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'number') fields[k] = { doubleValue: v };
    else if (typeof v === 'boolean') fields[k] = { booleanValue: v };
    else fields[k] = { stringValue: String(v) };
  }
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      ...(firebaseToken ? { 'Authorization': `Bearer ${firebaseToken}` } : {}),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ fields })
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Firestore write failed (${res.status}): ${body.substring(0, 200)}`);
  }
}

async function run() {
  const client = twilio(accountSid, authToken);
  const ninetyDaysAgo = new Date();
  ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

  console.log(`Fetching SMS from Twilio (last 90 days, from ${ninetyDaysAgo.toDateString()})...`);

  let written = 0;
  let failed = 0;
  let pageNum = 0;

  let page = await client.messages.page({ dateSentAfter: ninetyDaysAgo, pageSize: 100 });

  while (page) {
    pageNum++;
    const batch = page.instances;
    console.log(`  Page ${pageNum}: ${batch.length} messages`);

    for (const msg of batch) {
      const isOutbound = msg.direction.includes('outbound');
      const externalNumber = isOutbound ? msg.to : msg.from;
      const internalNumber = isOutbound ? msg.from : msg.to;
      const ownerUid = findOwner(internalNumber);

      const docData = {
        phoneNumber: externalNumber || 'Unknown',
        contactName: 'Twilio Contact',
        direction: isOutbound ? 'outbound' : 'inbound',
        timestamp: new Date(msg.dateSent || msg.dateCreated).toISOString(),
        text: msg.body || '',
        status: msg.status || '',
        userId: ownerUid,
        source: 'Twilio Sync'
      };

      try {
        await upsertMessage(msg.sid, docData);
        written++;
      } catch (err) {
        console.error(`  Failed ${msg.sid}: ${err.message}`);
        failed++;
      }
    }

    console.log(`  ✓ Written so far: ${written} | Failed: ${failed}`);

    if (page.nextPageUrl) {
      page = await page.nextPage();
    } else {
      break;
    }
  }

  console.log(`\n=== SMS SYNC COMPLETE ===`);
  console.log(`Total written: ${written} | Total failed: ${failed}`);
}

run().catch(err => {
  console.error('Fatal error:', err.message);
  process.exit(1);
});
