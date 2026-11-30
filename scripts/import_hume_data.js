// Import script using Firebase Admin SDK - much more reliable for bulk writes
import admin from 'firebase-admin';
import fs from 'fs';
import path from 'path';
import firebaseEnvironment from '../server/firebaseEnvironment.cjs';

admin.initializeApp(firebaseEnvironment.isProduction
  ? {
      credential: admin.credential.applicationDefault(),
      projectId: firebaseEnvironment.projectId
    }
  : { projectId: firebaseEnvironment.projectId });
const db = admin.firestore();

function parseCsv(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split('\n');
  const headers = lines[0].split(',').map(h => h.replace(/^"|"$/g, '').trim());
  const results = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    // Handle quoted CSV fields
    const values = [];
    let current = '';
    let inQuotes = false;
    for (const ch of lines[i]) {
      if (ch === '"') { inQuotes = !inQuotes; }
      else if (ch === ',' && !inQuotes) { values.push(current.trim()); current = ''; }
      else { current += ch; }
    }
    values.push(current.trim());
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = (values[idx] || '').replace(/^"|"$/g, '').trim(); });
    results.push(obj);
  }
  return results;
}

// Clean object - remove empty strings and convert numbers
function clean(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'string' && v.trim() === '') continue;
    if (typeof v === 'number' && isNaN(v)) continue;
    out[k] = v;
  }
  return out;
}

async function batchInsert(collectionName, items) {
  const CHUNK = 400; // Firestore batch limit is 500
  let total = 0;
  for (let i = 0; i < items.length; i += CHUNK) {
    const batch = db.batch();
    const chunk = items.slice(i, i + CHUNK);
    for (const item of chunk) {
      const ref = db.collection(collectionName).doc();
      batch.set(ref, item);
    }
    await batch.commit();
    total += chunk.length;
    console.log(`  → Inserted ${total}/${items.length} into ${collectionName}`);
  }
}

const BASE = '/Users/ankur/Downloads/humeprofit';

async function run() {
  // 1. Truckies → contacts (type: carrier)
  const truckiesPath = path.join(BASE, ' Truckies info-Table 1.csv');
  if (fs.existsSync(truckiesPath)) {
    const rows = parseCsv(truckiesPath);
    console.log(`\nParsed ${rows.length} truckies`);
    const docs = rows
      .filter(r => r['Company Name'] || r['Contact Person'])
      .map(r => clean({
        type: 'carrier',
        company: r['Company Name'] || '',
        name: r['Contact Person'] || r['Company Name'] || 'Unknown',
        phone: r['Contact Number'] || '',
        email: r['Email'] || '',
        website: r['website'] || '',
        location: r['State'] || '',
        notes: r['Truck'] ? `Truck: ${r['Truck']}` : '',
        status: 'Active',
        source: 'Hume Import',
        userId: 'unassigned',
        createdAt: new Date().toISOString(),
      }));
    await batchInsert('contacts', docs);
    console.log(`✓ ${docs.length} carriers imported`);
  } else {
    console.log('⚠ Truckies CSV not found');
  }

  // 2. Leads → contacts (type: lead)
  const leadsPath = path.join(BASE, 'Data for calls-Table 1.csv');
  if (fs.existsSync(leadsPath)) {
    const rows = parseCsv(leadsPath);
    console.log(`\nParsed ${rows.length} leads`);
    const docs = rows
      .filter(r => r['Company name'] || r['Phone number'])
      .map(r => {
        const loc = [r['Street address'], r['City'], r['State/Region']].filter(Boolean).join(', ');
        return clean({
          type: 'lead',
          company: r['Company name'] || '',
          name: r['Company name'] || 'Unknown',
          phone: r['Phone number'] || '',
          website: r['Company domain name'] || '',
          location: loc || '',
          industry: r['Industry'] || r['Google Maps Category'] || '',
          notes: r['Remarks'] ? `Remarks: ${r['Remarks']}` : '',
          status: 'New',
          source: 'Hume Import',
          userId: 'unassigned',
          createdAt: new Date().toISOString(),
        });
      });
    await batchInsert('contacts', docs);
    console.log(`✓ ${docs.length} leads imported`);
  } else {
    console.log('⚠ Leads CSV not found');
  }

  // 3. Jobs → deals
  const jobsPath = path.join(BASE, 'All Jobs-Table 1.csv');
  if (fs.existsSync(jobsPath)) {
    const rows = parseCsv(jobsPath);
    console.log(`\nParsed ${rows.length} jobs`);
    const docs = rows
      .filter(r => r['Job No.'])
      .map(r => {
        const amount = parseFloat((r['Cx price'] || '0').replace(/[^\d.-]/g, '')) || 0;
        const rawStatus = (r['Status'] || '').toLowerCase();
        let stage = 'Qualified to Buy';
        if (rawStatus.includes('complete')) stage = 'Closed Won';
        else if (rawStatus.includes('transit') || rawStatus.includes('picked')) stage = 'Contract Sent';
        else if (rawStatus.includes('booked')) stage = 'Decision Maker Bought-In';
        return clean({
          name: `Job ${r['Job No.']} – ${r['Platform'] || 'Direct'}`,
          clientName: r['Platform'] || '',
          amount,
          stage,
          closeDate: new Date().toISOString().split('T')[0],
          ownerName: r['Sales'] || r['Book'] || 'Unassigned',
          ownerAvatar: '',
          userId: 'unassigned',
          origin: r['Pickup'] || '',
          destination: r['ETA'] || '',
          freightType: r['Freight'] || r['Frieght '] || '',
          source: 'Hume Import',
          createdAt: new Date().toISOString(),
        });
      });
    await batchInsert('deals', docs);
    console.log(`✓ ${docs.length} jobs imported as deals`);
  } else {
    console.log('⚠ Jobs CSV not found');
  }

  console.log('\n🎉 Migration complete!');
  process.exit(0);
}

run().catch(e => {
  console.error('Fatal:', e.message);
  process.exit(1);
});
