/**
 * Domain Matching & Auto-Association Utility
 * Normalizes company domains and contact email domains to automatically associate
 * contacts with companies in UweGrow Freight CRM.
 */

const PUBLIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.com.au',
  'ymail.com',
  'hotmail.com',
  'hotmail.com.au',
  'outlook.com',
  'outlook.com.au',
  'live.com',
  'live.com.au',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'mail.com',
  'proton.me',
  'protonmail.com',
  'zoho.com',
  'bigpond.com',
  'bigpond.net.au',
  'optusnet.com.au',
  'telstra.com',
  'tpg.com.au',
  'iinet.net.au',
  'dodo.com.au'
]);

/**
 * Cleanly extracts a normalized corporate domain from a URL, email, or domain string.
 * Returns empty string if the domain is invalid or is a generic public email provider.
 */
export function extractDomain(input?: string | null): string {
  if (!input || typeof input !== 'string') return '';
  let str = input.trim().toLowerCase();

  // If email address, grab domain part
  if (str.includes('@')) {
    str = str.split('@')[1] || '';
  }

  // Strip protocol, www, paths, queries, ports
  str = str
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .split('/')[0]
    .split('?')[0]
    .split(':')[0]
    .trim();

  // Validate basic domain structure (must have at least one dot)
  if (!str || !str.includes('.') || str.length < 4) return '';

  // Reject generic public consumer email providers to prevent accidental mass-association
  if (PUBLIC_EMAIL_DOMAINS.has(str)) return '';

  return str;
}

/**
 * Checks if two domains match (including subdomains, e.g. depot.bamfulfillment.com.au matching bamfulfillment.com.au)
 */
export function isDomainMatch(domainA?: string | null, domainB?: string | null): boolean {
  const da = extractDomain(domainA);
  const db = extractDomain(domainB);
  if (!da || !db) return false;
  if (da === db) return true;

  // Subdomain match: da is subdomain of db, or db is subdomain of da
  if (da.endsWith('.' + db) || db.endsWith('.' + da)) return true;

  return false;
}

/**
 * Evaluates whether a contact is associated with a company based on:
 * 1. Direct companyId link
 * 2. Company's contactIds array
 * 3. Exact or normalized company name match
 * 4. Corporate email domain matching company domain or website
 */
export function doesContactMatchCompany(contact: any, company: any): boolean {
  if (!contact || !company) return false;

  // 1. Direct explicit ID link
  if (contact.companyId && String(contact.companyId) === String(company.id)) {
    return true;
  }
  if (Array.isArray(company.contactIds) && company.contactIds.includes(contact.id)) {
    return true;
  }

  // 2. Company name match
  const compName = String(company.name || '').trim().toLowerCase();
  const contactComp = String(contact.company || '').trim().toLowerCase();
  if (compName && contactComp && compName === contactComp) {
    return true;
  }

  // 3. Corporate email domain match
  const companyDomain = extractDomain(company.domain || company.website || company.email);
  const contactEmailDomain = extractDomain(contact.email);

  if (companyDomain && contactEmailDomain && isDomainMatch(companyDomain, contactEmailDomain)) {
    return true;
  }

  return false;
}
