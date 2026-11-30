import fs from 'fs';
import path from 'path';
import twilio from 'twilio';

// Manually parse server/.env
const envPath = path.join(import.meta.dirname, '.env');
if (fs.existsSync(envPath)) {
  const env = fs.readFileSync(envPath, 'utf8');
  env.split('\n').forEach(line => {
    const parts = line.split('=');
    if (parts.length >= 2) {
      const key = parts[0].trim();
      const val = parts.slice(1).join('=').trim();
      process.env[key] = val;
    }
  });
}

const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

async function run() {
  try {
    const salesNo = '+61482086541';
    console.log(`Filtering messages for ${salesNo} between June 5, 2026 and June 8, 2026...`);
    
    const msgsTo = await client.messages.list({ to: salesNo, limit: 150 });
    const msgsFrom = await client.messages.list({ from: salesNo, limit: 150 });
    const allMsgs = [...msgsTo, ...msgsFrom];
    
    const startDate = new Date('2026-06-05T00:00:00Z');
    const endDate = new Date('2026-06-08T00:00:00Z');
    
    const rangeMsgs = allMsgs.filter(m => {
      const d = new Date(m.dateCreated);
      return d >= startDate && d <= endDate;
    });
    
    const dedupedMsgs = [];
    const seenMsgSids = new Set();
    rangeMsgs.forEach(m => {
      if (!seenMsgSids.has(m.sid)) {
        seenMsgSids.add(m.sid);
        dedupedMsgs.push(m);
      }
    });
    
    dedupedMsgs.sort((a, b) => new Date(b.dateCreated).getTime() - new Date(a.dateCreated).getTime());
    
    console.log(`Found ${dedupedMsgs.length} messages in date range:`);
    dedupedMsgs.forEach(m => {
      console.log(`- SID: ${m.sid} | Date: ${m.dateCreated.toISOString()} | From: ${m.from} | To: ${m.to} | Direction: ${m.direction} | Body: "${m.body.replace(/\n/g, ' ')}"`);
    });
  } catch (err) {
    console.error('Error:', err);
  }
}

run();
