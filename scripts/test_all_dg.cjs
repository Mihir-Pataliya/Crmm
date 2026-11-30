require('dotenv').config({ path: 'server/.env' });
const { ApexClient } = require('./server/integrations/apexQuote');
const { quoteDxtDirect } = require('./server/integrations/dxtQuote');
const { quoteCrlDirect } = require('./server/integrations/crlQuote');
const { quoteHunterDirect } = require('./server/integrations/hunterQuote');

async function testCarrier(name, fn) {
  const baseRow = {
    Pickup_Suburb: "UNDERWOOD", Pickup_Postcode: "4119", Pickup_State: "QLD", Pickup_Address_Type: "Commercial", Pickup_Loading: "Forklift",
    Delivery_Suburb: "MULGRAVE", Delivery_Postcode: "3170", Delivery_State: "VIC", Delivery_Address_Type: "Commercial", Delivery_Unloading: "Forklift",
    Dangerous_Goods: "No", Stackable: "Yes", Pickup_Required: true,
    _items: [{ Qty: 1, Type: "Pallet", Weight: 200, Length: 120, Width: 120, Height: 120 }]
  };
  const dgRow = { ...baseRow, Dangerous_Goods: "Yes" };

  try {
    const resNo = await fn(baseRow);
    const resYes = await fn(dgRow);
    console.log(`\n=== ${name} ===`);
    console.log(`NO DG : ${resNo.status === 'success' ? resNo.price_inc : resNo.message}`);
    console.log(`YES DG: ${resYes.status === 'success' ? resYes.price_inc : resYes.message}`);
    if (resYes.status === 'success' && resYes.price_inc === resNo.price_inc) {
      console.log(`WARNING: DG price did not increase! Surcharge missing.`);
    }
  } catch (e) {
    console.log(`\n=== ${name} === ERROR: ${e.message}`);
  }
} 

async function run() {
  const apexClient = new ApexClient({
    baseUrl: process.env.APEX_PORTAL_URL, username: process.env.APEX_USERNAME, password: process.env.APEX_PASSWORD, customer: process.env.APEX_CUSTOMER, carrierLabel: 'Apex'
  });
  
  const lfClient = new ApexClient({
    baseUrl: 'https://portal.transvirtual.com', username: process.env.LOCALFREIGHT_PORTAL_USERNAME, password: process.env.LOCALFREIGHT_PORTAL_PASSWORD, customer: 'Hume Freight', carrierLabel: 'Localfreight'
  });
  
  await testCarrier('Apex', (r) => apexClient.quote(r));
  await testCarrier('Localfreight', (r) => lfClient.quote(r));
  await testCarrier('DXT', quoteDxtDirect);
  await testCarrier('CRL', quoteCrlDirect);
  await testCarrier('Hunter', quoteHunterDirect);
}
run().catch(console.error);
