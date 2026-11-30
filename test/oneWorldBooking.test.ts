import { describe, expect, it, vi } from 'vitest';
import {
  buildMockQuoteBookingRecord,
  createMockOneWorldDocuments,
  createMockQuoteBookingResponse,
  createMockOneWorldBookingResponse,
  getOneWorldMockResponseError,
  interpretOwcResponse,
  isSuccessfulOneWorldBookingResponse,
  OneWorldBookingError,
  saveMockQuoteBooking,
  saveMockOneWorldBooking
} from '../server/integrations/oneWorldBooking.js';
import {
  getOneWorldBookingModeStatus,
  requireOneWorldApiMode
} from '../server/integrations/oneWorldRealBooking.js';
import { getOneWorldMockPrice } from '../server/integrations/oneWorldMockPricing.js';

function createFakeDb(initialJob: Record<string, unknown> | null) {
  let job = initialJob ? { ...initialJob } : null;
  const jobRef = { id: 'job-1' };

  return {
    collection(name: string) {
      expect(name).toBe('freight_jobs');
      return { doc: () => jobRef };
    },
    async runTransaction<T>(callback: (transaction: {
      get: (ref: typeof jobRef) => Promise<{ exists: boolean; data: () => Record<string, unknown> | null }>;
      update: (ref: typeof jobRef, update: Record<string, unknown>) => void;
    }) => Promise<T>) {
      const transaction = {
        get: async () => ({ exists: Boolean(job), data: () => job }),
        update: (_ref: typeof jobRef, update: Record<string, unknown>) => {
          if (job) job = { ...job, ...update };
        },
        set: (_ref: typeof jobRef, value: Record<string, unknown>) => {
          job = { ...value };
        }
      };
      return callback(transaction);
    },
    get job() {
      return job;
    }
  };
}

const testDraft = {
  quoteIdentity: 'quote-owc-test',
  customerRef: 'LOCAL-TEST',
  carrierServiceId: '',
  carrierName: 'One World Courier',
  serviceName: 'Road',
  pickup: { company: '', contact: '', suburb: 'MELBOURNE', state: 'VIC', postcode: '3000' },
  delivery: { company: '', contact: '', suburb: 'BRISBANE', state: 'QLD', postcode: '4000' },
  collectionFromTime: '27/11/2026 09:00',
  collectionTimeWindow: '',
  description: '20 x Carton',
  commercialInvoice: '',
  bookingPackageType: '',
  dangerousGoods: false,
  dangerousGoodsDetails: '',
  warranty: null,
  currency: '',
  declaredValue: null,
  allDuties: null,
  items: [{ quantity: 20, weight: 500, length: 100, width: 100, height: 100, type: 'Carton' }],
  packageOptions: null,
  stackable: true,
  accessorials: [],
  carbonNeutral: null,
  signature: null,
  notifications: null,
  deliveryDate: '',
  incoterms: '',
  paperless: null,
  declaredQuoteAmount: 0,
};

describe('One World mock price estimate', () => {
  const sampleDraft = {
    ...testDraft,
    declaredQuoteAmount: null,
    quotedPriceCurrency: 'AUD',
    items: [{ quantity: 1, weight: 10, length: 20, width: 20, height: 20, type: 'Carton' }]
  };

  it('estimates a stable price using weight, dimensions, route, and service', () => {
    const basePrice = getOneWorldMockPrice(sampleDraft);
    expect(basePrice).toMatchObject({ currency: 'AUD', source: 'mock-estimate' });
    expect(basePrice?.amount).toBeGreaterThan(0);
    expect(getOneWorldMockPrice(sampleDraft)).toEqual(basePrice);

    expect(getOneWorldMockPrice({
      ...sampleDraft,
      items: [{ ...sampleDraft.items[0], weight: 20 }]
    })?.amount).toBeGreaterThan(basePrice!.amount);
    expect(getOneWorldMockPrice({
      ...sampleDraft,
      items: [{ ...sampleDraft.items[0], length: 200, width: 100, height: 100 }]
    })?.amount).toBeGreaterThan(basePrice!.amount);
    expect(getOneWorldMockPrice({
      ...sampleDraft,
      pickup: { ...sampleDraft.pickup, state: 'WA', postcode: '6000' }
    })?.amount).toBeGreaterThan(basePrice!.amount);
    expect(getOneWorldMockPrice({
      ...sampleDraft,
      serviceName: 'Express'
    })?.amount).toBeGreaterThan(basePrice!.amount);
  });

  it('preserves a supplied quote amount and its currency instead of estimating again', () => {
    expect(getOneWorldMockPrice({
      ...sampleDraft,
      declaredQuoteAmount: 87.65,
      quotedPriceCurrency: 'nzd'
    })).toEqual({
      amount: 87.65,
      currency: 'NZD',
      source: 'existing-quote'
    });
  });
});

describe('One World booking simulation', () => {
  it('rejects real carrier API routes in mock mode', () => {
    const previousMode = process.env.ONEWORLD_BOOKING_MODE;
    process.env.ONEWORLD_BOOKING_MODE = 'mock';
    const response = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn()
    };
    const next = vi.fn();

    try {
      requireOneWorldApiMode({}, response, next);
      expect(response.status).toHaveBeenCalledWith(503);
      expect(response.json).toHaveBeenCalledWith({
        error: 'One World carrier API requests are disabled while ONEWORLD_BOOKING_MODE=mock.',
        code: 'ONEWORLD_API_DISABLED_IN_MOCK_MODE'
      });
      expect(next).not.toHaveBeenCalled();
    } finally {
      if (previousMode === undefined) delete process.env.ONEWORLD_BOOKING_MODE;
      else process.env.ONEWORLD_BOOKING_MODE = previousMode;
    }
  });

  it('uses the configured booking mode and defaults missing or unknown values to mock', () => {
    const previousMode = process.env.ONEWORLD_BOOKING_MODE;
    try {
      process.env.ONEWORLD_BOOKING_MODE = 'real';
      expect(getOneWorldBookingModeStatus(false).mode).toBe('real');

      process.env.ONEWORLD_BOOKING_MODE = 'mock';
      expect(getOneWorldBookingModeStatus(true).mode).toBe('mock');

      process.env.ONEWORLD_BOOKING_MODE = '';
      expect(getOneWorldBookingModeStatus(false).mode).toBe('mock');

      process.env.ONEWORLD_BOOKING_MODE = 'unexpected';
      expect(getOneWorldBookingModeStatus(false).mode).toBe('mock');
    } finally {
      if (previousMode === undefined) delete process.env.ONEWORLD_BOOKING_MODE;
      else process.env.ONEWORLD_BOOKING_MODE = previousMode;
    }
  });

  it('only treats an explicit Created response without errors as successful', () => {
    expect(isSuccessfulOneWorldBookingResponse({
      Created: true,
      BookingReference: 'OWC-123',
      Errors: [],
      ValidationErrors: []
    })).toBe(true);
    expect(isSuccessfulOneWorldBookingResponse({ Created: false, BookingReference: 'OWC-123' })).toBe(false);
    expect(isSuccessfulOneWorldBookingResponse({
      Created: true,
      BookingReference: 'OWC-123',
      Errors: ['rejected']
    })).toBe(false);
    expect(isSuccessfulOneWorldBookingResponse({
      Created: true,
      BookingReference: 'OWC-123',
      ValidationErrors: [{ field: 'Warranty', message: 'invalid' }]
    })).toBe(false);
  });

  it('interprets success, carrier rejection, field validation errors, and missing references', () => {
    expect(interpretOwcResponse({
      Created: true,
      BookingReference: 'OWC-123',
      Errors: [],
      ValidationErrors: {}
    })).toMatchObject({ ok: true, fieldErrors: [], generalErrors: [] });
    expect(interpretOwcResponse({
      Created: false,
      Errors: ['Carrier rejected the booking.'],
      ValidationErrors: {}
    })).toMatchObject({
      ok: false,
      generalErrors: expect.arrayContaining(['Carrier rejected the booking.'])
    });
    expect(interpretOwcResponse({
      Created: false,
      Errors: [],
      ValidationErrors: { Warranty: ['Warranty is invalid.'] }
    })).toMatchObject({
      ok: false,
      fieldErrors: [{ field: 'Warranty', message: 'Warranty is invalid.' }]
    });
    expect(interpretOwcResponse({
      Created: true,
      Errors: [],
      ValidationErrors: {}
    })).toMatchObject({
      ok: false,
      generalErrors: ['One World did not return a BookingReference.']
    });
  });

  it('marks generated response data as simulated rather than a real booking', () => {
    const response = createMockOneWorldBookingResponse('job-1');
    expect(response.Created).toBe(true);
    expect(response.BookingReference).toBe('SIMULATED-job-1');
    expect(response).not.toHaveProperty('simulation');
  });

  it('creates identifiable mock success and failure responses and surfaces both error collections', () => {
    const success = createMockQuoteBookingResponse('success');
    expect(success).toMatchObject({
      Created: true,
      BookingReference: 'TEST-OWC-001',
      CarrierTrackingNumber: 'TEST-OWC-TRACK-001',
      OwcNumber: 'TEST-OWC-OWC-001'
    });
    expect(Object.keys(success)).toEqual([
      'Created',
      'BookingReference',
      'CarrierTrackingNumber',
      'OwcNumber',
      'ValidationErrors',
      'Errors'
    ]);

    const validationFailure = createMockQuoteBookingResponse('validation-error');
    expect(isSuccessfulOneWorldBookingResponse(validationFailure)).toBe(false);
    expect(getOneWorldMockResponseError(validationFailure)).toContain('validation failure');

    const apiFailure = createMockQuoteBookingResponse('api-error');
    expect(isSuccessfulOneWorldBookingResponse(apiFailure)).toBe(false);
    expect(getOneWorldMockResponseError(apiFailure)).toContain('API error');
    expect(() => createMockQuoteBookingResponse('unknown')).toThrow(OneWorldBookingError);
  });

  it('stores successful quote test bookings as simulated and never as carrier-booked jobs', async () => {
    const db = createFakeDb(null);
    const response = createMockQuoteBookingResponse('success');
    const record = await saveMockQuoteBooking(db, {
      documentId: 'test-owc-0123456789abcdef',
      userId: 'test-user',
      userName: 'Local Test User',
      draft: testDraft,
      owcRequest: { CustomerRef: 'LOCAL-TEST' }
    }, response);

    expect(record).toMatchObject({
      status: 'simulated',
      bookedDate: expect.any(String),
      pickupDate: '27/11/2026',
      weight: '10000 kg',
      shipperContact: '',
      owcRequest: expect.any(Object),
      customerPrice: 0,
      carrierCost: 0,
      bookingReference: 'TEST-OWC-001',
      trackingNumber: 'TEST-OWC-TRACK-001',
      owcNumber: 'TEST-OWC-OWC-001',
      oneWorldBooking: { meta: { bookingStatus: 'simulated', simulation: true } }
    });
    expect(db.job).toEqual(record);
  });

  it('stores the generated mock price consistently in the local booking record', () => {
    const draft = {
      ...testDraft,
      declaredQuoteAmount: null,
      quotedPriceCurrency: 'AUD',
      items: [{ quantity: 1, weight: 10, length: 20, width: 20, height: 20, type: 'Carton' }]
    };
    const record = buildMockQuoteBookingRecord({
      documentId: 'test-owc-0123456789abcdef',
      userId: 'test-user',
      userName: 'Local Test User',
      draft,
      response: createMockQuoteBookingResponse('success'),
      owcRequest: { CustomerRef: 'LOCAL-TEST' }
    });

    expect(record.customerPrice).toBeGreaterThan(0);
    expect(record.carrierCost).toBe(record.customerPrice);
    expect(record.priceCurrency).toBe('AUD');
    expect(record.oneWorldBooking).toMatchObject({
      meta: {
        QuotedPrice: record.customerPrice,
        Currency: 'AUD',
        PriceLabel: 'Mock Price – Not a Real Carrier Quote'
      }
    });
    expect(record.owcRequest).toEqual({ CustomerRef: 'LOCAL-TEST' });
    expect(record.bookingDraft.declaredQuoteAmount).toBe(record.customerPrice);
  });

  it('does not save failed mock responses or accept non-test document IDs', async () => {
    const db = createFakeDb(null);
    await expect(saveMockQuoteBooking(db, {
      documentId: 'test-owc-0123456789abcdef',
      userId: 'test-user',
      draft: testDraft
    }, createMockQuoteBookingResponse('validation-error'))).rejects.toMatchObject({
      code: 'MOCK_BOOKING_REJECTED'
    });
    expect(db.job).toBeNull();

    await expect(saveMockQuoteBooking(db, {
      documentId: 'live-booking-id',
      userId: 'test-user',
      draft: testDraft
    }, createMockQuoteBookingResponse('success'))).rejects.toMatchObject({
      code: 'INVALID_TEST_BOOKING_ID'
    });
  });

  it('returns only local test documents for the TEST OWC number', () => {
    const result = createMockOneWorldDocuments('TEST-OWC-OWC-001');
    expect(result.simulation).toBe(true);
    expect(result.documents[0].ContentType).toBe('text/plain');
    expect(Buffer.from(result.documents[0].Base64, 'base64').toString('utf8')).toContain('TEST ONLY');
    expect(() => createMockOneWorldDocuments('REAL-OWC-123')).toThrow(OneWorldBookingError);
  });

  it('saves one emulator-testable mock booking and rejects duplicates', async () => {
    const db = createFakeDb({ jobRef: 'quote-1', carrier: 'One World Courier' });

    const booking = await saveMockOneWorldBooking(db, 'job-1');
    expect(booking.meta).toMatchObject({ bookingStatus: 'simulated', simulation: true });
    expect(booking.quoteReference).toBeNull();
    expect(booking.freightJobReference).toBe('quote-1');
    expect(db.job?.oneWorldBooking).toEqual(booking);

    await expect(saveMockOneWorldBooking(db, 'job-1')).rejects.toMatchObject({
      statusCode: 409,
      code: 'DUPLICATE_BOOKING'
    });
  });

  it('rejects missing jobs and jobs not explicitly labelled One World', async () => {
    await expect(saveMockOneWorldBooking(createFakeDb(null), 'job-1')).rejects.toBeInstanceOf(OneWorldBookingError);
    await expect(
      saveMockOneWorldBooking(createFakeDb({ carrier: 'Northline' }), 'job-1')
    ).rejects.toMatchObject({ statusCode: 400, code: 'NOT_ONEWORLD_JOB' });
  });
});
