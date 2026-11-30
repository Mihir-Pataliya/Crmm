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
    console.log(`Filtering calls and messages for ${salesNo} between June 2, 2026 and June 8, 2026...`);
    
    // Fetch calls (no limit or high limit, filtering will be done locally for exact range)
    const callsTo = await client.calls.list({ to: salesNo, limit: 100 });
    const callsFrom = await client.calls.list({ from: salesNo, limit: 100 });
    const allCalls = [...callsTo, ...callsFrom];
    
    const startDate = new Date('2026-06-02T00:00:00Z');
    const endDate = new Date('2026-06-08T00:00:00Z');
    
    const rangeCalls = allCalls.filter(c => {
      const d = new Date(c.startTime);
      return d >= startDate && d <= endDate;
    });
    
    // Deduplicate calls by SID
    const dedupedCalls = [];
    const seenCallSids = new Set();
    rangeCalls.forEach(c => {
      if (!seenCallSids.has(c.sid)) {
        seenCallSids.add(c.sid);
        dedupedCalls.push(c);
      }
    });
    
    dedupedCalls.sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime());
    
    console.log(`\nFound ${dedupedCalls.length} calls in date range:`);
    dedupedCalls.forEach(c => {
      console.log(`- SID: ${c.sid} | Date: ${c.startTime.toISOString()} | From: ${c.from} | To: ${c.to} | Direction: ${c.direction} | Status: ${c.status}`);
    });
    
    // Fetch messages in range
    const msgsTo = await client.messages.list({ to: salesNo, limit: 100 });
    const msgsFrom = await client.messages.list({ from: salesNo, limit: 100 });
    const allMsgs = [...msgsTo, ...msgsFrom];
    
    const rangeMsgs = allMsgs.filter(m => {
      const d = new Date(m.dateCreated);
      return d >= startDate && d <= endDate;
    });
    
    // Deduplicate messages by SID
    const dedupedMsgs = [];
    const seenMsgSids = new Set();
    rangeMsgs.forEach(m => {
      if (!seenMsgSids.has(m.sid)) {
        seenMsgSids.add(m.sid);
        dedupedMsgs.push(m);
      }
    });
    
    dedupedMsgs.sort((a, b) => new Date(b.dateCreated).getTime() - new Date(a.dateCreated).getTime());
    
    console.log(`\nFound ${dedupedMsgs.length} messages in date range:`);
    dedupedMsgs.forEach(m => {
      console.log(`- SID: ${m.sid} | Date: ${m.dateCreated.toISOString()} | From: ${m.from} | To: ${m.to} | Direction: ${m.direction} | Body: "${m.body.replace(/\n/g, ' ')}"`);
    });
    
  } catch (err) {
    console.error('Error:', err);
  }
}

run();
