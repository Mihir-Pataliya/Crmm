const { ApexClient } = require('./server/integrations/apexQuote.js');
async function test() {
  const client = new ApexClient();
  await client.login();
  const res = await client.request('/Portal/Consignment/Create', { method: 'GET' });
  const html = await res.text();
  const matches = html.match(/value="([^"]+)"[^>]*name="ExtraChargeList/gi);
  console.log(matches);
}
test();
