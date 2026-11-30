import fs from 'fs';
import path from 'path';
import { upsertDocument } from '../firebaseRest.js';

const LEADS_FILE_PATH = path.join(process.cwd(), 'server', 'data', 'cold_calling_leads.json');
const CONTACTS_FILE_PATH = path.join(process.cwd(), 'server', 'data', 'contacts.json');

async function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

export async function syncLeadsToFirestore() {
  if (!fs.existsSync(LEADS_FILE_PATH) || !fs.existsSync(CONTACTS_FILE_PATH)) {
    console.log('[Lead Sync] JSON files not found. Skipping Firestore sync.');
    return { success: false, reason: 'files_missing' };
  }

  const leads = JSON.parse(fs.readFileSync(LEADS_FILE_PATH, 'utf8'));
  const contacts = JSON.parse(fs.readFileSync(CONTACTS_FILE_PATH, 'utf8'));

  console.log(`[Lead Sync] Attempting to sync ${leads.length} leads and ${contacts.length} contacts to Firestore...`);

  let leadsSynced = 0;
  let contactsSynced = 0;
  let quotaHit = false;

  for (const lead of leads) {
    if (quotaHit) break;
    try {
      await upsertDocument('cold_calling_leads', lead.id, lead);
      leadsSynced++;
      await delay(100);
    } catch (err) {
      if (err.message && err.message.includes('429')) {
        console.log('[Lead Sync] Firestore daily write quota currently reached (429). Local JSON & backend API serving active.');
        quotaHit = true;
        break;
      }
      console.warn(`[Lead Sync] Failed to sync lead ${lead.id}:`, err.message);
    }
  }

  for (const contact of contacts) {
    if (quotaHit) break;
    try {
      await upsertDocument('contacts', contact.id, contact);
      contactsSynced++;
      await delay(100);
    } catch (err) {
      if (err.message && err.message.includes('429')) {
        quotaHit = true;
        break;
      }
      console.warn(`[Lead Sync] Failed to sync contact ${contact.id}:`, err.message);
    }
  }

  console.log(`[Lead Sync] Finished sync run. Leads synced: ${leadsSynced}/${leads.length}. Contacts synced: ${contactsSynced}/${contacts.length}.`);
  return { success: true, leadsSynced, contactsSynced, quotaHit };
}

if (process.argv[1] && process.argv[1].endsWith('sync_leads_to_firestore.js')) {
  syncLeadsToFirestore().then(res => {
    console.log('[Lead Sync] Result:', res);
    process.exit(0);
  }).catch(err => {
    console.error('[Lead Sync] Fatal error:', err);
    process.exit(1);
  });
}
