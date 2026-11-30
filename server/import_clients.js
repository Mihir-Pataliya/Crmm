import fs from 'fs';
import csv from 'csv-parser';
import {  upsertDocument  } from './firebaseRest.js';
import crypto from 'crypto';

const CSV_PATH = '/Users/ankur/Downloads/Contacts.csv';
const CARWYN_UID = '6jIHGmNddCWpkmI8Nhxw9PT4DIE3';
const CARWYN_EMAIL = 'sales@humefreight.com.au';

async function delay(ms) {
  return new Promise(res => setTimeout(res, ms));
}

async function run() {
  const results = [];
  console.log(`Reading CSV from ${CSV_PATH}...`);
  
  fs.createReadStream(CSV_PATH)
    .pipe(csv())
    .on('data', (data) => results.push(data))
    .on('end', async () => {
      console.log(`Parsed ${results.length} rows. Uploading to Firestore...`);
      
      let count = 0;
      for (const row of results) {
        try {
          const contactName = row['*ContactName'] || row['ContactName'] || '';
          const email = row['EmailAddress'] || '';
          const firstName = row['FirstName'] || '';
          const lastName = row['LastName'] || '';
          const phone = row['PhoneNumber'] || row['MobileNumber'] || '';
          
          if (!contactName) continue; // Skip empty rows

          // Construct an address from available fields
          const addressParts = [
            row['POAddressLine1'],
            row['POCity'],
            row['PORegion'],
            row['POPostalCode'],
            row['POCountry']
          ].filter(Boolean);
          const address = addressParts.join(', ');

          const docId = `client-${crypto.randomBytes(8).toString('hex')}`;
          
          const dataToInsert = {
            name: firstName && lastName ? `${firstName} ${lastName}` : contactName,
            company: contactName,
            email: email,
            phone: phone,
            address: address,
            type: 'client',
            contactType: 'client',
            userId: CARWYN_UID,
            creatorEmail: CARWYN_EMAIL,
            source: 'CSV Import',
            createdAt: new Date().toISOString()
          };

          await upsertDocument('contacts', docId, dataToInsert);
          count++;
          process.stdout.write(`\rInserted ${count} / ${results.length}`);
          
          // Slight delay to avoid rate limits
          await delay(50);
        } catch (err) {
          console.error(`\nError inserting row ${row['*ContactName']}:`, err.message);
        }
      }
      
      console.log(`\nImport complete! Successfully imported ${count} client contacts for Carwyn.`);
    });
}

run().catch(console.error);
