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

client.incomingPhoneNumbers.list()
  .then(numbers => {
    console.log(`Total phone numbers in Twilio account: ${numbers.length}`);
    numbers.forEach(num => {
      console.log(`Phone: ${num.phoneNumber}, Voice URL: ${num.voiceUrl}, Voice App SID: ${num.voiceApplicationSid}, SMS URL: ${num.smsUrl}`);
    });
    process.exit(0);
  })
  .catch(err => {
    console.error(err);
    process.exit(1);
  });
