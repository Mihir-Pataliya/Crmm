require('dotenv').config({ path: 'server/.env' });
const { calculateQuote } = require('./server/freightQuoting');

async function testQuote() {
  const row = {
    Pickup_Suburb: "UNDERWOOD", Pickup_Postcode: "4119", Pickup_State: "QLD", Pickup_Address_Type: "Commercial", Pickup_Loading: "Forklift",
    Delivery_Suburb: "MULGRAVE", Delivery_Postcode: "3170", Delivery_State: "VIC", Delivery_Address_Type: "Commercial", Delivery_Unloading: "Forklift",
    Dangerous_Goods: "Yes", Stackable: "Yes", Pickup_Required: true,
    _items: [{ Qty: 1, Type: "Pallet", Weight: 200, Length: 120, Width: 120, Height: 120 }]
  };

  try {
    const res = await calculateQuote(row, ['apex', 'hunter', 'northline', 'tfm', 'owc', 'crl', 'localfreight', 'dxt']);
    for (const key of Object.keys(res)) {
      if (res[key].status === 'success') {
         console.log(`\n=== ${key.toUpperCase()} SUCCESS ===`);
         res[key].quotes.forEach(q => console.log(`${q.carrier} - ${q.price_inc}`));
      } else {
         console.log(`\n=== ${key.toUpperCase()} ERROR ===`);
         console.log(res[key].message);
      }
    }
  } catch (e) {
    console.error(e);
  }
}
testQuote().catch(console.error);
