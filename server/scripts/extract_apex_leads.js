import fs from 'fs';
import path from 'path';
import xlsx from 'xlsx';

const EXCEL_PATH = '/Users/ankur/Downloads/apex_customers_MASTER.xlsx';
const LEADS_OUT_PATH = path.join(process.cwd(), 'server', 'data', 'cold_calling_leads.json');
const CONTACTS_OUT_PATH = path.join(process.cwd(), 'server', 'data', 'contacts.json');

export const FORAM_UID = 'gy9cThP0Y3O4lENZjY45fdM2KG32';
export const FORAM_EMAIL = 'foram@humefreight.com.au';
export const FORAM_NAME = 'Foram';

export const MESHWA_UID = 'mEshWa7yAsbVzcS7MQoe4CciHE32';
export const MESHWA_EMAIL = 'meshwa@humefreight.com.au';
export const MESHWA_NAME = 'Meshwa';

function parseAustralianPhone(rawPhone) {
  if (!rawPhone) return null;
  const str = String(rawPhone).trim();
  const parts = str.split(/[\/,;\n]/);

  // 1. Mobile check (04... / 614...)
  for (const part of parts) {
    const d = part.replace(/\D/g, '');
    if (d.startsWith('04') && d.length === 10) {
      return {
        e164: '+61' + d.slice(1),
        display: d.slice(0, 4) + ' ' + d.slice(4, 7) + ' ' + d.slice(7)
      };
    }
    if (d.startsWith('614') && d.length === 11) {
      return {
        e164: '+' + d,
        display: '0' + d.slice(2, 5) + ' ' + d.slice(5, 8) + ' ' + d.slice(8)
      };
    }
  }

  // 2. Landline check (02/03/07/08 or 612/613/617/618)
  for (const part of parts) {
    const d = part.replace(/\D/g, '');
    if ((d.startsWith('02') || d.startsWith('03') || d.startsWith('07') || d.startsWith('08')) && d.length === 10) {
      return {
        e164: '+61' + d.slice(1),
        display: '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + ' ' + d.slice(6)
      };
    }
    if ((d.startsWith('612') || d.startsWith('613') || d.startsWith('617') || d.startsWith('618')) && d.length === 11) {
      return {
        e164: '+' + d,
        display: '(' + d.slice(2, 4) + ') ' + d.slice(4, 8) + ' ' + d.slice(8)
      };
    }
  }

  return null;
}

export function extractAndAppendLeads(additionalCount = 100) {
  if (!fs.existsSync(EXCEL_PATH)) {
    throw new Error(`Master Excel file not found at: ${EXCEL_PATH}`);
  }

  let existingLeads = [];
  let existingContacts = [];

  if (fs.existsSync(LEADS_OUT_PATH)) {
    try {
      existingLeads = JSON.parse(fs.readFileSync(LEADS_OUT_PATH, 'utf8'));
    } catch (e) {
      console.warn('[extract_apex_leads] Warning parsing existing leads file:', e.message);
    }
  }

  if (fs.existsSync(CONTACTS_OUT_PATH)) {
    try {
      existingContacts = JSON.parse(fs.readFileSync(CONTACTS_OUT_PATH, 'utf8'));
    } catch (e) {
      console.warn('[extract_apex_leads] Warning parsing existing contacts file:', e.message);
    }
  }

  console.log(`[extract_apex_leads] Found ${existingLeads.length} existing leads and ${existingContacts.length} existing contacts.`);

  const seenPhones = new Set(existingLeads.map(l => l.phoneNumber));
  const seenIds = new Set(existingLeads.map(l => l.id.replace('lead_apex_', '')));

  const wb = xlsx.readFile(EXCEL_PATH);
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = xlsx.utils.sheet_to_json(sheet);

  console.log(`[extract_apex_leads] Read ${rows.length} total rows from sheet "${wb.SheetNames[0]}"`);

  const newLeads = [];
  const newContacts = [];

  for (const row of rows) {
    const docNum = String(row['ID'] || '').trim();
    if (!docNum || seenIds.has(docNum)) continue;

    const phoneRes = parseAustralianPhone(row['Phone']);
    if (!phoneRes || seenPhones.has(phoneRes.e164)) continue;

    const company = String(row['Name'] || '').trim();
    const contact = String(row['Contact Name'] || '').trim();
    if (!company && !contact) continue;

    seenPhones.add(phoneRes.e164);
    seenIds.add(docNum);

    const email = String(row['Email'] || '').trim();
    const address = [row['Address 1'], row['Address 2']].filter(Boolean).map(s => String(s).trim()).filter(Boolean).join(', ');
    const suburb = String(row['Suburb'] || '').trim();
    const state = String(row['State'] || 'VIC').trim();
    const postcode = String(row['Postcode'] || '').trim();

    const notesParts = [
      row['Customer Code'] ? 'Code: ' + row['Customer Code'] : '',
      row['Residential'] && row['Residential'] !== 'No' ? 'Residential: ' + row['Residential'] : '',
      row['Special Instr Delivery'] ? 'Delivery: ' + row['Special Instr Delivery'] : '',
      row['Special Instr Pickup'] ? 'Pickup: ' + row['Special Instr Pickup'] : ''
    ].filter(Boolean);

    const leadId = 'lead_apex_' + docNum;
    const contactId = 'contact_apex_' + docNum;
    const now = new Date().toISOString();

    const leadDoc = {
      id: leadId,
      companyName: company || contact,
      contactPerson: contact || company,
      phoneNumber: phoneRes.e164,
      displayPhone: phoneRes.display,
      email: email.includes('@') ? email : '',
      address,
      suburb,
      state,
      postcode,
      notes: notesParts.join(' | ') || 'Apex Master Customer Lead',
      status: 'not_called',
      assignedTo: FORAM_UID,
      assignedToName: FORAM_NAME,
      assignedToEmail: FORAM_EMAIL,
      totalCallsMade: 0,
      createdAt: now,
      updatedAt: now
    };

    const contactDoc = {
      id: contactId,
      name: contact || company,
      company: company || contact,
      phone: phoneRes.e164,
      displayPhone: phoneRes.display,
      email: email.includes('@') ? email : '',
      address,
      suburb,
      state,
      postcode,
      contactType: 'lead',
      type: 'lead',
      userId: FORAM_UID,
      assignedRep: FORAM_NAME,
      notes: notesParts.join(' | ') || 'Apex Master Customer Lead',
      source: 'Apex Master Excel Import',
      createdAt: now,
      updatedAt: now
    };

    newLeads.push(leadDoc);
    newContacts.push(contactDoc);

    if (newLeads.length === additionalCount) break;
  }

  const combinedLeads = [...existingLeads, ...newLeads];
  const combinedContacts = [...existingContacts, ...newContacts];

  fs.mkdirSync(path.dirname(LEADS_OUT_PATH), { recursive: true });
  fs.writeFileSync(LEADS_OUT_PATH, JSON.stringify(combinedLeads, null, 2), 'utf8');
  fs.writeFileSync(CONTACTS_OUT_PATH, JSON.stringify(combinedContacts, null, 2), 'utf8');

  console.log(`[extract_apex_leads] Successfully added ${newLeads.length} new leads. Total leads now: ${combinedLeads.length}`);
  console.log(`[extract_apex_leads] Successfully added ${newContacts.length} new contacts. Total contacts now: ${combinedContacts.length}`);

  return {
    addedLeadsCount: newLeads.length,
    addedContactsCount: newContacts.length,
    totalLeads: combinedLeads.length,
    totalContacts: combinedContacts.length,
    coldLeads: combinedLeads,
    contacts: combinedContacts
  };
}

// Self-executing if run directly
if (process.argv[1] && process.argv[1].endsWith('extract_apex_leads.js')) {
  try {
    const res = extractAndAppendLeads(100);
    console.log(`Done! Extracted and appended ${res.addedLeadsCount} new leads for Foram (${FORAM_EMAIL}). Total: ${res.totalLeads}.`);
  } catch (err) {
    console.error('Failed to extract and append leads:', err);
    process.exit(1);
  }
}
