require('dotenv').config({ path: 'server/.env' });
const { ApexClient } = require('./server/integrations/apexQuote');

async function testSweep() {
  const client = new ApexClient({
    baseUrl: 'https://portal.transvirtual.com',
    username: process.env.LOCALFREIGHT_PORTAL_USERNAME || 'humef@local',
    password: process.env.LOCALFREIGHT_PORTAL_PASSWORD || 'humef123!@#',
    customer: process.env.LOCALFREIGHT_PORTAL_CUSTOMER || 'Hume Freight',
    lockCredentials: true,
    carrierLabel: 'Localfreight'
  });
  await client.login({ force: true });
  
  const payload = {
    IdConsignment: "0", SenderIdSuburb: "168", "SenderIdSuburb-auto": "Brisbane Adelaide Street QLD, 4000",
    ReceiverIdSuburb: "3746", "ReceiverIdSuburb-auto": "Cairns QLD, 4870", IsPickupRequest: "true",
    "Rows[0].Qty": "2", "Rows[0].Description": "Pallet", "Rows[0].Weight": "2000",
    "Rows[0].Length": "1.2", "Rows[0].Width": "1.2", "Rows[0].Height": "1.2"
  };
  const { html } = await client.getQuoteRaw(payload);
  const parsed = client.parseQuoteHtml(html, { Pickup_Date: '30/06/2026' });
  console.log(`Weight 2000 (qty 2) =>`, parsed.quotes[0]?.price_inc);
}
testSweep().catch(console.error);
