require('dotenv').config({ path: 'server/.env' });
const { quoteOneWorldDirect } = require('./server/integrations/oneWorldQuote');

async function testOwc() {
  const baseRow = {
    Pickup_Suburb: "UNDERWOOD", Pickup_Postcode: "4119", Pickup_State: "QLD", Pickup_Address_Type: "Commercial", Pickup_Loading: "Forklift",
    Delivery_Suburb: "MULGRAVE", Delivery_Postcode: "3170", Delivery_State: "VIC", Delivery_Address_Type: "Commercial", Delivery_Unloading: "Forklift",
    Dangerous_Goods: "No", Stackable: "Yes", Pickup_Required: true,
    _items: [{ Qty: 1, Type: "Pallet", Weight: 200, Length: 120, Width: 120, Height: 120 }]
  };
  const dgRow = { ...baseRow, Dangerous_Goods: "Yes" };

  try {
    const resNo = await quoteOneWorldDirect(baseRow);
    const resYes = await quoteOneWorldDirect(dgRow);
    
    console.log(`\n=== OWC NO DG ===`);
    resNo.quotes?.forEach(q => console.log(`${q.carrier}: ${q.price_inc}`));
    
    console.log(`\n=== OWC YES DG ===`);
    resYes.quotes?.forEach(q => console.log(`${q.carrier}: ${q.price_inc}`));
  } catch (e) {
    console.error(e);
  }
}
testOwc().catch(console.error);
