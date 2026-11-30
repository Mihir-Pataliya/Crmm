require('dotenv').config({ path: 'server/.env' });
const { quoteDxtDirect } = require('./server/integrations/dxtQuote');

async function testDxt() {
  const baseRow = {
    Pickup_Suburb: "ARCHERFIELD", Pickup_Postcode: "4108", Pickup_State: "QLD", Pickup_Address_Type: "Commercial", Pickup_Loading: "Forklift",
    Delivery_Suburb: "WETHERILL PARK", Delivery_Postcode: "2164", Delivery_State: "NSW", Delivery_Address_Type: "Commercial", Delivery_Unloading: "Forklift",
    Dangerous_Goods: "No", Stackable: "Yes", Pickup_Required: true,
    _items: [{ Qty: 1, Type: "Pallet", Weight: 200, Length: 120, Width: 120, Height: 120 }]
  };
  const dgRow = { ...baseRow, Dangerous_Goods: "Yes" };

  try {
    const resNo = await quoteDxtDirect(baseRow);
    const resYes = await quoteDxtDirect(dgRow);
    
    console.log(`\n=== DXT NO DG ===`);
    console.log(resNo.quotes?.[0]?.price_inc || resNo.message);
    
    console.log(`\n=== DXT YES DG ===`);
    console.log(resYes.quotes?.[0]?.price_inc || resYes.message);
  } catch (e) {
    console.error(e);
  }
}
testDxt().catch(console.error);
