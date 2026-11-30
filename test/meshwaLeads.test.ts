import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { 
  KNOWN_TEAM_ROSTER, 
  handleIncomingVoice, 
  handleIncomingSms, 
  findPhoneByUid, 
  findAssignedNumberForUid,
  isAllowedCallDestination 
} from '../server/routes/twilio';
import { TEAM_CONFIG } from '../src/config/teamConfig';
import { CANONICAL_TEAM_MEMBERS, resolveInstantRole } from '../src/contexts/RoleContext';
import { isLeadAssignedToUser } from '../src/pages/ColdCallingHub';

function createMockReqRes(options: { body?: any; query?: any; uid?: string; email?: string } = {}) {
  let statusCode = 200;
  const headers: Record<string, string> = {};
  let responseBody = '';

  const req: any = {
    body: options.body || {},
    query: options.query || {},
    uid: options.uid || '',
    user: { email: options.email || '' },
    headers: {},
    get: (name: string) => req.headers[name.toLowerCase()] || ''
  };

  const res: any = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    set(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return res;
    },
    send(content: string) {
      responseBody = content;
      return res;
    },
    json(content: any) {
      responseBody = typeof content === 'string' ? content : JSON.stringify(content);
      return res;
    }
  };

  return {
    req,
    res,
    getResult: () => ({ statusCode, headers, body: responseBody })
  };
}

describe('Meshwa Account & Dedicated Line (+61 495 108 008) Verification Suite', () => {
  const MESHWA_UID = 'mEshWa7yAsbVzcS7MQoe4CciHE32';
  const MESHWA_EMAIL = 'meshwa@humefreight.com.au';
  const MESHWA_NAME = 'Meshwa';
  const MESHWA_PHONE = '+61495108008';

  it('verifies Meshwa is configured in TEAM_CONFIG with dedicated line +61495108008', () => {
    const config = TEAM_CONFIG[MESHWA_EMAIL];
    expect(config).toBeDefined();
    expect(config.role).toBe('sales_rep');
    expect(config.name).toBe(MESHWA_NAME);
    expect(config.assignedNumber).toBe(MESHWA_PHONE);
  });

  it('verifies Meshwa is present in CANONICAL_TEAM_MEMBERS with dedicated line +61495108008', () => {
    const member = CANONICAL_TEAM_MEMBERS.find(m => m.email === MESHWA_EMAIL);
    expect(member).toBeDefined();
    expect(member?.uid).toBe(MESHWA_UID);
    expect(member?.role).toBe('sales_rep');
    expect(member?.name).toBe(MESHWA_NAME);
    expect(member?.assignedNumber).toBe(MESHWA_PHONE);
    expect(member?.status).toBe('active');
  });

  it('verifies Meshwa is present in Twilio KNOWN_TEAM_ROSTER with dedicated line +61495108008', () => {
    const rosterMatch = KNOWN_TEAM_ROSTER.find(m => m.email === MESHWA_EMAIL);
    expect(rosterMatch).toBeDefined();
    expect(rosterMatch?.uid).toBe(MESHWA_UID);
    expect(rosterMatch?.role).toBe('sales_rep');
    expect(rosterMatch?.name).toBe(MESHWA_NAME);
    expect(rosterMatch?.phone).toBe(MESHWA_PHONE);
  });

  it('verifies findAssignedNumberForUid and findPhoneByUid resolve Meshwa dedicated line by UID and by email (live Firebase Auth UID)', async () => {
    const assigned = await findAssignedNumberForUid(MESHWA_UID);
    expect(assigned).toBe(MESHWA_PHONE);

    const phone = await findPhoneByUid(MESHWA_UID);
    expect(phone).toBe(MESHWA_PHONE);

    // Also verify when Meshwa authenticates with a live Firebase Auth UID + meshwa@humefreight.com.au
    const liveFirebaseUid = 'meshwa_live_firebase_auth_uid_999';
    const assignedByEmail = await findAssignedNumberForUid(liveFirebaseUid, MESHWA_EMAIL);
    expect(assignedByEmail).toBe(MESHWA_PHONE);

    const phoneByEmail = await findPhoneByUid(liveFirebaseUid, MESHWA_EMAIL);
    expect(phoneByEmail).toBe(MESHWA_PHONE);

    // Subsequent UID-only lookup should also resolve +61495108008 after binding
    const assignedAfterBind = await findAssignedNumberForUid(liveFirebaseUid);
    expect(assignedAfterBind).toBe(MESHWA_PHONE);
  });

  it('verifies Meshwa phone is an authorized Australian destination', () => {
    expect(isAllowedCallDestination(MESHWA_PHONE)).toBe(true);
    expect(isAllowedCallDestination('0495108008')).toBe(true);
    expect(isAllowedCallDestination('+61 495 108 008')).toBe(true);
  });

  it('verifies Twilio inbound voice routes +61495108008 directly to Meshwa WebRTC client with dual recording', async () => {
    const { req, res, getResult } = createMockReqRes({
      body: {
        CallSid: 'CA_TEST_MESHWA_001',
        From: '+61412333444',
        To: MESHWA_PHONE
      }
    });

    await handleIncomingVoice(req, res);
    const result = getResult();

    expect(result.statusCode).toBe(200);
    expect(result.body).toContain('record="record-from-answer-dual"');
    // Must route specifically to Meshwa's WebRTC client identity
    expect(result.body).toContain(`<Client>${MESHWA_UID}</Client>`);
  });

  it('verifies Twilio inbound SMS to +61495108008 processes successfully for Meshwa', async () => {
    const { req, res, getResult } = createMockReqRes({
      body: {
        SmsSid: 'SM_TEST_MESHWA_001',
        From: '+61412333444',
        To: MESHWA_PHONE,
        Body: 'Hello Meshwa, can you provide an update on the transport quote?',
        SmsStatus: 'received'
      }
    });

    await handleIncomingSms(req, res);
    const result = getResult();

    expect(result.statusCode).toBe(200);
    expect(result.body).toContain('<Response></Response>');

    // Clean up test message from twilio_messages.json so the file remains pristine
    const twilioMsgPath = path.join(process.cwd(), 'server', 'data', 'twilio_messages.json');
    if (fs.existsSync(twilioMsgPath)) {
      try {
        const msgs = JSON.parse(fs.readFileSync(twilioMsgPath, 'utf8'));
        const cleaned = msgs.filter((m: any) => m.id !== 'SM_TEST_MESHWA_001');
        fs.writeFileSync(twilioMsgPath, JSON.stringify(cleaned, null, 2), 'utf8');
      } catch {
        // ignore
      }
    }
  });

  it('verifies resolveInstantRole resolves Meshwa as sales_rep instantly', () => {
    expect(resolveInstantRole(MESHWA_EMAIL)).toBe('sales_rep');
    expect(resolveInstantRole('meshwa@humefreight.com.au')).toBe('sales_rep');
  });

  it('verifies cold_calling_leads.json has exactly 50 fresh leads assigned to Meshwa with zero overlap with Foram', () => {
    const leadsPath = path.join(process.cwd(), 'server', 'data', 'cold_calling_leads.json');
    const leads = JSON.parse(fs.readFileSync(leadsPath, 'utf8'));

    const meshwaLeads = leads.filter((l: any) => l.assignedTo === MESHWA_UID);
    const foramLeads = leads.filter((l: any) => l.assignedTo === 'gy9cThP0Y3O4lENZjY45fdM2KG32');
    expect(meshwaLeads.length).toBe(50);
    expect(foramLeads.length).toBe(400);

    // Verify first lead of Meshwa slice (index 300)
    expect(leads[300].id).toBe('lead_apex_87382783');
    expect(leads[300].companyName).toBe('APEX TRANSPORT DEPOT');
    expect(leads[300].assignedTo).toBe(MESHWA_UID);
    expect(leads[300].assignedToName).toBe(MESHWA_NAME);
    expect(leads[300].assignedToEmail).toBe(MESHWA_EMAIL);

    // Verify last lead of Meshwa slice (index 349)
    expect(leads[349].id).toBe('lead_apex_87399997');
    expect(leads[349].companyName).toBe('FLOW ON PLUMBING');
    expect(leads[349].assignedTo).toBe(MESHWA_UID);
    expect(leads[349].assignedToName).toBe(MESHWA_NAME);
    expect(leads[349].assignedToEmail).toBe(MESHWA_EMAIL);

    // Verify lead 299 remains with Foram
    expect(leads[299].assignedTo).toBe('gy9cThP0Y3O4lENZjY45fdM2KG32');

    // Strict zero-overlap verification between Foram and Meshwa
    const foramIds = new Set(foramLeads.map((l: any) => l.id));
    const foramPhones = new Set(foramLeads.map((l: any) => l.phoneNumber));
    const foramCompanies = new Set(foramLeads.map((l: any) => (l.companyName || '').toLowerCase().trim()));

    for (const lead of meshwaLeads) {
      expect(lead.assignedTo).toBe(MESHWA_UID);
      expect(lead.assignedToName).toBe(MESHWA_NAME);
      expect(lead.assignedToEmail).toBe(MESHWA_EMAIL);
      expect(lead.phoneNumber).toMatch(/^\+61[2-478]\d{8}$/);

      expect(foramIds.has(lead.id)).toBe(false);
      expect(foramPhones.has(lead.phoneNumber)).toBe(false);
      expect(foramCompanies.has((lead.companyName || '').toLowerCase().trim())).toBe(false);
    }
  });

  it('verifies contacts.json has exactly 50 contacts for Meshwa with zero carriers and zero overlap with Foram', () => {
    const contactsPath = path.join(process.cwd(), 'server', 'data', 'contacts.json');
    const contacts = JSON.parse(fs.readFileSync(contactsPath, 'utf8'));

    const meshwaContacts = contacts.filter((c: any) => c.userId === MESHWA_UID);
    const foramContacts = contacts.filter((c: any) => c.userId === 'gy9cThP0Y3O4lENZjY45fdM2KG32');
    expect(meshwaContacts.length).toBe(50);
    expect(foramContacts.length).toBe(400);

    const carriers = meshwaContacts.filter((c: any) => (c.contactType || c.type || '').toLowerCase() === 'carrier');
    expect(carriers.length).toBe(0);

    const foramContactIds = new Set(foramContacts.map((c: any) => c.id));
    const foramContactPhones = new Set(foramContacts.map((c: any) => c.phone));

    for (const contact of meshwaContacts) {
      expect(contact.userId).toBe(MESHWA_UID);
      expect(contact.assignedRep).toBe(MESHWA_NAME);
      expect(contact.phone).toMatch(/^\+61[2-478]\d{8}$/);
      expect(contact.type).toBe('lead');

      expect(foramContactIds.has(contact.id)).toBe(false);
      expect(foramContactPhones.has(contact.phone)).toBe(false);
    }
  });

  it('verifies isLeadAssignedToUser correctly isolates Meshwa leads and blocks others', () => {
    const leadsPath = path.join(process.cwd(), 'server', 'data', 'cold_calling_leads.json');
    const leads = JSON.parse(fs.readFileSync(leadsPath, 'utf8'));

    const meshwaByUid = leads.filter((l: any) => isLeadAssignedToUser(l, MESHWA_UID, ''));
    expect(meshwaByUid.length).toBe(50);

    const meshwaByEmail = leads.filter((l: any) => isLeadAssignedToUser(l, '', MESHWA_EMAIL));
    expect(meshwaByEmail.length).toBe(50);

    // Other reps must see zero of Meshwa leads
    const carwynSees = meshwaByUid.filter((l: any) => isLeadAssignedToUser(l, '6jIHGmNddCWpkmI8Nhxw9PT4DIE3', 'sales@humefreight.com.au'));
    expect(carwynSees.length).toBe(0);

    const natashaSees = meshwaByUid.filter((l: any) => isLeadAssignedToUser(l, 'heoZG83yAsbVzcS7MQoe4CciHE32', 'natasha@humefreight.com.au'));
    expect(natashaSees.length).toBe(0);
  });
});
