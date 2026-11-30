import dotenv from 'dotenv';
dotenv.config({ path: './server/.env' });
import { ApexClient } from './server/integrations/apexQuote.js';

async function test(carrierName) {
  const client = new ApexClient({ carrierLabel: carrierName, lockCredentials: false });
  await client.login();
  const res = await fetch(`${client.baseUrl}/Portal/Consignment/Create`, {
    headers: { cookie: `TvAuthToken=${client.token}` }
  });
  const html = await res.text();
  console.log(`\n\n--- ${carrierName} ExtraCharges ---`);
  
  // Find all ExtraChargeList DisplayNames
  const regex = /<input type="hidden" name="(ExtraChargeList|AdditionalServiceList)\[\d+\].DisplayName" value="([^"]+)"/g;
  let match;
  while ((match = regex.exec(html)) !== null) {
    console.log(`[${match[1]}] ${match[2]}`);
  }
}

async function main() {
  await test('Hunter Express');
  await test('CRL');
  await test('DXT');
  await test('Apex Transport');
  await test('Localfreight');
}
main();
