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

async function run() {
  const c = new ApexClient({ carrierLabel: 'Hunter Express' });
  await c.login();

  // Override getQuoteRaw to inject "Extra Delivery" for Hunter
  const origGetQuoteRaw = c.getQuoteRaw.bind(c);
  c.getQuoteRaw = async function(payload) {
    if (payload.ConsignmentReceiverIsResidential === 'true,false') {
      payload.ExtraChargeList.push({
        Id: payload.ExtraChargeList.length.toString(),
        Val: 'true,false',
        DisplayName: 'Extra Delivery'
      });
      payload.ExtraChargeList.push({
        Id: payload.ExtraChargeList.length.toString(),
        Val: 'true,false',
        DisplayName: 'Home delivery/Pickup'
      });
    }
    return await origGetQuoteRaw(payload);
  };

  const cRes = await c.quote(rowComm);
  const rRes = await c.quote(rowResi);
  console.log('Hunter Comm:', cRes.quotes[0].price_inc);
  console.log('Hunter Resi (with Extra Delivery injected):', rRes.quotes[0].price_inc);
}
run();
