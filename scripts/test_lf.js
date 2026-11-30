import dotenv from 'dotenv';
dotenv.config({ path: './server/.env' });

import { quoteLocalfreightDirect } from './server/integrations/localfreightQuote.js';

const row = {
  Pickup_Suburb: 'Brisbane City',
  Pickup_State: 'QLD',
  Pickup_Postcode: '4000',
  Pickup_Address_Type: 'Business',
  Pickup_Loading: 'None',
  Delivery_Suburb: 'Rockhampton',
  Delivery_State: 'QLD',
  Delivery_Postcode: '4700',
  Delivery_Address_Type: 'Residential',
  Delivery_Unloading: 'Tailgate',
  Dangerous_Goods: 'No',
  _items: [
    { Qty: 1, Type: 'Pallet', Weight: 600, Length: 117, Width: 117, Height: 60 }
  ]
};

async function run() {
  const result = await quoteLocalfreightDirect(row);
  console.log(JSON.stringify(result, null, 2));
}

run();
