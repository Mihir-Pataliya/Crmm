import path from 'path';
import dotenv from 'dotenv';
import { assertOneWorldApiRequestsEnabled } from './integrations/oneWorldRealBooking.js';
dotenv.config({ path: path.join(import.meta.dirname, '.env') });

async function find773() {
  assertOneWorldApiRequestsEnabled();
  const apiKey = process.env.ONEWORLD_API_KEY || process.env.OWC_API_KEY;
  if (!apiKey) return;

  const collDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
  collDate.setHours(9, 0, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  const collectionTime = `${pad(collDate.getDate())}/${pad(collDate.getMonth() + 1)}/${collDate.getFullYear()} ${pad(collDate.getHours())}:${pad(collDate.getMinutes())}`;

  const variations = [];
  
  for (let stackable of [true, false]) {
    for (let pickupRes of [true, false]) {
      for (let pickupTail of [true, false]) {
        for (let delRes of [true, false]) {
          for (let delTail of [true, false]) {
            variations.push({ stackable, pickupRes, pickupTail, delRes, delTail });
          }
        }
      }
    }
  }

  console.log(`Testing ${variations.length} variations...`);
  
  for (let v of variations) {
    const payload = {
      CollectionFromTime: collectionTime,
      BookingPackageType: 'NonDocuments',
      DangerousGoods: 0,
      MeasurementUnitsSet: 'KgCm',
      NonstackableItems: !v.stackable,
      FromAddress: {
        CountryCode: 'AU', City: 'NORTH ADELAIDE', Postcode: '5006', Province: 'SA',
        AddressType: v.pickupRes ? 'Residential' : 'Commercial', 
        TailLiftRequired: v.pickupTail
      },
      ToAddress: {
        CountryCode: 'AU', City: 'PERTH', Postcode: '6000', Province: 'WA',
        AddressType: v.delRes ? 'Residential' : 'Commercial', 
        TailLiftRequired: v.delTail
      },
      Items: [{ PackageType: 'Pallet', Quantity: 1, Weight: 500, Length: 93, Width: 93, Height: 52 }, { PackageType: 'Pallet', Quantity: 1, Weight: 500, Length: 93, Width: 93, Height: 52 }]
    };

    try {
      const res = await fetch('https://api.oneworldcourier.com.au/api/v2.1/Quote', {
        method: 'POST',
        headers: { ApiKey: apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      const quotes = data.Quotes || [];
      const northline = quotes.find(q => q.CarrierService.CarrierName.includes('Northline'));
      if (northline) {
        if (Math.abs(northline.PriceExTax - 773.19) < 1) {
           console.log(`FOUND IT! ExTax: ${northline.PriceExTax}`, v);
        }
      }
    } catch(e) {}
    // rate limit protection
    await new Promise(r => setTimeout(r, 500));
  }
}
find773().catch((error) => {
  console.error(error instanceof Error ? error.message : 'One World quote probe failed.');
  process.exitCode = 1;
});
