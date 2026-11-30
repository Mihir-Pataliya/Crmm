// Shared client-side phone normalization (Phase B).
// Mirrors server/twilio/normalizePhone.js so the CRM client and server agree on
// E.164 formatting. Always normalize myAssignedNumber through formatToE164
// before storing it in state or comparing it against doc assignedNumber.
export function formatToE164(phone: string | null | undefined): string {
  if (!phone) return '';
  let cleaned = String(phone).replace(/[^\d+]/g, '');

  // Remove duplicated pluses
  cleaned = cleaned.replace(/\+(?=\+)/g, '');

  // Australia normalization (best-effort)
  if (cleaned.startsWith('061') && cleaned.length === 12) {
    return '+' + cleaned.substring(1);
  }
  if (cleaned.startsWith('61') && cleaned.length === 11) {
    return '+' + cleaned;
  }
  if (cleaned.startsWith('04') && cleaned.length === 10) {
    return '+61' + cleaned.substring(1);
  }
  if (cleaned.startsWith('4') && cleaned.length === 9) {
    return '+61' + cleaned;
  }
  if (cleaned.startsWith('0') && cleaned.length === 10) {
    return '+61' + cleaned.substring(1);
  }

  // Generic: if no plus but digits exist, prefix '+'
  if (!cleaned.startsWith('+') && cleaned.length > 0) {
    return '+' + cleaned;
  }

  return cleaned;
}

export function phoneDigits(phone: string | null | undefined): string {
  return String(phone || '').replace(/[^\d]/g, '');
}

// Last-9-digit fuzzy key — matches the server attribution width (Phase B5).
export function normalizedPhoneForLookup(phone: string | null | undefined): string {
  const e164 = formatToE164(phone);
  if (!e164) return '';
  const digits = phoneDigits(e164);
  if (digits.length >= 9) return digits.slice(-9);
  return digits;
}
