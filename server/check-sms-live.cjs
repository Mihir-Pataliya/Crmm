const twilio = require('twilio');

// Credentials come from env only — never commit them to source.
const accountSid = process.env.TWILIO_ACCOUNT_SID;
const authToken = process.env.TWILIO_AUTH_TOKEN;
if (!accountSid || !authToken) {
  console.error('Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in your env before running this script.');
  process.exit(1);
}
const client = twilio(accountSid, authToken);

async function run() {
  const ninetyDaysAgo = new Date();
  ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

  console.log("Fetching SMS from Twilio API directly...");
  let smsPage = await client.messages.page({
    dateSentAfter: ninetyDaysAgo,
    pageSize: 1000
  });

  let bookingsSms = [];
  let uniqueNumbers = new Set();

  while (smsPage) {
    smsPage.instances.forEach(msg => {
      // Bookings DID: +61468008308
      if (msg.from === '+61468008308') {
        bookingsSms.push(msg);
        uniqueNumbers.add(msg.to);
      } else if (msg.to === '+61468008308') {
        bookingsSms.push(msg);
        uniqueNumbers.add(msg.from);
      }
    });

    if (smsPage.nextPageUrl) {
      smsPage = await smsPage.nextPage();
    } else {
      break;
    }
  }

  console.log(`Total SMS for Bookings (+61468008308) in Twilio: ${bookingsSms.length}`);
  console.log(`Unique contacts they texted: ${uniqueNumbers.size}`);
  console.log(`Contacts: ${Array.from(uniqueNumbers).join(', ')}`);
}

run().catch(console.error);
