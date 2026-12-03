const partyFieldLimits = {
  contactName: 120,
  businessName: 150,
  address: 500,
  phone: 50,
  email: 254,
  specialInstructions: 1000,
};

export function normalizeReferenceNumber(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).trim().slice(0, 100);
}

export function normalizeBookingParty(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const party = {};
  for (const [field, limit] of Object.entries(partyFieldLimits)) {
    const raw = value[field];
    party[field] = typeof raw === 'string' ? raw.trim().slice(0, limit) : '';
  }
  if (
    !party.contactName ||
    !party.businessName ||
    !party.address ||
    !party.phone ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(party.email)
  ) return null;
  return party;
}

export function isCustomerBookingStatus(value) {
  return ['pending', 'confirmed', 'rejected', 'completed'].includes(value);
}
