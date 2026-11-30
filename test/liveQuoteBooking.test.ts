import { describe, expect, it, vi } from 'vitest';
import {
  buildLiveQuoteBookingRecord,
  DuplicateLiveQuoteBookingError,
  getLiveQuoteBookingDocumentId,
  saveLiveQuoteBooking
} from '../src/services/liveQuoteBooking';

vi.mock('../src/lib/firebase', () => ({ db: { localTestDb: true } }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  runTransaction: vi.fn(),
  serverTimestamp: vi.fn(() => 'server-timestamp')
}));

const shipment = {
  originSuburb: 'MELBOURNE',
  originState: 'VIC',
  originPostcode: '3000',
  originType: 'Commercial',
  originEquipment: 'Forklift',
  destSuburb: 'BRISBANE',
  destState: 'QLD',
  destPostcode: '4000',
  destType: 'Commercial',
  destEquipment: 'Forklift',
  reference: 'CUSTOMER-42'
};
const items = [
  { id: 'item-1', qty: '20', type: 'Carton', weight: '500', length: '100', width: '100', height: '100' }
];

describe('Live Quote booking records', () => {
  it('creates a manual booked job with shipment, carrier reference and tracking details', () => {
    const record = buildLiveQuoteBookingRecord({
      userId: 'user-1',
      userName: 'Local User',
      quoteIdentity: 'quote-1',
      quote: { provider: 'Test Carrier', serviceName: 'Road', priceInc: 1250 },
      shipment,
      items,
      bookingReference: 'BOOK-123',
      trackingNumber: 'TRACK-456',
      trackingLink: 'https://carrier.example/track/TRACK-456'
    }, new Date('2026-11-25T12:00:00.000Z'));

    expect(record.status).toBe('booked');
    expect(record.bookingReference).toBe('BOOK-123');
    expect(record.trackingNumber).toBe('TRACK-456');
    expect(record.trackingLink).toBe('https://carrier.example/track/TRACK-456');
    expect(record.carrier).toBe('Test Carrier');
    expect(record.pickupAddress).toBe('MELBOURNE, VIC, 3000');
    expect(record.deliveryAddress).toBe('BRISBANE, QLD, 4000');
    expect(record.weight).toBe('10000 kg');
    expect(record.shipmentItems).toHaveLength(1);
    expect(record.bookingDetails).toMatchObject({ method: 'manual', apiBooking: false });
  });

  it('uses a stable quote-and-shipment identity to prevent duplicate documents', () => {
    const input = { userId: 'user-1', quoteIdentity: 'quote-1', shipment, items };
    expect(getLiveQuoteBookingDocumentId(input)).toBe(getLiveQuoteBookingDocumentId(input));
    expect(getLiveQuoteBookingDocumentId(input)).not.toBe(
      getLiveQuoteBookingDocumentId({ ...input, quoteIdentity: 'quote-2' })
    );
  });

  it('writes the booked shipment into the freight jobs collection', async () => {
    const firestore = await import('firebase/firestore');
    const jobRef = { id: 'new-job' };
    const transaction = {
      get: async () => ({ exists: () => false }),
      set: vi.fn()
    };
    vi.mocked(firestore.doc).mockReturnValue(jobRef as never);
    vi.mocked(firestore.runTransaction).mockImplementation(async (_db, callback) => {
      return callback(transaction as never);
    });

    const input = {
      userId: 'user-1',
      userName: 'Local User',
      quoteIdentity: 'quote-1',
      quote: { provider: 'Test Carrier', serviceName: 'Road', priceInc: 1250 },
      shipment,
      items,
      bookingReference: 'BOOK-123',
      trackingNumber: 'TRACK-456',
      trackingLink: 'https://carrier.example/track/TRACK-456'
    };
    const record = buildLiveQuoteBookingRecord(input, new Date('2026-11-25T12:00:00.000Z'));

    await saveLiveQuoteBooking('new-job', record);

    expect(firestore.doc).toHaveBeenCalledWith(
      expect.anything(),
      'freight_jobs',
      'new-job'
    );
    expect(transaction.set).toHaveBeenCalledWith(jobRef, expect.objectContaining({
      bookingReference: 'BOOK-123',
      trackingNumber: 'TRACK-456',
      status: 'booked'
    }));
  });

  it('rejects an already-existing freight job instead of saving a duplicate', async () => {
    const firestore = await import('firebase/firestore');
    vi.mocked(firestore.doc).mockReturnValue({ id: 'existing-job' } as never);
    vi.mocked(firestore.runTransaction).mockImplementation(async (_db, callback) => {
      const transaction = {
        get: async () => ({ exists: () => true }),
        set: vi.fn()
      };
      return callback(transaction as never);
    });

    await expect(saveLiveQuoteBooking('existing-job', {} as never))
      .rejects.toBeInstanceOf(DuplicateLiveQuoteBookingError);
  });
});
