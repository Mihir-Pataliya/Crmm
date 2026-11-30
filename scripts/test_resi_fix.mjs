import dotenv from 'dotenv';
dotenv.config({ path: './server/.env' });
import { ApexClient } from './server/integrations/apexQuote.js';

const row = {
  Pickup_Suburb: 'SYDNEY',
  Pickup_Postcode: '2000',
  Pickup_State: 'NSW',
  Pickup_Address_Type: 'Residential',
  Pickup_Loading: 'Forklift',
  Delivery_Suburb: 'MELBOURNE',
  Delivery_Postcode: '3000',
  Delivery_State: 'VIC',
  Delivery_Address_Type: 'Residential',
  Delivery_Unloading: 'Forklift',
  Dangerous_Goods: 'No',
  Stackable: 'Yes',
  Goods_Value_AUD: 0,
  _items: [{ Qty: 2, Type: 'Pallet', Weight: 500, Length: 93, Width: 93, Height: 52 }]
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

async function run() {
  const c = new ApexClient({ carrierLabel: 'Apex' });
  await c.login();

  console.log('Apex Commercial (undefined):', await getPrice(c, undefined));
  console.log('Apex Commercial (false):', await getPrice(c, 'false'));
  console.log('Apex Resi (true):', await getPrice(c, 'true'));
  console.log('Apex Resi (true,false):', await getPrice(c, 'true,false'));
}
run();
