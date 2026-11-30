require('dotenv').config({ path: '.env' });
const { quoteTfmDirect } = require('./server/integrations/ezysendQuote');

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
  const result = await quoteTfmDirect(row);
  console.dir(result, { depth: null });
}
test();
