import dotenv from 'dotenv';
dotenv.config({ path: './server/.env' });
import { ApexClient } from './server/integrations/apexQuote.js';

const row = {
  Pickup_Suburb: 'SYDNEY',
  Pickup_Postcode: '2000',
  Pickup_State: 'NSW',
  Pickup_Address_Type: 'Commercial',
  Pickup_Loading: 'Forklift',
  Delivery_Suburb: 'BRISBANE',
  Delivery_Postcode: '4000',
  Delivery_State: 'QLD',
  Delivery_Address_Type: 'Residential', 
  Delivery_Unloading: 'Forklift',
  Dangerous_Goods: 'No',
  Stackable: 'Yes',
  Goods_Value_AUD: 0,
  _items: [{ Qty: 10, Type: 'Pallet', Weight: 1000, Length: 120, Width: 120, Height: 200 }]
};

async function getPrice(c, residentialVal) {
  const origGetQuoteRaw = c.getQuoteRaw.bind(c);
  c.getQuoteRaw = async function(payload) {
    if (residentialVal !== undefined) {
      payload.ConsignmentSenderIsResidential = residentialVal;
      payload.ConsignmentReceiverIsResidential = residentialVal;
    } else {
      delete payload.ConsignmentSenderIsResidential;
      delete payload.ConsignmentReceiverIsResidential;
    }
    return await origGetQuoteRaw(payload);
  };
  
  const res = await c.quote(row);
  c.getQuoteRaw = origGetQuoteRaw;
  if (!res || !res.quotes || res.quotes.length === 0) return 'No quote';
  return res.quotes[0].price_inc;
}

async function runCarrier(name) {
  const c = new ApexClient({ carrierLabel: name });
  await c.login();
  const cPrice = await getPrice(c, 'false');
  const rPrice = await getPrice(c, 'true');
  const rPrice2 = await getPrice(c, 'true,false');
  console.log(`${name.padEnd(15)} | Comm: ${cPrice} | Resi(true): ${rPrice} | Resi(true,false): ${rPrice2}`);
}

async function run() {
  await runCarrier('Apex Transport');
  await runCarrier('Hunter Express');
  await runCarrier('DXT');
  await runCarrier('CRL');
  await runCarrier('Localfreight');
}
run();
