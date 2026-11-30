import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { KNOWN_TEAM_ROSTER } from '../server/routes/twilio';
import { TEAM_CONFIG } from '../src/config/teamConfig';

describe('Foram Account & 100 Leads Verification', () => {
  const FORAM_UID = 'gy9cThP0Y3O4lENZjY45fdM2KG32';
  const FORAM_EMAIL = 'foram@humefreight.com.au';
  const FORAM_PHONE = '+61485078008';

  it('verifies Foram is configured with dedicated line in TEAM_CONFIG', () => {
    const config = TEAM_CONFIG[FORAM_EMAIL];
    expect(config).toBeDefined();
    expect(config.assignedNumber).toBe(FORAM_PHONE);
    expect(config.name).toBe('Foram');
    expect(config.role).toBe('sales_rep');
  });

  it('verifies Foram is present in Twilio backend KNOWN_TEAM_ROSTER', () => {
    const rosterMatch = KNOWN_TEAM_ROSTER.find(m => m.email === FORAM_EMAIL);
    expect(rosterMatch).toBeDefined();
    expect(rosterMatch?.uid).toBe(FORAM_UID);
    expect(rosterMatch?.phone).toBe(FORAM_PHONE);
  });

  it('verifies cold_calling_leads.json has 450 leads total (400 for Foram, 50 for Meshwa)', () => {
    const leadsPath = path.join(process.cwd(), 'server', 'data', 'cold_calling_leads.json');
    expect(fs.existsSync(leadsPath)).toBe(true);

    const leads = JSON.parse(fs.readFileSync(leadsPath, 'utf8'));
    expect(leads.length).toBe(450);

    const foramLeads = leads.filter((l: any) => l.assignedTo === FORAM_UID);
    const meshwaLeads = leads.filter((l: any) => l.assignedTo === 'mEshWa7yAsbVzcS7MQoe4CciHE32');

    expect(foramLeads.length).toBe(400);
    expect(meshwaLeads.length).toBe(50);

    for (const lead of foramLeads) {
      expect(lead.assignedTo).toBe(FORAM_UID);
      expect(lead.assignedToEmail).toBe(FORAM_EMAIL);
      expect(lead.assignedToName).toBe('Foram');
      expect(lead.phoneNumber).toMatch(/^\+61[2-478]\d{8}$/);
      expect(lead.companyName || lead.contactPerson).toBeTruthy();
      expect(['not_called', 'contacted', 'attempted', 'interested', 'followup_required', 'converted', 'gatekeeper', 'quoting', 'not_interested']).toContain(lead.status);
    }

    for (const lead of meshwaLeads) {
      expect(lead.assignedTo).toBe('mEshWa7yAsbVzcS7MQoe4CciHE32');
      expect(lead.assignedToEmail).toBe('meshwa@humefreight.com.au');
      expect(lead.assignedToName).toBe('Meshwa');
      expect(lead.phoneNumber).toMatch(/^\+61[2-478]\d{8}$/);
      expect(lead.companyName || lead.contactPerson).toBeTruthy();
    }
  });

  it('verifies contacts.json has 450 contacts total (400 owned by Foram, 50 owned by Meshwa)', () => {
    const contactsPath = path.join(process.cwd(), 'server', 'data', 'contacts.json');
    expect(fs.existsSync(contactsPath)).toBe(true);

    const contacts = JSON.parse(fs.readFileSync(contactsPath, 'utf8'));
    expect(contacts.length).toBe(450);

    const foramContacts = contacts.filter((c: any) => c.userId === FORAM_UID);
    const meshwaContacts = contacts.filter((c: any) => c.userId === 'mEshWa7yAsbVzcS7MQoe4CciHE32');

    expect(foramContacts.length).toBe(400);
    expect(meshwaContacts.length).toBe(50);

    for (const contact of foramContacts) {
      expect(contact.userId).toBe(FORAM_UID);
      expect(contact.assignedRep).toBe('Foram');
      expect(contact.phone).toMatch(/^\+61[2-478]\d{8}$/);
      expect(contact.type).toBe('lead');
      expect(contact.contactType).toBe('lead');
    }

    for (const contact of meshwaContacts) {
      expect(contact.userId).toBe('mEshWa7yAsbVzcS7MQoe4CciHE32');
      expect(contact.assignedRep).toBe('Meshwa');
      expect(contact.phone).toMatch(/^\+61[2-478]\d{8}$/);
      expect(contact.type).toBe('lead');
      expect(contact.contactType).toBe('lead');
    }
  });

  it('verifies instant role resolution without Firestore blocking', async () => {
    const { resolveInstantRole } = await import('../src/contexts/RoleContext');
    expect(resolveInstantRole('foram@humefreight.com.au')).toBe('sales_rep');
    expect(resolveInstantRole('admin@humefreight.com.au')).toBe('admin');
    expect(resolveInstantRole('sales@humefreight.com.au')).toBe('sales_rep');
    expect(resolveInstantRole('bookings@humefreight.com.au')).toBe('team_lead');
    expect(resolveInstantRole('random.admin.user@example.com')).toBe('sales_rep');
    expect(resolveInstantRole('vishwakarmaankur128@gmail.com')).toBe('admin');
    expect(resolveInstantRole(null)).toBe('sales_rep');
  });

  it('verifies Katie Riddle contact details are present and accessible', () => {
    const contactsPath = path.join(process.cwd(), 'server', 'data', 'contacts.json');
    const contacts = JSON.parse(fs.readFileSync(contactsPath, 'utf8'));
    const katie = contacts.find((c: any) => c.name.includes('Katie Riddle') || c.id === 'contact_apex_87432964');
    expect(katie).toBeDefined();
    expect(katie.phone).toBe('+61431536256');
    expect(katie.email).toBe('katiejriddle@outlook.com');
    expect(katie.suburb).toBe('Hamilton');
    expect(katie.userId).toBe(FORAM_UID);
  });

  it('verifies Foram sees her 400 leads and Meshwa sees her 50 leads with zero carriers', () => {
    const contactsPath = path.join(process.cwd(), 'server', 'data', 'contacts.json');
    const contacts = JSON.parse(fs.readFileSync(contactsPath, 'utf8'));
    // Filter as non-admin Foram
    const foramVisible = contacts.filter((c: any) => c.userId === FORAM_UID);
    expect(foramVisible.length).toBe(400);
    const foramCarriers = foramVisible.filter((c: any) => c.type === 'carrier' || c.contactType === 'Carrier');
    expect(foramCarriers.length).toBe(0);

    // Filter as non-admin Meshwa
    const meshwaVisible = contacts.filter((c: any) => c.userId === 'mEshWa7yAsbVzcS7MQoe4CciHE32');
    expect(meshwaVisible.length).toBe(50);
    const meshwaCarriers = meshwaVisible.filter((c: any) => c.type === 'carrier' || c.contactType === 'Carrier');
    expect(meshwaCarriers.length).toBe(0);
  });

  it('verifies isLeadAssignedToUser isolates 400 leads to Foram and 50 leads to Meshwa', async () => {
    const { isLeadAssignedToUser } = await import('../src/pages/ColdCallingHub');
    const leadsPath = path.join(process.cwd(), 'server', 'data', 'cold_calling_leads.json');
    const leads = JSON.parse(fs.readFileSync(leadsPath, 'utf8'));

    // Foram account checks
    const foramByUid = leads.filter((l: any) => isLeadAssignedToUser(l, FORAM_UID, ''));
    expect(foramByUid.length).toBe(400);

    const foramByEmail = leads.filter((l: any) => isLeadAssignedToUser(l, 'different_uid', FORAM_EMAIL));
    expect(foramByEmail.length).toBe(400);

    // Meshwa account checks
    const meshwaByUid = leads.filter((l: any) => isLeadAssignedToUser(l, 'mEshWa7yAsbVzcS7MQoe4CciHE32', ''));
    expect(meshwaByUid.length).toBe(50);

    const meshwaByEmail = leads.filter((l: any) => isLeadAssignedToUser(l, 'other_uid', 'meshwa@humefreight.com.au'));
    expect(meshwaByEmail.length).toBe(50);

    // Total must be 450
    expect(foramByUid.length + meshwaByUid.length).toBe(450);

    // Other reps must NOT see Foram or Meshwa leads
    const natashaLeads = leads.filter((l: any) => isLeadAssignedToUser(l, 'heoZG83yAsbVzcS7MQoe4CciHE32', 'natasha@humefreight.com.au'));
    expect(natashaLeads.length).toBe(0);

    const carwynLeads = leads.filter((l: any) => isLeadAssignedToUser(l, '6jIHGmNddCWpkmI8Nhxw9PT4DIE3', 'sales@humefreight.com.au'));
    expect(carwynLeads.length).toBe(0);

    const samLeads = leads.filter((l: any) => isLeadAssignedToUser(l, 'i9s07c19SwWmybKsU31kAWMOXkw2', 'operations@humefreight.com.au'));
    expect(samLeads.length).toBe(0);

    const bookingsLeads = leads.filter((l: any) => isLeadAssignedToUser(l, 'dh9SiuW5kAh1XFrObhMCbxeRkmA3', 'bookings@humefreight.com.au'));
    expect(bookingsLeads.length).toBe(0);
  });

  it('verifies Messages page includes direct Save/Edit Contact integration', () => {
    const messagesFile = fs.readFileSync(path.join(process.cwd(), 'src', 'pages', 'Messages.tsx'), 'utf8');
    expect(messagesFile).toContain('CreateContactModal');
    expect(messagesFile).toContain('showSaveContactModal');
    expect(messagesFile).toContain('Save Contact');
    expect(messagesFile).toContain('UserPlus');
  });
});
