// Credentials come from env only — never commit them to source.
const accountSid = process.env.TWILIO_ACCOUNT_SID;
const authToken = process.env.TWILIO_AUTH_TOKEN;
if (!accountSid || !authToken) {
  console.error('Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in your env before running this script.');
  process.exit(1);
}
const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json?PageSize=2`, {
  headers: { 'Authorization': `Basic ${auth}` }
})
.then(res => res.json())
.then(data => {
  console.log(JSON.stringify(data.messages[0], null, 2));
});
