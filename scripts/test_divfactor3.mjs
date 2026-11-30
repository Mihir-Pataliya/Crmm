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
  Delivery_Address_Type: 'Commercial',
  Delivery_Unloading: 'Forklift',
  Dangerous_Goods: 'No',
  Stackable: 'Yes',
  Goods_Value_AUD: 0,
  _items: [{ Qty: 2, Type: 'Pallet', Weight: 500, Length: 93, Width: 93, Height: 52 }]
};

async function getPrice(c, dim, isResi) {
  const origGetQuoteRaw = c.getQuoteRaw.bind(c);
  c.getQuoteRaw = async function(payload) {
    if (isResi) {
      payload.ConsignmentReceiverIsResidential = 'true';
    } else {
      delete payload.ConsignmentReceiverIsResidential;
    }
    return await origGetQuoteRaw(payload);
  };
  
  const origRow = JSON.parse(JSON.stringify(row));
  origRow._items[0].Length = dim;
  origRow._items[0].Width = dim;
  origRow._items[0].Height = dim;
  
  const res = await c.quote(origRow);
  c.getQuoteRaw = origGetQuoteRaw;
  if (!res || !res.quotes || res.quotes.length === 0) return 'No quote';
  return res.quotes[0].price_inc;
}

async function run() {
  const c = new ApexClient({ carrierLabel: 'Apex' });
  await c.login();

  console.log('Apex dim=9300 Comm:', await getPrice(c, 9300, false));
  console.log('Apex dim=9300 Resi:', await getPrice(c, 9300, true));
}
run();
