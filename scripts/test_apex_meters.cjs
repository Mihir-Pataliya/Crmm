require('dotenv').config({ path: 'server/.env' });
const { ApexClient } = require('./server/integrations/apexQuote');

async function testSweep() {
  const client = new ApexClient({
    baseUrl: 'https://portal.transvirtual.com',
    username: process.env.APEX_USERNAME,
    password: process.env.APEX_PASSWORD,
    customer: process.env.APEX_CUSTOMER,
    lockCredentials: false,
    carrierLabel: 'Apex'
  });
  await client.login({ force: true });
  
  const payloadCM = {
    IdConsignment: "0", SenderIdSuburb: "168", "SenderIdSuburb-auto": "Brisbane Adelaide Street QLD, 4000",
    ReceiverIdSuburb: "3746", "ReceiverIdSuburb-auto": "Cairns QLD, 4870", IsPickupRequest: "true",
    "Rows[0].Qty": "2", "Rows[0].Description": "Pallet", "Rows[0].Weight": "500",
    "Rows[0].Length": "120", "Rows[0].Width": "120", "Rows[0].Height": "120"
  };
  
  const payloadM = { ...payloadCM, "Rows[0].Length": "1.2", "Rows[0].Width": "1.2", "Rows[0].Height": "1.2" };

  let resCM = await client.getQuoteRaw(payloadCM);
  let parsedCM = client.parseQuoteHtml(resCM.html, { Pickup_Date: '30/06/2026' });
  console.log(`Apex CM (120) =>`, parsedCM.quotes.map(q => q.price_inc).join(', '));

  let resM = await client.getQuoteRaw(payloadM);
  let parsedM = client.parseQuoteHtml(resM.html, { Pickup_Date: '30/06/2026' });
  console.log(`Apex M (1.2) =>`, parsedM.quotes.map(q => q.price_inc).join(', '));
}
testSweep().catch(console.error);
