import xlsx from 'xlsx';
import {  upsertDocument  } from './firebaseRest.js';
import crypto from 'crypto';

const FILE_PATH = '/Users/ankur/Downloads/gen:ds/HUME FREIGHT.xlsx';

// Known UID for Carwyn
const CARWYN_UID = '6jIHGmNddCWpkmI8Nhxw9PT4DIE3';

function excelDateToJSDate(serial) {
  if (!serial || typeof serial !== 'number') return null;
  // Excel dates are days since 1900-01-01 (with a 1904 leap year bug)
  const utc_days = Math.floor(serial - 25569);
  const utc_value = utc_days * 86400;                                        
  const date_info = new Date(utc_value * 1000);
  return date_info.toISOString();
}

async function run() {
  console.log(`Reading Excel from ${FILE_PATH}...`);
  const wb = xlsx.readFile(FILE_PATH);
  const sheet = wb.Sheets['All Jobs']; // Read specifically from the All Jobs sheet
  if (!sheet) throw new Error("Could not find 'All Jobs' sheet");
  const rows = xlsx.utils.sheet_to_json(sheet);
  
  console.log(`Parsed ${rows.length} rows. Uploading to Firestore...`);
  
  let count = 0;
  for (const row of rows) {
    try {
      const jobRef = row['Job No.'] || '';
      if (!jobRef) continue;
      
      const salesPerson = row['Sales'] || '';
      let assignedToId = '';
      if (salesPerson.toLowerCase().includes('carwyn')) {
        assignedToId = CARWYN_UID;
      }
      
      const customerPrice = Number(row['Cx price']) || 0;
      const carrierCost = Number(row['Frieght ']) || 0; // Note the space at the end
      const profit = customerPrice - carrierCost;
      
      const statusMap = {
        'Complete': 'delivered',
        'Cancel': 'cancelled',
        'Booked': 'booked'
      };
      
      const rawStatus = row['Status'] || '';
      let status = statusMap[rawStatus] || 'pending';
      if (rawStatus.toLowerCase().includes('transit')) status = 'in_transit';
      if (rawStatus.toLowerCase().includes('deliver')) status = 'delivered';
      
      // Normalize platform name from Excel
      const rawPlatform = (row['Platform'] || '').trim();
      const platformMap = {
        'B2B': 'B2B',
        'Truckit': 'Truckit',
        'Truck IT': 'Truckit',
        'Truck it': 'Truckit',
        'Loadshift': 'Loadshift',
        'Loadshift ': 'Loadshift',
      };
      const platform = platformMap[rawPlatform] || rawPlatform || 'Other';

      const trackingNumber = (row['Tracking '] || '').toString().trim();
      const portalLink = (row['Portal Link'] || '').toString().trim();
      const trackingLink = (row['Tracking link'] || '').toString().trim();

      const data = {
        jobRef: String(jobRef),
        assignedTo: salesPerson,
        assignedToId,
        platform,
        bookedDate: excelDateToJSDate(row['Book']),
        pickupDate: excelDateToJSDate(row['Pickup']),
        etaDate: excelDateToJSDate(row['ETA']),
        carrier: (row['Freight'] || '').toString().trim(),
        status,
        customerPrice,
        carrierCost,
        profit,
        trackingNumber,
        trackingLink,
        portalLink,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      
      // Use jobRef as stable doc ID to allow safe re-imports without duplicates
      const safeRef = String(jobRef).replace(/[^a-zA-Z0-9_-]/g, '_');
      const docId = `job_${safeRef}`;
      
      await upsertDocument('freight_jobs', docId, data);
      count++;
      
      if (count % 10 === 0) {
        console.log(`Uploaded ${count}/${rows.length} jobs...`);
      }
      
      // small delay to avoid rate limits if using REST API heavily
      await new Promise(res => setTimeout(res, 50));
    } catch (err) {
      console.error(`Error uploading job:`, err.message);
    }
  }
  
  console.log(`Successfully uploaded ${count} jobs.`);
}

run().catch(console.error);
