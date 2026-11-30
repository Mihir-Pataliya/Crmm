/**
 * debug-sms-numbers.cjs - Check what from/to numbers Twilio actually returns for first 5 messages
 */
require('dotenv').config();
const twilio = require('twilio');

const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

const TELEPHONY_MAP = {
  '+61361635013': 'admin',
  '+61468008008': 'operations',
  '+61468008308': 'bookings',
  '+61482086541': 'sales'
};

async function run() {
  const ninetyDaysAgo = new Date();
  ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

  const page = await client.messages.page({ dateSentAfter: ninetyDaysAgo, pageSize: 20 });
  
  console.log('Sample of first 20 messages from Twilio:\n');
  page.instances.forEach(msg => {
    const isOutbound = msg.direction.includes('outbound');
    const internalNumber = isOutbound ? msg.from : msg.to;
    const owner = TELEPHONY_MAP[internalNumber] || 'UNASSIGNED';
    console.log(`SID: ${msg.sid.substring(0,12)}... | dir: ${msg.direction.padEnd(20)} | from: ${(msg.from||'').padEnd(15)} | to: ${(msg.to||'').padEnd(15)} | internal: ${internalNumber} → ${owner}`);
  });
}

run().catch(console.error);
