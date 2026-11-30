const http = require('http');

const rowDGNo = {
  originSuburb: "UNDERWOOD", originPostcode: "4119", originState: "QLD", originType: "Commercial", originEquipment: "Forklift",
  destSuburb: "MULGRAVE", destPostcode: "3170", destState: "VIC", destType: "Commercial", destEquipment: "Forklift",
  stackable: "Yes", dangerousGoods: "No", Dangerous_Goods: "No", Pickup_Required: true,
  _items: [{ Qty: 1, Type: "Pallet", Weight: 200, Length: 120, Width: 100, Height: 100 }]
};

const rowDGYes = {
  ...rowDGNo,
  dangerousGoods: "Yes", Dangerous_Goods: "Yes"
};

async function fetchQuote(payload) {
  return new Promise((resolve, reject) => {
    const req = http.request('http://localhost:3001/api/freight/quote', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Test-User-Email': 'admin@humefreight.com.au'
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.write(JSON.stringify(payload));
    req.end();
  });
}

async function main() {
  console.log('=== DG FINAL VERIFICATION TEST: UNDERWOOD QLD -> MULGRAVE VIC ===\n');
  const [resNo, resYes] = await Promise.all([
    fetchQuote(rowDGNo),
    fetchQuote(rowDGYes)
  ]);
  
  if (resNo.error || resYes.error) {
    console.error('API Error:', resNo.error || resYes.error);
    return;
  }
  
  // Create lookup maps from the flat quotes array
  // We'll get the lowest price for each portal
  const getCheapest = (results) => {
    const map = new Map();
    for (const q of (results.quotes || [])) {
      const p = q.portal.toUpperCase();
      if (!map.has(p) || map.get(p).priceInc > q.priceInc) {
        map.set(p, q);
      }
    }
    return map;
  };
  
  const mapNo = getCheapest(resNo);
  const mapYes = getCheapest(resYes);
  const portals = ['OWC', 'DXT', 'TFM', 'APEX', 'HUNTER', 'CRL', 'LOCALFREIGHT', 'NORTHLINE'];
  
  console.log('PORTAL         | NO DG ($)    | DG YES ($)   | DG SURCHARGE?');
  console.log('---------------+--------------+--------------+--------------');
  for (const portal of portals) {
    const qNo = mapNo.get(portal);
    const qYes = mapYes.get(portal);
    
    const pNo = qNo ? qNo.priceEx.toFixed(2) : 'no quote';
    const pYes = qYes ? qYes.priceEx.toFixed(2) : 'no quote';
    
    let diffStr = 'N/A';
    if (pNo !== 'no quote' && pYes !== 'no quote') {
      if (pNo === pYes) {
         if (qYes.dg_excluded) diffStr = '⚠️ SAME PRICE - Warning added';
         else diffStr = '⚠️ SAME PRICE - DG not applied?';
      }
      else diffStr = '✅ Different';
    }
    
    console.log(`${portal.padEnd(14)} | ${String(pNo).padEnd(12)} | ${String(pYes).padEnd(12)} | ${diffStr}`);
    
    if (qYes && qYes.dg_excluded) {
      console.log(`  -> Evidence: ${qYes.evidence.substring(0, 150)}...`);
      console.log(`  -> Carrier:  ${qYes.carrier}`);
    }
  }
}
main().catch(console.error).finally(() => process.exit(0));
