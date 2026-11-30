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

async function getPrice(c, extraChargeName) {
  const origGetQuoteRaw = c.getQuoteRaw.bind(c);
  c.getQuoteRaw = async function(payload) {
    // Clear out any Extra Delivery the buildPayload added
    const keys = Object.keys(payload);
    for(const key of keys) {
      if(key.includes('AdditionalServiceList') || key.includes('ExtraChargeList')) {
        delete payload[key];
      }
    }
    
    // Add our custom one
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
  const c = new ApexClient({ carrierLabel: 'Apex' });
  await c.login();

  console.log('Apex base:', await getPrice(c, null));
  console.log('Apex + Extra Delivery:', await getPrice(c, 'Extra Delivery'));
  console.log('Apex + Home delivery/Pickup:', await getPrice(c, 'Home delivery/Pickup'));
  console.log('Apex + Tailgate Required:', await getPrice(c, 'Tailgate Required'));
}
run();
