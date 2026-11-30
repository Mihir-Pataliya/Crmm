import { describe, it, expect } from 'vitest';
import { extractDomain, isDomainMatch, doesContactMatchCompany } from '../src/lib/domainMatcher';
import fs from 'fs';
import path from 'path';

describe('Domain Matcher & Auto-Association Unit Tests', () => {
  it('extractDomain correctly parses URLs, emails, and raw domains', () => {
    expect(extractDomain('https://www.bamfulfillment.com.au/contact')).toBe('bamfulfillment.com.au');
    expect(extractDomain('http://bamfulfillment.com.au')).toBe('bamfulfillment.com.au');
    expect(extractDomain('warehouse@bamfulfillment.com.au')).toBe('bamfulfillment.com.au');
    expect(extractDomain('WWW.AMAZON.COM.AU/orders?q=1')).toBe('amazon.com.au');
  });

  it('extractDomain rejects generic public consumer email providers to prevent false associations', () => {
    expect(extractDomain('john.doe@gmail.com')).toBe('');
    expect(extractDomain('user@yahoo.com.au')).toBe('');
    expect(extractDomain('kate@outlook.com')).toBe('');
    expect(extractDomain('customer@bigpond.com')).toBe('');
    expect(extractDomain('driver@hotmail.com')).toBe('');
  });

  it('isDomainMatch supports exact and subdomain matching', () => {
    expect(isDomainMatch('bamfulfillment.com.au', 'bamfulfillment.com.au')).toBe(true);
    expect(isDomainMatch('melbourne.bamfulfillment.com.au', 'bamfulfillment.com.au')).toBe(true);
    expect(isDomainMatch('bamfulfillment.com.au', 'sydney.bamfulfillment.com.au')).toBe(true);
    expect(isDomainMatch('bamfulfillment.com.au', 'tollgroup.com')).toBe(false);
  });

  it('doesContactMatchCompany correctly associates contact with company via domain', () => {
    const company = {
      id: 'comp_bam_1',
      name: 'BAM Fulfillment Pty Ltd',
      domain: 'bamfulfillment.com.au',
      website: 'https://www.bamfulfillment.com.au'
    };

    const contactCorporate = {
      id: 'cont_1',
      name: 'Mark Taylor',
      email: 'operations@bamfulfillment.com.au',
      company: ''
    };

    const contactPersonal = {
      id: 'cont_2',
      name: 'John Smith',
      email: 'johnsmith@gmail.com',
      company: 'Some Other Co'
    };

    const contactNameMatch = {
      id: 'cont_3',
      name: 'Sarah Lee',
      email: 'sarah@randomemail.com',
      company: 'BAM Fulfillment Pty Ltd'
    };

    expect(doesContactMatchCompany(contactCorporate, company)).toBe(true);
    expect(doesContactMatchCompany(contactPersonal, company)).toBe(false);
    expect(doesContactMatchCompany(contactNameMatch, company)).toBe(true);
  });
});

describe('Contacts and Cold Calling Leads File Consistency', () => {
  it('verifies cold_calling_leads.json and contacts.json exist and are well-formed', () => {
    const leadsPath = path.join(process.cwd(), 'server', 'data', 'cold_calling_leads.json');
    const contactsPath = path.join(process.cwd(), 'server', 'data', 'contacts.json');

    expect(fs.existsSync(leadsPath)).toBe(true);
    expect(fs.existsSync(contactsPath)).toBe(true);

    const leads = JSON.parse(fs.readFileSync(leadsPath, 'utf8'));
    const contacts = JSON.parse(fs.readFileSync(contactsPath, 'utf8'));

    expect(Array.isArray(leads)).toBe(true);
    expect(Array.isArray(contacts)).toBe(true);
    expect(leads.length).toBeGreaterThanOrEqual(350);
    expect(contacts.length).toBeGreaterThanOrEqual(350);

    // Verify Foram has 400 leads and Meshwa has 50 leads
    const foramLeads = leads.filter(l => l.assignedTo === 'gy9cThP0Y3O4lENZjY45fdM2KG32');
    const meshwaLeads = leads.filter(l => l.assignedTo === 'mEshWa7yAsbVzcS7MQoe4CciHE32');
    expect(foramLeads.length).toBe(400);
    expect(meshwaLeads.length).toBe(50);
  });
});
