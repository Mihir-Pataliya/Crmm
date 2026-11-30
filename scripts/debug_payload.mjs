import { buildAccessorialPlan } from './server/integrations/apexQuote.js';

const row = {
  Pickup_Address_Type: 'Residential',
  Delivery_Address_Type: 'Residential',
  Pickup_Loading: '',
  Delivery_Unloading: '',
  Dangerous_Goods: 'No',
  _items: [{ Length: 100, Width: 100, Height: 100, Qty: 1, Type: 'Pallet' }]
};

console.log('Hunter:', buildAccessorialPlan(row, 'Hunter Express'));
console.log('Apex:', buildAccessorialPlan(row, 'Apex Transport'));
console.log('DXT:', buildAccessorialPlan(row, 'DXT'));
console.log('CRL:', buildAccessorialPlan(row, 'CRL'));
console.log('Localfreight:', buildAccessorialPlan(row, 'Localfreight'));
