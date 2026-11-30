require('dotenv').config({ path: '.env' });
const { quoteDxtDirect } = require('./server/integrations/dxtQuote');
const { quoteBigPostDirect } = require('./server/integrations/bigPostQuote');

const row = {
  Pickup_Suburb: 'North Adelaide',
  Pickup_State: 'SA',
  Pickup_Postcode: '5006',
  Pickup_Address_Type: 'Commercial',
  Delivery_Suburb: 'Perth',
  Delivery_State: 'WA',
  Delivery_Postcode: '6000',
  Delivery_Address_Type: 'Residential',
  Delivery_Unloading: 'Tailgate',
  _items: [
    { Qty: 2, Description: 'Pallet', Weight: 500, Length: 93, Width: 93, Height: 52 }
  ]
};

async function test() {
  console.log("Testing DXT...");
  const dxt = await quoteDxtDirect(row);
  console.dir(dxt, { depth: null });

  console.log("\nTesting BigPost...");
  try {
    const bp = await quoteBigPostDirect(row);
    console.dir(bp, { depth: null });
  } catch (e) {
    console.error("BigPost failed:", e.message);
  }
}
test();
