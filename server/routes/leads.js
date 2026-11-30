import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { requireFirebaseAuth, checkUserAdmin } from '../security.js';
import { KNOWN_TEAM_ROSTER, loadPersistedRecordings } from './twilio.js';

const router = express.Router();
const LEADS_FILE_PATH = path.join(process.cwd(), 'server', 'data', 'cold_calling_leads.json');
const TMP_LEADS_PATH = path.join(process.cwd(), 'tmp', 'cold_calling_leads.json');

function getCandidateLeadPaths() {
  return [
    LEADS_FILE_PATH,
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/cold_calling_leads.json'),
    path.join(process.cwd(), 'data', 'cold_calling_leads.json'),
    TMP_LEADS_PATH
  ];
}

function loadLeadsFromFile() {
  for (const p of getCandidateLeadPaths()) {
    try {
      if (fs.existsSync(p)) {
        const content = fs.readFileSync(p, 'utf8');
        const parsed = JSON.parse(content);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (err) {}
  }
  return [];
}

function saveLeadsToFile(leads) {
  if (!Array.isArray(leads)) return;
  const pathsToTry = [
    LEADS_FILE_PATH,
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/cold_calling_leads.json'),
    TMP_LEADS_PATH
  ];
  for (const p of pathsToTry) {
    try {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, JSON.stringify(leads, null, 2), 'utf8');
      break;
    } catch (err) {}
  }
}

const CONTACTS_FILE_PATH = path.join(process.cwd(), 'server', 'data', 'contacts.json');

function syncLeadToContacts(lead, updates) {
  try {
    if (!fs.existsSync(CONTACTS_FILE_PATH)) return;
    const contactsRaw = fs.readFileSync(CONTACTS_FILE_PATH, 'utf8');
    const contacts = JSON.parse(contactsRaw);
    if (!Array.isArray(contacts) || contacts.length === 0) return;

    const clean = (p) => String(p || '').replace(/[^\d]/g, '').slice(-8);
    const leadPhoneDigits = clean(lead.phoneNumber);
    const apexSuffix = lead.id?.startsWith('lead_apex_') ? lead.id.replace('lead_apex_', '') : null;

    let matchedContact = null;
    for (const c of contacts) {
      if (apexSuffix && c.id === `contact_apex_${apexSuffix}`) {
        matchedContact = c;
        break;
      }
      if (c.id === lead.id || lead.contactId === c.id) {
        matchedContact = c;
        break;
      }
      if (leadPhoneDigits && clean(c.phone) === leadPhoneDigits) {
        matchedContact = c;
        break;
      }
      if (lead.email && c.email && lead.email.toLowerCase().trim() === c.email.toLowerCase().trim()) {
        matchedContact = c;
        break;
      }
    }

    if (matchedContact) {
      const newStatus = updates.status || updates.leadStage;
      if (newStatus) {
        matchedContact.leadStage = newStatus;
        matchedContact.status = newStatus;
      }
      if (updates.rating !== undefined) {
        matchedContact.rating = updates.rating;
        matchedContact.reviewRating = updates.rating;
      }
      if (updates.reviewRating !== undefined) {
        matchedContact.rating = updates.reviewRating;
        matchedContact.reviewRating = updates.reviewRating;
      }
      if (updates.reviewNotes !== undefined) {
        matchedContact.reviewNotes = updates.reviewNotes;
      }
      if (updates.notes !== undefined) {
        matchedContact.notes = updates.notes;
      }
      matchedContact.updatedAt = new Date().toISOString();
      fs.writeFileSync(CONTACTS_FILE_PATH, JSON.stringify(contacts, null, 2), 'utf8');
    }
  } catch (err) {
    console.error('[Leads API] Error syncing lead to contacts:', err);
  }
}

// Cross-reference cold calling leads against Twilio Call History
export function syncLeadsWithCallHistory(leads) {
  if (!Array.isArray(leads) || leads.length === 0) return leads;
  let recs = [];
  try {
    recs = loadPersistedRecordings();
  } catch (e) {
    return leads;
  }
  if (!Array.isArray(recs) || recs.length === 0) return leads;

  const clean = (p) => String(p || '').replace(/[^\d]/g, '').slice(-8);

  const recMap = new Map();
  for (const r of recs) {
    const d1 = clean(r.phoneNumber);
    const d2 = clean(r.from);
    const d3 = clean(r.to);
    [d1, d2, d3].forEach(d => {
      if (d && d.length >= 8) {
        if (!recMap.has(d)) recMap.set(d, []);
        recMap.get(d).push(r);
      }
    });
  }

  let changed = false;
  for (const lead of leads) {
    const ld = clean(lead.phoneNumber);
    if (ld && recMap.has(ld)) {
      const matches = recMap.get(ld);
      // Sort newest first
      matches.sort((a, b) => new Date(b.timestamp || b.dateCreated || 0).getTime() - new Date(a.timestamp || a.dateCreated || 0).getTime());
      const latestCall = matches[0];
      const verifiedCallCount = Math.max(lead.totalCallsMade || 0, matches.length);

      if (lead.totalCallsMade !== verifiedCallCount) {
        lead.totalCallsMade = verifiedCallCount;
        changed = true;
      }

      // If status is not_called (Not Contacted), auto-update to contacted or attempted
      if (!lead.status || lead.status === 'not_called') {
        const dur = parseInt(latestCall.duration || '0', 10);
        lead.status = dur > 0 ? 'contacted' : 'attempted';
        lead.lastOutcome = dur > 0 ? 'Contacted / In Discussion' : 'Attempted / No Answer';
        changed = true;
      }

      const callTime = latestCall.timestamp || latestCall.dateCreated;
      if (callTime && (!lead.lastCalledAt || new Date(callTime) > new Date(lead.lastCalledAt))) {
        lead.lastCalledAt = callTime;
        lead.lastCallerName = latestCall.userName || '';
        lead.lastCallDuration = latestCall.duration || 0;
        lead.lastRecordingUrl = latestCall.recordingUrl || latestCall.audioUrl || null;
        changed = true;
      }

      lead.verifiedViaCallHistory = true;
      lead.callsFromCrmOnly = true;
    }
  }

  if (changed) {
    saveLeadsToFile(leads);
  }

  return leads;
}

// GET /api/leads - returns leads verified with call history
router.get('/', requireFirebaseAuth, (req, res) => {
  const rawLeads = loadLeadsFromFile();
  const allLeads = syncLeadsWithCallHistory(rawLeads);
  const callerUid = req.uid;
  const callerEmail = (req.user?.email || '').toLowerCase();

  // Check if caller is admin
  const rosterEntry = KNOWN_TEAM_ROSTER.find(
    m => m.uid === callerUid || (callerEmail && m.email.toLowerCase() === callerEmail)
  );
  const isAdmin = checkUserAdmin(req, rosterEntry);

  if (isAdmin) {
    return res.json({ leads: allLeads, total: allLeads.length });
  }

  // Non-admin strictly sees ONLY leads assigned to their account
  const isForam = callerEmail.includes('foram') || callerUid === 'gy9cThP0Y3O4lENZjY45fdM2KG32';
  const isMeshwa = callerEmail.includes('meshwa') || callerUid === 'mEshWa7yAsbVzcS7MQoe4CciHE32';
  const userLeads = allLeads.filter(l => {
    if (l.assignedTo && l.assignedTo === callerUid) return true;
    if (callerEmail && l.assignedToEmail && l.assignedToEmail.toLowerCase() === callerEmail) return true;
    if (isForam && (l.assignedTo === 'gy9cThP0Y3O4lENZjY45fdM2KG32' || l.assignedToEmail?.toLowerCase().includes('foram') || l.assignedToName?.toLowerCase() === 'foram')) {
      return true;
    }
    if (isMeshwa && (l.assignedTo === 'mEshWa7yAsbVzcS7MQoe4CciHE32' || l.assignedToEmail?.toLowerCase().includes('meshwa') || l.assignedToName?.toLowerCase() === 'meshwa')) {
      return true;
    }
    return false;
  });

  return res.json({ leads: userLeads, total: userLeads.length });
});

// POST /api/leads/sync-call-history - trigger explicit verification from call history
router.post('/sync-call-history', requireFirebaseAuth, (req, res) => {
  const rawLeads = loadLeadsFromFile();
  const synced = syncLeadsWithCallHistory(rawLeads);
  res.json({ success: true, count: synced.length, leads: synced });
});

// PATCH /api/leads/:id - update outcome, status, or notes
router.patch('/:id', requireFirebaseAuth, (req, res) => {
  const { id } = req.params;
  const updates = req.body || {};
  const allLeads = loadLeadsFromFile();

  const idx = allLeads.findIndex(l => l.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Lead not found' });
  }

  const existing = allLeads[idx];
  const callerUid = req.uid;
  if (!callerUid) {
    return res.status(401).json({ error: 'Unauthorized: No user session' });
  }

  const updatedLead = {
    ...existing,
    ...updates,
    updatedAt: new Date().toISOString()
  };

  allLeads[idx] = updatedLead;
  saveLeadsToFile(allLeads);

  // Synchronize changes back to contacts.json (leadStage, status, notes)
  syncLeadToContacts(updatedLead, updates);

  return res.json({ success: true, lead: updatedLead });
});

// POST /api/leads - create new lead
router.post('/', requireFirebaseAuth, (req, res) => {
  const newLeadData = req.body || {};
  const allLeads = loadLeadsFromFile();

  const now = new Date().toISOString();
  const id = newLeadData.id || `lead_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const lead = {
    ...newLeadData,
    id,
    totalCallsMade: newLeadData.totalCallsMade || 0,
    status: newLeadData.status || 'not_called',
    createdAt: newLeadData.createdAt || now,
    updatedAt: now
  };

  allLeads.unshift(lead);
  saveLeadsToFile(allLeads);

  return res.json({ success: true, lead });
});

export default router;
