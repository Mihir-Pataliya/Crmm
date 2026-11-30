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
  
  const payload = {
    IdConsignment: "0",
    SenderIdSuburb: "1180096",
    "SenderIdSuburb-auto": "Brisbane City QLD, 4000",
    ReceiverIdSuburb: "2909",
    "ReceiverIdSuburb-auto": "Cairns City QLD, 4870",
    IsPickupRequest: "true",
    ConsignmentServiceType: "",
    ConsignmentSubServiceType: "",
    "Rows[0].Qty": "2",
    "Rows[0].Description": "Pallet",
    "Rows[0].Weight": "1000", // Testing TOTAL weight!
    "Rows[0].Length": "120",
    "Rows[0].Width": "120",
    "Rows[0].Height": "120",
    "ExtraChargeList[0].DisplayName": "Bulk DG", "ExtraChargeList[0].FieldName": "ExtraChargeList[0]", "ExtraChargeList[0].Val": "false",
    "ExtraChargeList[1].DisplayName": "Extra Delivery", "ExtraChargeList[1].FieldName": "ExtraChargeList[1]", "ExtraChargeList[1].Val": "false",
    "ExtraChargeList[2].DisplayName": "Hand Unload Up To 4 Pallets", "ExtraChargeList[2].FieldName": "ExtraChargeList[2]", "ExtraChargeList[2].Val": "false",
    "ExtraChargeList[3].DisplayName": "Package DG", "ExtraChargeList[3].FieldName": "ExtraChargeList[3]", "ExtraChargeList[3].Val": "false",
    "ExtraChargeList[4].DisplayName": "Tail Gate Delivery", "ExtraChargeList[4].FieldName": "ExtraChargeList[4]", "ExtraChargeList[4].Val": "false",
    "ExtraChargeList[5].DisplayName": "Tail Gate Pickup", "ExtraChargeList[5].FieldName": "ExtraChargeList[5]", "ExtraChargeList[5].Val": "false"
  };
  
  const { response, html } = await client.getQuoteRaw(payload);
  console.log("HTML response length:", html.length);
  const parsed = client.parseQuoteHtml(html, { Pickup_Date: '30/06/2026' });
  console.log("PARSED QUOTE:", JSON.stringify(parsed, null, 2));
}
test().catch(console.error);
