import { describe, expect, it } from 'vitest';
import {
  customerBookingStatus,
  normalizeCustomerPortalBooking,
  normalizeCustomerPortalProfile,
} from '../src/lib/customerPortal';

describe('customer portal profile response', () => {
  it('accepts a current profile and its saved margins', () => {
    expect(normalizeCustomerPortalProfile({
      customerName: 'Test Customer',
      companyName: 'Test Company',
      email: 'test@example.com',
      carrierMargins: [{
        carrierName: 'Carrier A',
        serviceName: 'Express',
        marginPercentage: 12.5,
      }],
    })).toEqual({
      customerName: 'Test Customer',
      companyName: 'Test Company',
      email: 'test@example.com',
      carrierMargins: [{
        carrierName: 'Carrier A',
        serviceName: 'Express',
        marginPercentage: 12.5,
      }],
    });
  });

  it('does not mistake an older API profile without margins for an empty margin list', () => {
    expect(normalizeCustomerPortalProfile({
      customerName: 'Test Customer',
    }).carrierMargins).toBeNull();
  });

  it('marks malformed margin data unavailable instead of treating it as an empty list', () => {
    expect(normalizeCustomerPortalProfile({
      customerName: 'Test Customer',
      carrierMargins: [
        { carrierName: 'Carrier A', serviceName: 'Express', marginPercentage: 12.5 },
        { carrierName: 'Carrier B', serviceName: 'Standard', marginPercentage: '10' },
      ],
    }).carrierMargins).toBeNull();
  });

  it('normalizes booking records and exposes Admin status changes to customers', () => {
    const booking = normalizeCustomerPortalBooking('booking-1', {
      customerName: 'Test Customer',
      referenceNumber: 'PO-123',
      sender: { contactName: 'Sender' },
      receiver: { contactName: 'Receiver' },
      selectedQuote: { carrier: 'Carrier A', service: 'Express', priceEx: 100, priceInc: 110 },
      status: 'confirmed',
    });

    expect(booking).toMatchObject({
      id: 'booking-1',
      referenceNumber: 'PO-123',
      sender: { contactName: 'Sender' },
      receiver: { contactName: 'Receiver' },
      selectedQuote: { carrier: 'Carrier A', service: 'Express', priceEx: 100, priceInc: 110 },
      status: 'confirmed',
    });
    expect(customerBookingStatus('completed')).toBe('completed');
    expect(customerBookingStatus('reviewing')).toBe('pending');
  });

  it('keeps saved quotes distinct from submitted booking requests', () => {
    const savedQuote = normalizeCustomerPortalBooking('quote-1', {
      userId: 'customer-1',
      referenceNumber: 'PO-456',
      quoteToken: 'quote-token',
      selectedQuote: {
        carrier: 'Carrier B',
        service: 'Priority',
        priceEx: 125,
        priceInc: 137.5,
        transit: 'Next day',
      },
      status: 'saved',
    });

    expect(savedQuote).toMatchObject({
      id: 'quote-1',
      quoteToken: 'quote-token',
      referenceNumber: 'PO-456',
      selectedQuote: { carrier: 'Carrier B', service: 'Priority', transit: 'Next day' },
      status: 'saved',
    });
    expect(customerBookingStatus('saved')).toBe('saved');
  });
});
