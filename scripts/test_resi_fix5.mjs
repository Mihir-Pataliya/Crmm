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

async function getPrice(c, extraChargeName) {
  const origGetQuoteRaw = c.getQuoteRaw.bind(c);
  c.getQuoteRaw = async function(payload) {
    const keys = Object.keys(payload);
    for(const key of keys) {
      if(key.includes('AdditionalServiceList') || key.includes('ExtraChargeList')) {
        delete payload[key];
      }
    }
    
    if (extraChargeName) {
      payload[`AdditionalServiceList[0].IsSelected`] = 'true,false';
      payload[`AdditionalServiceList[0].ServiceType`] = extraChargeName;
    }
    return await origGetQuoteRaw(payload);
  };
  
  const res = await c.quote(row);
  c.getQuoteRaw = origGetQuoteRaw;
  if (!res || !res.quotes || res.quotes.length === 0) return 'No quote';
  return res.quotes[0].price_inc;
}

async function run() {
  const c = new ApexClient({ carrierLabel: 'Localfreight' });
  await c.login();

  console.log('Localfreight base:', await getPrice(c, null));
  console.log('Localfreight + Extra Delivery:', await getPrice(c, 'Extra Delivery'));
  console.log('Localfreight + Home delivery/Pickup:', await getPrice(c, 'Home delivery/Pickup'));
}
run();
