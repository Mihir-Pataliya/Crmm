import { describe, expect, it } from 'vitest';
import {
  isCustomerBookingStatus,
  normalizeBookingParty,
  normalizeReferenceNumber,
} from '../server/customerBooking.js';

const validParty = {
  contactName: 'Alex Customer',
  businessName: 'Example Business',
  address: '1 Example Street, Sydney NSW 2000',
  phone: '0400 000 000',
  email: 'alex@example.com',
  specialInstructions: 'Call on arrival',
};

describe('customer booking request validation', () => {
  it('requires and bounds a shipment reference number', () => {
    expect(normalizeReferenceNumber('  PO-123  ')).toBe('PO-123');
    expect(normalizeReferenceNumber('x'.repeat(120))).toHaveLength(100);
    expect(normalizeReferenceNumber('  ')).toBe('');
    expect(normalizeReferenceNumber(null)).toBe('');
  });

  it('accepts and trims complete sender and receiver contact details', () => {
    expect(normalizeBookingParty({
      ...validParty,
      contactName: ' Alex Customer ',
      specialInstructions: ' Call on arrival ',
    })).toEqual({
      ...validParty,
      contactName: 'Alex Customer',
      specialInstructions: 'Call on arrival',
    });
  });

  it('rejects incomplete or invalid contact details', () => {
    expect(normalizeBookingParty({ ...validParty, address: '' })).toBeNull();
    expect(normalizeBookingParty({ ...validParty, email: 'not-an-email' })).toBeNull();
    expect(normalizeBookingParty(null)).toBeNull();
  });

  it('limits user-provided field lengths and recognizes the booking statuses', () => {
    expect(normalizeBookingParty({
      ...validParty,
      specialInstructions: 'x'.repeat(1200),
    })?.specialInstructions).toHaveLength(1000);
    expect(['pending', 'confirmed', 'rejected', 'completed'].every(isCustomerBookingStatus)).toBe(true);
    expect(isCustomerBookingStatus('reviewing')).toBe(false);
  });
});
