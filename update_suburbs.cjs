const fs = require('fs');
const https = require('https');

const URL = 'https://raw.githubusercontent.com/matthewproctor/australianpostcodes/master/australian_postcodes.json';

https.get(URL, (res) => {
  let data = '';
  res.on('data', chunk => data += chunk);
  res.on('end', () => {
    const records = JSON.parse(data);

    let list = records.map(r => ({
      s: (r.locality || '').toUpperCase().trim(),
      p: String(r.postcode || '').trim(),
      st: (r.state || '').toUpperCase().trim(),
      type: r.type || 'Delivery Area',
      lga: (r.lgaregion || '').toUpperCase().trim(),
      sa3: (r.sa3name || '').toUpperCase().trim()
    })).filter(r => r.s && r.p && r.st);

    const pcMap = new Map();
    list.forEach(item => {
      if (!pcMap.has(item.p)) pcMap.set(item.p, []);
      pcMap.get(item.p).push(item);
    });

    const pcPrimarySuburb = new Map();
    pcMap.forEach((items, pc) => {
      const normal = items.filter(x => x.type === 'Delivery Area' && !/\b(dc|mc|lpo|cpa|bc)\b/i.test(x.s));
      const pool = normal.length > 0 ? normal : items;

      pool.sort((a, b) => {
        const aLoc = a.s;
        const bLoc = b.s;
        const aLga = a.lga;
        const bLga = b.lga;
        const aSa3 = a.sa3;
        const bSa3 = b.sa3;

        const aExactLga = aLoc === aLga ? 0 : (aSa3 === aLoc || bLga.includes(aLoc) || aSa3.includes(aLoc)) ? 1 : 2;
        const bExactLga = bLoc === bLga ? 0 : (bSa3 === bLoc || aLga.includes(bLoc) || bSa3.includes(bLoc)) ? 1 : 2;
        if (aExactLga !== bExactLga) return aExactLga - bExactLga;

        return aLoc.localeCompare(bLoc);
      });

      pcPrimarySuburb.set(pc, pool[0].s);
    });

    function isPoBox(postcode, type, suburbName) {
      if (type === 'Post Office Boxes' || type === 'LVR') return true;
      if (/\b(dc|mc|lpo|cpa|bc|po box)\b/i.test(suburbName)) return true;
      const num = parseInt(postcode, 10);
      if ((num >= 1000 && num <= 1999) || (num >= 9000 && num <= 9999) || (num >= 900 && num <= 999)) return true;
      return false;
    }

    list.sort((a, b) => {
      if (a.s < b.s) return -1;
      if (a.s > b.s) return 1;

      const aPo = isPoBox(a.p, a.type, a.s);
      const bPo = isPoBox(b.p, b.type, b.s);
      if (aPo !== bPo) return aPo ? 1 : -1;

      const aIsPrimary = pcPrimarySuburb.get(a.p) === a.s ? 0 : 1;
      const bIsPrimary = pcPrimarySuburb.get(b.p) === b.s ? 0 : 1;
      if (aIsPrimary !== bIsPrimary) return aIsPrimary - bIsPrimary;

      const pcA = parseInt(a.p, 10) || 0;
      const pcB = parseInt(b.p, 10) || 0;
      return pcA - pcB;
    });

    const unique = [];
    const seen = new Set();
    for (const item of list) {
      const key = `${item.s}-${item.p}-${item.st}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push({ s: item.s, p: item.p, st: item.st });
      }
    }

    fs.writeFileSync('public/au_suburbs.json', JSON.stringify(unique));
    console.log(`Updated public/au_suburbs.json with ${unique.length} entries.`);
  });
}).on('error', err => {
  console.error(err);
});
