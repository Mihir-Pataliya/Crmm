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
    Pickup_Suburb: "BRISBANE CITY", Pickup_Postcode: "4000", Pickup_State: "QLD", Pickup_Address_Type: "Commercial", Pickup_Loading: "Forklift",
    Delivery_Suburb: "CAIRNS CITY", Delivery_Postcode: "4870", Delivery_State: "QLD", Delivery_Address_Type: "Commercial", Delivery_Unloading: "Forklift",
    Dangerous_Goods: "No", Stackable: "Yes", Pickup_Required: true,
    // The CRM passes dimensions in CM!
    _items: [{ Qty: 2, Type: "Pallet", Weight: 500, Length: 120, Width: 120, Height: 120 }]
  };
  
  const result = await client.quote(row);
  console.log("FINAL PRICE INC:", result.price_inc);
}
test().catch(console.error);
