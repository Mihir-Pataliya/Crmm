import fs from 'fs';
import path from 'path';

const dirPath = '/Users/ankur/Downloads/gen:ds/profits';
const files = fs.readdirSync(dirPath).filter(f => f.endsWith('.csv'));

const results = {};

for (const file of files) {
  const agent = file.replace('_Profit.csv', '');
  const content = fs.readFileSync(path.join(dirPath, file), 'utf-8');
  const lines = content.split('\n');
  
  let totalJobs = 0;
  let cxSum = 0;
  let freightSum = 0;
  
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(',');
    if (cols[0] && cols[0].includes('Total')) continue;
    
    const cx = parseFloat(cols[2]);
    const freight = parseFloat(cols[3]);
    if (!isNaN(cx) && !isNaN(freight)) {
      totalJobs++;
      cxSum += cx;
      freightSum += freight;
    }
  }
  
  results[agent] = {
    jobs: totalJobs,
    customerPrice: cxSum,
    freightCost: freightSum,
    netProfit: cxSum - freightSum
  };
}

let grandJobs = 0, grandCx = 0, grandFreight = 0, grandNet = 0;
console.log("=== EXACT DATA IMPORTED INTO CRM ===");
for (const [agent, data] of Object.entries(results)) {
  console.log(`\nAgent: ${agent}`);
  console.log(`  Jobs: ${data.jobs}`);
  console.log(`  Customer Price: $${data.customerPrice.toLocaleString(undefined, {minimumFractionDigits: 2})}`);
  console.log(`  Freight Cost: $${data.freightCost.toLocaleString(undefined, {minimumFractionDigits: 2})}`);
  console.log(`  Net Profit: $${data.netProfit.toLocaleString(undefined, {minimumFractionDigits: 2})}`);
  
  grandJobs += data.jobs;
  grandCx += data.customerPrice;
  grandFreight += data.freightCost;
  grandNet += data.netProfit;
}

console.log(`\n=== GRAND TOTALS ===`);
console.log(`Jobs: ${grandJobs}`);
console.log(`Customer Price: $${grandCx.toLocaleString(undefined, {minimumFractionDigits: 2})}`);
console.log(`Freight Cost: $${grandFreight.toLocaleString(undefined, {minimumFractionDigits: 2})}`);
console.log(`Net Profit: $${grandNet.toLocaleString(undefined, {minimumFractionDigits: 2})}`);
