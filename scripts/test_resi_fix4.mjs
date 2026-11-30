import dotenv from 'dotenv';
dotenv.config({ path: './server/.env' });
import { ApexClient } from './server/integrations/apexQuote.js';

const row = {
  Pickup_Suburb: 'DANDENONG',
  Pickup_Postcode: '3175',
  Pickup_State: 'VIC',
  Pickup_Address_Type: 'Commercial',
  Pickup_Loading: 'Forklift',
  Delivery_Suburb: 'DANDENONG',
  Delivery_Postcode: '3175',
  Delivery_State: 'VIC',
  Delivery_Address_Type: 'Residential', // test Resi
  Delivery_Unloading: 'Forklift',
  Dangerous_Goods: 'No',
  Stackable: 'Yes',
  Goods_Value_AUD: 0,
  _items: [{ Qty: 1, Type: 'Carton', Weight: 10, Length: 30, Width: 30, Height: 30 }]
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
  await runCarrier('Hunter Express');
  await runCarrier('DXT');
  await runCarrier('CRL');
  await runCarrier('Localfreight');
}
run();
