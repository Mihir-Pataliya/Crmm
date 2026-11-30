import dotenv from 'dotenv';
dotenv.config({ path: './server/.env' });
import { quoteHunterApiDirect } from './server/integrations/hunterQuote.js';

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

const rowResi = { ...rowComm, Delivery_Address_Type: 'Residential' };

async function run() {
  const comm = await quoteHunterApiDirect(rowComm);
  const resi = await quoteHunterApiDirect(rowResi);
  console.log('API Comm:', comm.status === 'success' ? comm.quotes[0].price_inc : comm);
  console.log('API Resi:', resi.status === 'success' ? resi.quotes[0].price_inc : resi);
}
run();
