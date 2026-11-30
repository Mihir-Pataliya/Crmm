import dotenv from 'dotenv';
dotenv.config({ path: './server/.env' });
import { ApexClient } from './server/integrations/apexQuote.js';

const rowComm = {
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
  _items: [{ Qty: 2, Type: 'Pallet', Weight: 500, Length: 93, Width: 93, Height: 52 }]
};
const rowResi = JSON.parse(JSON.stringify(rowComm));
rowResi.Delivery_Address_Type = 'Residential';
rowResi.Pickup_Address_Type = 'Residential';

async function runCarrier(name) {
  const c = new ApexClient({ carrierLabel: name });
  await c.login();
  const cRes = await c.quote(rowComm);
  const rRes = await c.quote(rowResi);
  const cPrice = cRes && cRes.quotes && cRes.quotes.length > 0 ? cRes.quotes[0].price_inc : 'No quote';
  const rPrice = rRes && rRes.quotes && rRes.quotes.length > 0 ? rRes.quotes[0].price_inc : 'No quote';
  console.log(`${name.padEnd(15)} | Comm: ${cPrice} | Resi: ${rPrice}`);
}

async function run() {
  await runCarrier('Apex Transport');
  await runCarrier('Hunter Express');
  await runCarrier('DXT');
  await runCarrier('CRL');
  await runCarrier('Localfreight');
}
run();
