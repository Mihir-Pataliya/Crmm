import { TEAM_CONFIG } from '../config/teamConfig';

export interface UserScopeIdentity {
  uid?: string | null;
  email?: string | null;
  displayName?: string | null;
}

/**
 * Returns all possible alias strings (lowercase, trimmed) that can represent the given user.
 * Examples for sales@humefreight.com.au: ['carwyn', '6jihgmn...', 'sales@humefreight.com.au']
 */
export function getUserAliases(user: UserScopeIdentity | null): Set<string> {
  const aliases = new Set<string>();
  if (!user) return aliases;

  const uid = (user.uid || '').trim().toLowerCase();
  const email = (user.email || '').trim().toLowerCase();
  const displayName = (user.displayName || '').trim().toLowerCase();

  if (uid) aliases.add(uid);
  if (email) aliases.add(email);
  if (displayName) aliases.add(displayName);

  // Lookup in TEAM_CONFIG
  if (email && TEAM_CONFIG[email]?.name) {
    aliases.add(TEAM_CONFIG[email].name.toLowerCase().trim());
  }

  // Canonical email to name mappings
  if (email === 'sales@humefreight.com.au' || uid === '6jihgmnddcwpkmi8nhxw9pt4die3') {
    aliases.add('carwyn');
    aliases.add('carwyn ');
  }
  if (email === 'foram@humefreight.com.au' || uid === 'gy9cthp0y3o4lenzjy45fdm2kg32') {
    aliases.add('foram');
    aliases.add('foram ');
  }
  if (email === 'meshwa@humefreight.com.au' || uid === 'meshwa7yasbvzcs7mqoe4ccihe32') {
    aliases.add('meshwa');
    aliases.add('meshwa ');
  }
  if (email === 'natasha@humefreight.com.au' || uid === 'heozg83yasbvzcs7mqoe4ccihe32') {
    aliases.add('natasha');
    aliases.add('natasha ');
  }
  if (email === 'operations@humefreight.com.au' || uid === 'i9s07c19swwmybksu31kawmoxkw2') {
    aliases.add('sam');
    aliases.add('sam ');
  }
  if (email === 'bookings@humefreight.com.au' || uid === 'dh9siuw5kah1xfrobhmcbxerkma3') {
    aliases.add('bookings');
  }

  return aliases;
}

/**
 * Determines if a freight job is assigned to or owned by the given user.
 */
export function isJobAssignedToUser(job: any, user: UserScopeIdentity | null): boolean {
  if (!user || !job) return false;

  const userUid = (user.uid || '').trim().toLowerCase();
  const userEmail = (user.email || '').trim().toLowerCase();
  const aliases = getUserAliases(user);

  const assignedTo = (job.assignedTo || '').trim().toLowerCase();
  const assignedToId = (job.assignedToId || '').trim().toLowerCase();
  const assignedToEmail = (job.assignedToEmail || '').trim().toLowerCase();

  // 1. Direct Email match on assigned email
  if (userEmail && assignedToEmail && assignedToEmail === userEmail) {
    return true;
  }

  // 2. Direct UID / alias match on assignedToId
  if (assignedToId && assignedToId !== 'unassigned') {
    if (userUid && assignedToId === userUid) return true;
    if (aliases.has(assignedToId)) return true;
  }

  // 3. Name & Alias matching on assignedTo
  if (assignedTo && assignedTo !== 'unassigned') {
    for (const alias of aliases) {
      if (!alias) continue;
      if (assignedTo === alias || (alias.length >= 3 && assignedTo.includes(alias))) {
        return true;
      }
    }
  }

  // If the job is explicitly assigned to someone else (assignedTo, assignedToId, or assignedToEmail is set and non-'unassigned'),
  // it MUST NOT be claimed by the creator/importer's userId.
  const isExplicitlyAssignedToSomeoneElse = 
    (assignedTo && assignedTo !== 'unassigned') ||
    (assignedToId && assignedToId !== 'unassigned') ||
    (assignedToEmail && assignedToEmail.length > 0);

  if (isExplicitlyAssignedToSomeoneElse) {
    return false;
  }

  // 4. Fallback: unassigned job created by this user
  if (userUid && job.userId && String(job.userId).trim().toLowerCase() === userUid) {
    return true;
  }

  return false;
}

/**
 * Resolves the primary URL slug / agent ID for an agent's profit profile (e.g., 'carwyn', 'foram', 'meshwa').
 */
export function getUserAgentId(user: UserScopeIdentity | null): string {
  if (!user) return 'unassigned';
  const email = (user.email || '').trim().toLowerCase();
  const uid = (user.uid || '').trim();

  if (email === 'sales@humefreight.com.au' || uid === '6jIHGmNddCWpkmI8Nhxw9PT4DIE3') return 'carwyn';
  if (email === 'natasha@humefreight.com.au' || uid === 'heoZG83yAsbVzcS7MQoe4CciHE32') return 'natasha';
  if (email === 'foram@humefreight.com.au' || uid === 'gy9cThP0Y3O4lENZjY45fdM2KG32') return 'foram';
  if (email === 'meshwa@humefreight.com.au' || uid === 'mEshWa7yAsbVzcS7MQoe4CciHE32') return 'meshwa';
  if (email === 'operations@humefreight.com.au' || uid === 'i9s07c19SwWmybKsU31kAWMOXkw2') return 'sam';
  if (email === 'bookings@humefreight.com.au' || uid === 'dh9SiuW5kAh1XFrObhMCbxeRkmA3') return 'bookings';

  if (email && TEAM_CONFIG[email]?.name) {
    return TEAM_CONFIG[email].name.toLowerCase().trim();
  }
  if (user.displayName) {
    return user.displayName.toLowerCase().trim().replace(/\s+/g, '-');
  }
  return uid || 'unassigned';
}

/**
 * Returns whether a non-admin user is authorized to view a specific agent's profit profile.
 */
export function isAgentProfileAllowed(requestedAgentId: string, user: UserScopeIdentity | null, isAdmin: boolean): boolean {
  if (isAdmin) return true;
  if (!user || !requestedAgentId) return false;

  const target = requestedAgentId.toLowerCase().trim();
  const myAgentId = getUserAgentId(user).toLowerCase().trim();
  if (target === myAgentId) return true;

  const aliases = getUserAliases(user);
  return aliases.has(target);
}

/**
 * Determines whether a contact is assigned to or owned by the given user.
 */
export function isContactAssignedToUser(contact: any, user: UserScopeIdentity | null): boolean {
  if (!user || !contact) return false;

  const userUid = (user.uid || '').trim().toLowerCase();
  const userEmail = (user.email || '').trim().toLowerCase();
  const aliases = getUserAliases(user);

  const assignedRep = (contact.assignedRep || contact.assignedToName || '').trim().toLowerCase();
  const assignedTo = (contact.assignedTo || '').trim().toLowerCase();
  const assignedToEmail = (contact.assignedToEmail || '').trim().toLowerCase();

  // 1. Direct Email match
  if (userEmail && assignedToEmail && assignedToEmail === userEmail) {
    return true;
  }

  // 2. Direct UID / ID match on assignedTo
  if (assignedTo && assignedTo !== 'unassigned') {
    if (userUid && assignedTo === userUid) return true;
    if (aliases.has(assignedTo)) return true;
  }

  // 3. Name & Alias matching on assignedRep / assignedToName
  if (assignedRep && assignedRep !== 'unassigned') {
    for (const alias of aliases) {
      if (!alias) continue;
      if (assignedRep === alias || (alias.length >= 3 && assignedRep.includes(alias))) {
        return true;
      }
    }
  }

  // If contact is explicitly assigned to someone else, do not fall back to creator userId
  const isExplicitlyAssignedToSomeoneElse = 
    (assignedRep && assignedRep !== 'unassigned') ||
    (assignedTo && assignedTo !== 'unassigned') ||
    (assignedToEmail && assignedToEmail.length > 0);

  if (isExplicitlyAssignedToSomeoneElse) {
    return false;
  }

  // 4. Fallback: unassigned contact created by this user
  if (userUid && contact.userId && String(contact.userId).trim().toLowerCase() === userUid) {
    return true;
  }

  return false;
}
