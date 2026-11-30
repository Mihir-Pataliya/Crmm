import dotenv from 'dotenv';
dotenv.config({ path: './server/.env' });
import { ApexClient } from './server/integrations/apexQuote.js';
import fetch from 'node-fetch'; // fetch is globally available in Node 18+ though

async function test(carrierName) {
  const client = new ApexClient({ carrierLabel: carrierName, lockCredentials: false });
  await client.login();
  const res = await globalThis.fetch(`${client.baseUrl}/Portal/Consignment/Create`, {
    headers: { 'Cookie': `TvAuthToken=${client.token}` }
  });
  const html = await res.text();
  console.log(`\n--- ${carrierName} ExtraCharges ---`);
  
  const regex = /<input type="hidden" name="(?:ExtraChargeList|AdditionalServiceList)\[\d+\].DisplayName" value="([^"]+)"/g;
  let match;
  while ((match = regex.exec(html)) !== null) {
    console.log(`- ${match[1]}`);
  }
}

async function main() {
  await test('Hunter Express');
  await test('CRL');
  await test('DXT');
  await test('Apex');
  await test('Localfreight');
}
main();
