import fs from 'fs';
import path from 'path';
import '../env.js';
import { KNOWN_TEAM_ROSTER, consolidateDualLegs, syncTwilioRecordings24x7 } from '../routes/twilio.js';
import { upsertDocuments } from '../firebaseRest.js';

const cleanDigits = (v) => String(v || '').replace(/[^\d]/g, '').slice(-8);

async function main() {
  console.log('🚀 [Repair & Sync] Starting deep repair of call records for Blaze plan...');
  const jsonPath = path.join(process.cwd(), 'server', 'data', 'twilio_recordings.json');
  if (!fs.existsSync(jsonPath)) {
    console.error('File not found:', jsonPath);
    return;
  }

  const rawData = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  console.log(`[Repair & Sync] Loaded ${rawData.length} records from disk mirror.`);

  let repairedCount = 0;
  let inboundCount = 0;
  let outboundCount = 0;

  for (const r of rawData) {
    let cleanFrom = (r.from || '').includes('sip:') ? r.from.split('@')[0].replace('sip:', '') : (r.from || '');
    let cleanTo = (r.to || '').includes('sip:') ? r.to.split('@')[0].replace('sip:', '') : (r.to || '');

    const fromDigits = cleanDigits(cleanFrom);
    const toDigits = cleanDigits(cleanTo);
    const assignedDigits = cleanDigits(r.assignedNumber);

    const matchedRep = KNOWN_TEAM_ROSTER.find(m => {
      const mDigits = cleanDigits(m.phone);
      return mDigits && (fromDigits === mDigits || toDigits === mDigits || assignedDigits === mDigits);
    });

    if (matchedRep) {
      const repDigits = cleanDigits(matchedRep.phone);
      let isOutbound = false;

      if (fromDigits === repDigits || (r.from && r.from.startsWith('client:'))) {
        isOutbound = true;
      } else if (toDigits === repDigits) {
        isOutbound = false;
      } else if (r.direction === 'outbound' || r.type === 'outbound') {
        isOutbound = true;
      } else {
        isOutbound = false;
      }

      let externalNumber = isOutbound ? cleanTo : cleanFrom;
      let internalNumber = isOutbound ? cleanFrom : cleanTo;
      if (!internalNumber || internalNumber === externalNumber) internalNumber = matchedRep.phone;
      if (cleanDigits(externalNumber) === repDigits) {
        externalNumber = cleanDigits(cleanFrom) !== repDigits ? cleanFrom : cleanTo;
      }
      if (externalNumber && externalNumber.includes('@')) externalNumber = externalNumber.split('@')[0];
      externalNumber = (externalNumber || '').replace('sip:', '').replace('client:', '');

      r.direction = isOutbound ? 'outbound' : 'inbound';
      r.type = isOutbound ? 'outbound' : 'inbound';
      r.phoneNumber = externalNumber || 'Unknown';
      r.from = isOutbound ? internalNumber : externalNumber;
      r.to = isOutbound ? externalNumber : internalNumber;
      r.assignedNumber = matchedRep.phone;
      r.userId = matchedRep.uid;
      r.userName = matchedRep.name;
      r.userEmail = matchedRep.email;

      repairedCount++;
      if (isOutbound) outboundCount++; else inboundCount++;
    } else {
      // Company line attribution
      if (fromDigits.includes('168100') || toDigits.includes('497107') || assignedDigits.includes('168100')) {
        r.userId = 'company_line';
        r.userName = 'Hume Freight Team';
        r.userEmail = 'operations@humefreight.com.au';
      }
    }
  }

  console.log(`[Repair & Sync] Successfully repaired ${repairedCount} calls (${inboundCount} Inbound, ${outboundCount} Outbound).`);

  // Consolidate dual legs and sort
  const consolidated = consolidateDualLegs(rawData);
  consolidated.sort((a, b) => new Date(b.timestamp || b.dateCreated || 0).getTime() - new Date(a.timestamp || a.dateCreated || 0).getTime());

  fs.writeFileSync(jsonPath, JSON.stringify(consolidated, null, 2), 'utf8');
  console.log(`[Repair & Sync] Saved ${consolidated.length} consolidated calls back to disk.`);

  // Print rep breakdown
  const byRep = {};
  for (const r of consolidated) {
    byRep[r.userName] = (byRep[r.userName] || 0) + 1;
  }
  console.log('[Repair & Sync] Rep Breakdown:', byRep);

  // Sync to Twilio live to pull latest calls & recordings
  console.log('[Repair & Sync] Triggering full Twilio sync to pull newest calls & recordings...');
  try {
    const liveSync = await syncTwilioRecordings24x7({ forceAll: true });
    console.log(`[Repair & Sync] Live Twilio sync complete:`, liveSync.message || `${liveSync.recordings?.length || 0} calls verified.`);
  } catch (syncErr) {
    console.warn('[Repair & Sync] Live Twilio sync note:', syncErr.message);
  }

  // Batch upload to Firestore
  console.log('[Repair & Sync] Uploading repaired records to Firestore (Blaze plan)...');
  const freshData = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const uploadBatch = freshData.slice(0, 500); // Upload latest 500 records into Firestore for instant CRM hydration
  console.log(`[Repair & Sync] Uploading ${uploadBatch.length} records into Firestore call_logs collection...`);
  try {
    await upsertDocuments('call_logs', uploadBatch);
    console.log('✅ [Repair & Sync] Firestore batch upload successful!');
  } catch (fsErr) {
    console.error('❌ [Repair & Sync] Firestore upload error:', fsErr.message);
  }

  console.log('🎉 [Repair & Sync] All done!');
}

main().catch(console.error);
