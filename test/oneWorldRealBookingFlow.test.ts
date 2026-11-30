import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildRealBookingPayload,
  buildRealBookingFirestoreRecord,
  callOneWorldBookingApi,
  callOneWorldDocumentsApi,
  getOneWorldApiConfig
} from '../server/integrations/oneWorldRealBooking.js';
import { getOneWorldRealDocuments } from '../src/services/oneWorldBookingDraft';

const draft = {
  quoteIdentity: 'quote-real-test',
  customerRef: 'CRM-REF-01',
  carrierServiceId: '713',
  carrierName: 'One World Courier',
  serviceName: 'Road',
  pickup: {
    company: 'Sender Co',
    contact: 'Sender Contact',
    address: '1 Pickup St',
    suburb: 'Melbourne',
    state: 'VIC',
    postcode: '3000'
  },
  delivery: {
    company: 'Receiver Co',
    contact: 'Receiver Contact',
    address: '2 Delivery St',
    suburb: 'Brisbane',
    state: 'QLD',
    postcode: '4000'
  },
  collectionFromTime: '30/11/2026 09:00',
  collectionTimeWindow: '30/11/2026 17:00',
  deliveryDate: '',
  description: 'Carton goods',
  declaredQuoteAmount: 125,
  currency: 'AUD',
  items: [{ quantity: 1, type: 'Carton', weight: 10, length: 20, width: 30, height: 40 }]
};

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalBookingMode === undefined) delete process.env.ONEWORLD_BOOKING_MODE;
  else process.env.ONEWORLD_BOOKING_MODE = originalBookingMode;
});

const originalBookingMode = process.env.ONEWORLD_BOOKING_MODE;

beforeEach(() => {
  process.env.ONEWORLD_BOOKING_MODE = 'real';
});

describe('One World real booking success data', () => {
  it('blocks booking and document API requests in mock mode before fetch', async () => {
    process.env.ONEWORLD_BOOKING_MODE = 'mock';
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const config = {
      bookingUrl: 'https://api.oneworldcourier.com.au/api/v2.2/booking',
      documentsUrl: 'https://api.oneworldcourier.com.au/api/v2.2/booking/AllDocuments',
      apiKey: 'mock-backend-key'
    };

    expect(() => getOneWorldApiConfig()).toThrow(
      'One World carrier API requests are disabled while ONEWORLD_BOOKING_MODE=mock.'
    );
    await expect(callOneWorldBookingApi({}, config)).rejects.toMatchObject({
      code: 'ONEWORLD_API_DISABLED_IN_MOCK_MODE'
    });
    await expect(callOneWorldDocumentsApi('OWC-TEST', config)).rejects.toMatchObject({
      code: 'ONEWORLD_API_DISABLED_IN_MOCK_MODE'
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses the mocked carrier response and backend API key without making a live request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      Created: true,
      BookingReference: 'OWC-BOOK-123',
      OwcNumber: 'OWC-NUM-456',
      Errors: [],
      ValidationErrors: []
    }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const config = {
      bookingUrl: 'https://carrier.example/api/v2.2/booking',
      apiKey: 'mock-backend-key'
    };
    const warrantyLog = vi.spyOn(console, 'info').mockImplementation(() => {});

    try {
      const result = await callOneWorldBookingApi(
        buildRealBookingPayload({ ...draft, warranty: 10.5 }),
        config
      );
      const outboundBody = JSON.parse(fetchMock.mock.calls[0][1].body);

      expect(fetchMock).toHaveBeenCalledOnce();
      expect(fetchMock.mock.calls[0][0]).toBe(config.bookingUrl);
      expect(fetchMock.mock.calls[0][1].headers.ApiKey).toBe('mock-backend-key');
      expect(outboundBody.Warranty).toBe(10.5);
      expect(typeof outboundBody.Warranty).toBe('number');
      expect(warrantyLog).toHaveBeenCalledWith(
        '[OneWorld Real Booking] Outbound Warranty field:',
        { value: 10.5, type: 'number' }
      );
      expect(JSON.stringify(warrantyLog.mock.calls)).not.toContain('mock-backend-key');
      expect(result.data.BookingReference).toBe('OWC-BOOK-123');
    } finally {
      warrantyLog.mockRestore();
    }
  });

  it('stores the actual booking response and document references without document payloads', () => {
    const response = {
      Created: true,
      BookingReference: 'OWC-BOOK-123',
      OwcNumber: 'OWC-NUM-456',
      CarrierTrackingNumber: 'TRACK-789',
      Errors: [],
      ValidationErrors: []
    };
    const documents = [{
      fileName: 'Shipping Label.pdf',
      ContentType: 'application/pdf',
      Base64: 'actual-document-content'
    }];

    const record = buildRealBookingFirestoreRecord({
      documentId: 'owc-real-0123456789abcdef',
      userId: 'employee-1',
      userName: 'Test Employee',
      draft,
      response,
      documents,
      now: new Date('2026-11-29T10:00:00.000Z')
    });

    expect(record).toMatchObject({
      crmBookingId: 'owc-real-0123456789abcdef',
      assignedToId: 'employee-1',
      assignedTo: 'Test Employee',
      customerPrice: 125,
      carrierCost: 125,
      status: 'booked',
      pickupDate: '30/11/2026',
      bookedDate: '2026-11-29T10:00:00.000Z',
      bookingReference: 'OWC-BOOK-123',
      owcNumber: 'OWC-NUM-456',
      trackingNumber: 'TRACK-789',
      bookingDetails: { carrierServiceId: '713', serviceName: 'Road' },
      oneWorldBooking: {
        bookingStatus: 'confirmed',
        responseDetails: response,
        documentReferences: [{ fileName: 'Shipping Label.pdf', contentType: 'application/pdf' }]
      }
    });
    expect(record.documentReferences).toEqual([
      { fileName: 'Shipping Label.pdf', contentType: 'application/pdf' }
    ]);
    expect(JSON.stringify(record)).not.toContain('actual-document-content');
  });

  it('rejects a response without the required carrier BookingReference', () => {
    expect(() => buildRealBookingFirestoreRecord({
      documentId: 'owc-real-0123456789abcdef',
      userId: 'employee-1',
      draft: { ...draft, declaredQuoteAmount: null },
      response: { Created: true, Errors: [], ValidationErrors: [] },
      now: new Date('2026-11-29T10:00:00.000Z')
    })).toThrow('One World did not return a BookingReference.');
  });

  it('parses only carrier-returned document data and HTTPS URLs', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      Documents: [
        { FileName: 'Consignment Note.pdf', ContentType: 'application/pdf', Base64: 'pdf-data' },
        { FileName: 'Other document', URL: 'https://carrier.example/documents/actual-id' },
        { FileName: 'Unsafe', URL: 'http://carrier.example/document' }
      ]
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await callOneWorldDocumentsApi('OWC-NUM-456', {
      documentsUrl: 'https://api.example/api/v2.2/booking/AllDocuments',
      apiKey: 'test-key'
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://api.example/api/v2.2/booking/AllDocuments?OwcNumber=OWC-NUM-456'
    );
    expect(result.documents).toEqual([
      { fileName: 'Consignment Note.pdf', ContentType: 'application/pdf', Base64: 'pdf-data', url: '' },
      { fileName: 'Other document', ContentType: 'application/pdf', Base64: '', url: 'https://carrier.example/documents/actual-id' }
    ]);
  });

  it('refreshes documents through the authenticated CRM endpoint using the real booking ID', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      simulation: false,
      OwcNumber: 'OWC-NUM-456',
      documents: []
    }), { status: 200 }));

    await getOneWorldRealDocuments(request, 'OWC-NUM-456', 'owc-real-0123456789abcdef');

    expect(request).toHaveBeenCalledWith('/api/v3/booking/real/documents', {
      method: 'POST',
      body: JSON.stringify({
        OwcNumber: 'OWC-NUM-456',
        documentId: 'owc-real-0123456789abcdef'
      })
    });
  });
});
