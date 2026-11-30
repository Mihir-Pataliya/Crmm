import dotenv from 'dotenv';
dotenv.config({ path: './server/.env' });

import { quoteTfmDirect } from './server/integrations/ezysendQuote.js';

const row = {
  Pickup_Suburb: 'PORTARLINGTON',
  Pickup_State: 'VIC',
  Pickup_Postcode: '3223',
  Delivery_Suburb: 'GREENETHORPE',
  Delivery_State: 'NSW',
  Delivery_Postcode: '2809',
  Delivery_Address_Type: 'Residential',
  Delivery_Equipment: 'Tailgate',
  _items: [
    { Type: 'Pallet', Qty: '1', Weight: '800', Length: '234', Width: '120', Height: '150' }
  ]
};

async function run() {
  try {
    const res = await quoteTfmDirect(row);
    console.log(JSON.stringify(res, null, 2));
  } catch (err) {
    console.error('Error:', err);
  }
}
run();
