import dotenv from 'dotenv';
dotenv.config({ path: './server/.env' });
import { ApexClient } from './server/integrations/apexQuote.js';

const row = {
  Pickup_Suburb: 'SYDNEY',
  Pickup_Postcode: '2000',
  Pickup_State: 'NSW',
  Pickup_Address_Type: 'Residential', // triggers Extra Delivery for fallback carriers
  Pickup_Loading: 'Forklift',
  Delivery_Suburb: 'BRISBANE',
  Delivery_Postcode: '4000',
  Delivery_State: 'QLD',
  Delivery_Address_Type: 'Residential',
  Delivery_Unloading: 'Forklift',
  Dangerous_Goods: 'No',
  Stackable: 'Yes',
  Goods_Value_AUD: 0,
  _items: [{ Qty: 2, Type: 'Pallet', Weight: 500, Length: 93, Width: 93, Height: 52 }]
};

async function runCarrier(name) {
  const c = new ApexClient({ carrierLabel: name });
  await c.login();
  const res = await c.quote(row);
  if (res && res.quotes && res.quotes.length > 0) {
    const quote = res.quotes[0];
    const ev = JSON.parse(quote.evidence);
    console.log(`${name.padEnd(15)} | Base: ${ev.BasePrice} | Addl: ${ev.AdditionalServicePrice} | Total: ${ev.GrandPrice}`);
  } else {
    console.log(`${name.padEnd(15)} | No quote`);
  }
}

async function run() {
  await runCarrier('Apex Transport');
  await runCarrier('Hunter Express');
  await runCarrier('DXT');
  await runCarrier('CRL');
  await runCarrier('Localfreight');
}
run();
