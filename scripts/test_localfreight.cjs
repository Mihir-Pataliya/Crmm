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
  
  const row = {
    Pickup_Suburb: "DANDENONG", Pickup_Postcode: "3175", Pickup_State: "VIC", Pickup_Address_Type: "Commercial", Pickup_Loading: "Forklift",
    Delivery_Suburb: "MULGRAVE", Delivery_Postcode: "3170", Delivery_State: "VIC", Delivery_Address_Type: "Commercial", Delivery_Unloading: "Forklift",
    Dangerous_Goods: "No", Stackable: "Yes", Pickup_Required: true,
    _items: [{ Qty: 1, Type: "Pallet", Weight: 200, Length: 120, Width: 100, Height: 100 }]
  };
  
  const result = await client.quote(row);
  console.log(JSON.stringify(result, null, 2));
}
test().catch(console.error);
