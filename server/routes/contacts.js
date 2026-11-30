import express from 'express';
import fs from 'fs';
import path from 'path';
import { requireFirebaseAuth, checkUserAdmin } from '../security.js';
import { KNOWN_TEAM_ROSTER } from './twilio.js';

const router = express.Router();
const CONTACTS_FILE_PATH = path.join(process.cwd(), 'server', 'data', 'contacts.json');

function loadContactsFromFile() {
  try {
    if (fs.existsSync(CONTACTS_FILE_PATH)) {
      const content = fs.readFileSync(CONTACTS_FILE_PATH, 'utf8');
      return JSON.parse(content);
    }
  } catch (err) {
    console.error('[Contacts API] Error reading contacts file:', err);
  }
  return [];
}

function saveContactsToFile(contacts) {
  try {
    fs.mkdirSync(path.dirname(CONTACTS_FILE_PATH), { recursive: true });
    fs.writeFileSync(CONTACTS_FILE_PATH, JSON.stringify(contacts, null, 2), 'utf8');
  } catch (err) {
    console.error('[Contacts API] Error saving contacts file:', err);
  }
}

// GET /api/contacts - returns contacts filtered for user or all for admin
router.get('/', requireFirebaseAuth, (req, res) => {
  const allContacts = loadContactsFromFile();
  const callerUid = req.uid;
  const callerEmail = (req.user?.email || '').toLowerCase().trim();

  const rosterEntry = KNOWN_TEAM_ROSTER.find(
    m => m.uid === callerUid || (callerEmail && m.email.toLowerCase() === callerEmail)
  );
  const isAdmin = checkUserAdmin(req, rosterEntry);

  if (isAdmin) {
    return res.json({ contacts: allContacts, total: allContacts.length });
  }

  // Non-admin sales reps (like Foram & Meshwa) see ONLY their own assigned contacts/leads
  const isForam = callerUid === 'gy9cThP0Y3O4lENZjY45fdM2KG32' || 
                  callerEmail === 'foram@humefreight.com.au' ||
                  (rosterEntry?.name || '').toLowerCase() === 'foram';
  const isMeshwa = callerUid === 'mEshWa7yAsbVzcS7MQoe4CciHE32' || 
                   callerEmail === 'meshwa@humefreight.com.au' ||
                   (rosterEntry?.name || '').toLowerCase() === 'meshwa';

  const visible = allContacts.filter(c => {
    const isCarrier = (c.contactType || c.type || '').toLowerCase() === 'carrier';
    if ((isForam || isMeshwa) && isCarrier) return false;

    return (
      c.userId === callerUid || 
      c.assignedTo === callerUid ||
      (callerEmail && c.assignedToEmail?.toLowerCase() === callerEmail) ||
      (isForam && (c.userId === 'gy9cThP0Y3O4lENZjY45fdM2KG32' || (c.assignedRep || '').toLowerCase() === 'foram')) ||
      (isMeshwa && (c.userId === 'mEshWa7yAsbVzcS7MQoe4CciHE32' || (c.assignedRep || '').toLowerCase() === 'meshwa'))
    );
  });

  return res.json({ contacts: visible, total: visible.length });
});

// GET /api/contacts/:id - get single contact
router.get('/:id', requireFirebaseAuth, (req, res) => {
  const { id } = req.params;
  const allContacts = loadContactsFromFile();
  const contact = allContacts.find(c => c.id === id);
  if (!contact) {
    return res.status(404).json({ error: 'Contact not found' });
  }
  return res.json({ contact });
});

// POST /api/contacts - add new contact
router.post('/', requireFirebaseAuth, (req, res) => {
  const data = req.body || {};
  const allContacts = loadContactsFromFile();

  const now = new Date().toISOString();
  const id = data.id || `contact_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const contact = {
    ...data,
    id,
    userId: data.userId || req.uid,
    createdAt: data.createdAt || now,
    updatedAt: now
  };

  allContacts.unshift(contact);
  saveContactsToFile(allContacts);

  return res.json({ success: true, contact });
});

const LEADS_FILE_PATH = path.join(process.cwd(), 'server', 'data', 'cold_calling_leads.json');

const STAGE_TO_OUTCOME = {
  not_called: 'Not Contacted',
  attempted: 'Attempted / Ringing',
  contacted: 'Contacted / In Discussion',
  followup_required: 'Follow-up Scheduled',
  interested: 'Interested / Warm',
  quoting: 'Quoting / Pricing Sent',
  converted: 'Customer Won / Active',
  gatekeeper: 'Gatekeeper Blocked',
  not_interested: 'Not Interested / Lost'
};

function syncContactToLeads(contact, updates) {
  try {
    if (!fs.existsSync(LEADS_FILE_PATH)) return;
    const leadsRaw = fs.readFileSync(LEADS_FILE_PATH, 'utf8');
    const leads = JSON.parse(leadsRaw);
    if (!Array.isArray(leads) || leads.length === 0) return;

    const clean = (p) => String(p || '').replace(/[^\d]/g, '').slice(-8);
    const contactPhoneDigits = clean(contact.phone);
    const apexSuffix = contact.id?.startsWith('contact_apex_') ? contact.id.replace('contact_apex_', '') : null;

    let matchedLead = null;
    for (const lead of leads) {
      if (apexSuffix && lead.id === `lead_apex_${apexSuffix}`) {
        matchedLead = lead;
        break;
      }
      if (lead.id === contact.id || lead.contactId === contact.id) {
        matchedLead = lead;
        break;
      }
      if (contactPhoneDigits && clean(lead.phoneNumber) === contactPhoneDigits) {
        matchedLead = lead;
        break;
      }
      if (contact.email && lead.email && contact.email.toLowerCase().trim() === lead.email.toLowerCase().trim()) {
        matchedLead = lead;
        break;
      }
    }

    if (matchedLead) {
      const newStage = updates.leadStage || updates.status;
      if (newStage) {
        matchedLead.status = newStage;
        if (STAGE_TO_OUTCOME[newStage]) {
          matchedLead.lastOutcome = STAGE_TO_OUTCOME[newStage];
        }
      }
      if (updates.rating !== undefined) {
        matchedLead.rating = updates.rating;
        matchedLead.reviewRating = updates.rating;
      }
      if (updates.reviewRating !== undefined) {
        matchedLead.rating = updates.reviewRating;
        matchedLead.reviewRating = updates.reviewRating;
      }
      if (updates.reviewNotes !== undefined) {
        matchedLead.reviewNotes = updates.reviewNotes;
      }
      if (updates.notes !== undefined) {
        matchedLead.notes = updates.notes;
      }
      matchedLead.updatedAt = new Date().toISOString();
      fs.writeFileSync(LEADS_FILE_PATH, JSON.stringify(leads, null, 2), 'utf8');
    }
  } catch (err) {
    console.error('[Contacts API] Error syncing contact to leads:', err);
  }
}

// PATCH /api/contacts/:id - update contact details or leadStage
router.patch('/:id', requireFirebaseAuth, (req, res) => {
  const { id } = req.params;
  const updates = req.body || {};
  const allContacts = loadContactsFromFile();

  const idx = allContacts.findIndex(c => c.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Contact not found' });
  }

  const existing = allContacts[idx];
  const callerUid = req.uid;
  if (!callerUid) {
    return res.status(401).json({ error: 'Unauthorized: No user session' });
  }

  const updatedContact = {
    ...existing,
    ...updates,
    updatedAt: new Date().toISOString()
  };

  allContacts[idx] = updatedContact;
  saveContactsToFile(allContacts);

  // Sync stage and status updates to cold calling leads if applicable
  syncContactToLeads(updatedContact, updates);

  return res.json({ success: true, contact: updatedContact });
});

// DELETE /api/contacts/:id
router.delete('/:id', requireFirebaseAuth, (req, res) => {
  const { id } = req.params;
  let allContacts = loadContactsFromFile();
  const idx = allContacts.findIndex(c => c.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Contact not found' });
  }
  allContacts.splice(idx, 1);
  saveContactsToFile(allContacts);
  return res.json({ success: true, message: 'Contact deleted' });
});

export default router;
