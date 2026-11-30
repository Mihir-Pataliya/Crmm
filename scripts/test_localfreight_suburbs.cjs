require('dotenv').config({ path: 'server/.env' });
const { ApexClient } = require('./server/integrations/apexQuote');

async function test() {
  const client = new ApexClient({
    baseUrl: 'https://portal.transvirtual.com',
    username: process.env.LOCALFREIGHT_PORTAL_USERNAME || 'humef@local',
    password: process.env.LOCALFREIGHT_PORTAL_PASSWORD || 'humef123!@#',
    customer: process.env.LOCALFREIGHT_PORTAL_CUSTOMER || 'Hume Freight',
    lockCredentials: true,
    carrierLabel: 'Localfreight'
  });
  
  await client.login({ force: true });
  
  // Resolve Brisbane Adelaide Street
  const origin = await client.resolveSuburb("Brisbane Adelaide Street", "QLD", "4000");
  const dest = await client.resolveSuburb("Cairns", "QLD", "4870");
  console.log("Origin resolved:", origin);
  console.log("Dest resolved:", dest);
  
  const payload = {
    IdConsignment: "0",
    SenderIdSuburb: String(origin.IdSuburb),
    "SenderIdSuburb-auto": origin.SuburbDisplay,
    ReceiverIdSuburb: String(dest.IdSuburb),
    "ReceiverIdSuburb-auto": dest.SuburbDisplay,
    IsPickupRequest: "true",
    ConsignmentServiceType: "",
    ConsignmentSubServiceType: "",
    "Rows[0].Qty": "2",
    "Rows[0].Description": "Pallet",
    "Rows[0].Weight": "1000",
    "Rows[0].Length": "120",
    "Rows[0].Width": "120",
    "Rows[0].Height": "120"
  };
  
  const { response, html } = await client.getQuoteRaw(payload);
  const parsed = client.parseQuoteHtml(html, { Pickup_Date: '30/06/2026' });
  console.log("PARSED QUOTE:", JSON.stringify(parsed, null, 2));
}
test().catch(console.error);
