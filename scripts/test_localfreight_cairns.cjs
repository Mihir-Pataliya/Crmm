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
  console.log('Login OK?', await client.checkSession());
  
  const row = {
    Pickup_Suburb: "BRISBANE CITY", Pickup_Postcode: "4000", Pickup_State: "QLD", Pickup_Address_Type: "Commercial", Pickup_Loading: "Forklift",
    Delivery_Suburb: "CAIRNS CITY", Delivery_Postcode: "4870", Delivery_State: "QLD", Delivery_Address_Type: "Commercial", Delivery_Unloading: "Forklift",
    Dangerous_Goods: "No", Stackable: "Yes", Pickup_Required: true,
    _items: [{ Qty: 2, Type: "Pallet", Weight: 500, Length: 120, Width: 120, Height: 120 }]
  };
  
  // monkey patch to log payload
  const origRaw = client.getQuoteRaw.bind(client);
  client.getQuoteRaw = async function(payload) {
    console.log("PAYLOAD SENT:\n", JSON.stringify(payload, null, 2));
    return await origRaw(payload);
  }
  
  const result = await client.quote(row);
  console.log("QUOTE RESULT:\n", JSON.stringify(result, null, 2));
}
test().catch(console.error);
