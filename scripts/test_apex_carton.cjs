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
  
  const row = {
    Pickup_Suburb: "BRISBANE CITY", Pickup_Postcode: "4000", Pickup_State: "QLD", Pickup_Address_Type: "Commercial", Pickup_Loading: "Forklift",
    Delivery_Suburb: "CAIRNS CITY", Delivery_Postcode: "4870", Delivery_State: "QLD", Delivery_Address_Type: "Commercial", Delivery_Unloading: "Forklift",
    Dangerous_Goods: "No", Stackable: "Yes", Pickup_Required: true,
    _items: [{ Qty: 2, Type: "Carton", Weight: 10, Length: 20, Width: 20, Height: 20 }]
  };
  
  const result = await client.quote(row);
  console.log("FINAL RESULT:", JSON.stringify(result, null, 2));
}
testSweep().catch(console.error);
