function parseRatesWithColor(responseText) {
  const rates = [];
  const fields = [
    ['lblCarrier', 'carrier']
  ];
  
  const rowIds = new Set();
  let match;
  const rowRegex = /rptCompare_(ctl\d+)/g;
  while ((match = rowRegex.exec(responseText)) !== null) {
    if (match[1] !== 'ctl00') rowIds.add(match[1]);
  }

  // Find <tr> preceding the row element
  const trSegments = responseText.split('<tr');
  
  for (const rowId of [...rowIds].sort()) {
    const row = {};
    
    // Find the segment that contains this rowId
    const segment = trSegments.find(s => s.includes(`id="ctl00_ContentPlaceHolder1_rptCompare_${rowId}_lblCarrier"`));
    if (segment) {
      // The segment starts with the rest of the <tr tag, e.g. ` class="something" style="background-color: orange;">...`
      const trTagEnd = segment.indexOf('>');
      if (trTagEnd !== -1) {
        const trAttributes = segment.slice(0, trTagEnd);
        let color = '';
        const bgMatch = trAttributes.match(/background-color:\s*([^;"'\s]+)/i);
        const bgcolorMatch = trAttributes.match(/bgcolor=["']?([^"'\s>]+)/i);
        if (bgMatch) color = bgMatch[1];
        else if (bgcolorMatch) color = bgcolorMatch[1];
        else if (trAttributes.includes('orange') || trAttributes.includes('warning')) color = 'orange';
        else if (trAttributes.includes('green') || trAttributes.includes('success')) color = 'green';
        else if (trAttributes.includes('pink') || trAttributes.includes('red') || trAttributes.includes('danger')) color = 'pink';
        
        if (color) row.tfm_color = color.toLowerCase();
      }
    }
    
    fields.forEach(([id, field]) => {
      const re = new RegExp(`id="ctl00_ContentPlaceHolder1_rptCompare_${rowId}_${id}"[^>]*>([^<]+)<`);
      const found = responseText.match(re);
      if (found) row[field] = found[1].trim();
    });
    if (Object.keys(row).length > 0) rates.push(row);
  }
  return rates;
}

const html = `
<html>
  <body>
    <table>
      <tr style="background-color: orange; font-weight: bold;">
        <td><span id="ctl00_ContentPlaceHolder1_rptCompare_ctl01_lblCarrier">TFM EXPRESS</span></td>
      </tr>
      <tr class="green-row">
        <td><span id="ctl00_ContentPlaceHolder1_rptCompare_ctl02_lblCarrier">TFM REGULAR</span></td>
      </tr>
      <tr bgcolor="pink">
        <td><span id="ctl00_ContentPlaceHolder1_rptCompare_ctl03_lblCarrier">TFM SLOW</span></td>
      </tr>
    </table>
  </body>
</html>
`;

console.log(parseRatesWithColor(html));
