import fs from 'fs';

const html = fs.readFileSync('scratch/project-crm-main-4/project-crm-main/server/dxt_raw.html', 'utf8');
const regex = /name="(?:ExtraChargeList|AdditionalServiceList)\[\d+\].(?:DisplayName|ServiceType|Val|FieldName)"(?: value="([^"]*)")?/gi;
let match;
const fields = new Set();
while ((match = regex.exec(html)) !== null) {
  fields.add(match[0]);
}
console.log(Array.from(fields));
