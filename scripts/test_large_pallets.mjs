import dotenv from 'dotenv';
dotenv.config({ path: './server/.env' });
import { ApexClient } from './server/integrations/apexQuote.js';

const rowLarge = {
  Pickup_Suburb: 'SYDNEY',
  Pickup_Postcode: '2000',
  Pickup_State: 'NSW',
  Pickup_Address_Type: 'Commercial',
  Pickup_Loading: 'Forklift',
  Delivery_Suburb: 'BRISBANE',
  Delivery_Postcode: '4000',
  Delivery_State: 'QLD',
  Delivery_Address_Type: 'Commercial',
  Delivery_Unloading: 'Forklift',
  Dangerous_Goods: 'No',
  Stackable: 'Yes',
  Goods_Value_AUD: 0,
  _items: [{ Qty: 10, Type: 'Pallet', Weight: 1000, Length: 120, Width: 120, Height: 200 }]
};

async function runCarrier(name) {
  const c = new ApexClient({ carrierLabel: name });
  await c.login();
  const cRes = await c.quote(rowLarge);
  const cPrice = cRes && cRes.quotes && cRes.quotes.length > 0 ? cRes.quotes[0].price_inc : 'No quote';
  console.log(`${name.padEnd(15)} | Large Comm: ${cPrice}`);
}

async function run() {
  await runCarrier('Apex Transport');
  await runCarrier('Hunter Express');
  await runCarrier('DXT');
  await runCarrier('CRL');
  await runCarrier('Localfreight');
}
run();
