import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildRealBookingPayload } from '../server/integrations/oneWorldRealBooking.js';

const mockDbState = vi.hoisted(() => ({ saved: null as Record<string, unknown> | null }));
const mockDb = vi.hoisted(() => ({
  collection: vi.fn(() => ({
    doc: vi.fn(() => ({ id: 'test-owc-0123456789abcdef' }))
  })),
  runTransaction: vi.fn(async (callback: (transaction: {
    get: () => Promise<{ exists: boolean }>;
    set: (_ref: unknown, value: Record<string, unknown>) => void;
  }) => Promise<unknown>) => callback({
    get: async () => ({ exists: false }),
    set: (_ref, value) => { mockDbState.saved = value; }
  }))
}));

vi.mock('../server/firebaseAdmin.js', () => ({
  admin: { firestore: () => mockDb },
  hasFirestore: true
}));

import oneWorldBookingRouter from '../server/routes/oneWorldBooking.js';

const originalEnv = {
  mode: process.env.ONEWORLD_BOOKING_MODE,
  testMode: process.env.TEST_MODE,
  allowDevAuth: process.env.ALLOW_DEV_AUTH
};

const validDraft = {
  quoteIdentity: 'quote-test',
  customerRef: 'CRM-TEST-01',
  carrierServiceId: '713',
  carrierName: 'One World Courier',
  serviceName: 'Road',
  pickup: {
    company: 'Sender Co',
    firstName: 'Alex',
    lastName: 'Sender',
    address: '1 Pickup Street',
    suburb: 'Melbourne',
    state: 'VIC',
    postcode: '3000',
    country: 'Australia',
    phone: '0400000000',
    email: 'sender@example.com',
    addressType: 'Commercial'
  },
  delivery: {
    company: 'Receiver Co',
    firstName: 'Sam',
    lastName: 'Receiver',
    address: '2 Delivery Street',
    suburb: 'Brisbane',
    state: 'QLD',
    postcode: '4000',
    country: 'Australia',
    phone: '0400000001',
    email: 'receiver@example.com',
    addressType: 'Commercial'
  },
  collectionFromTime: '30/11/2026 09:00',
  collectionTimeWindow: '30/11/2026 17:00',
  description: 'Carton goods',
  dangerousGoods: false,
  warranty: 10.5,
  currency: 'AUD',
  declaredValue: 125,
  items: [{ quantity: 1, type: 'Carton', weight: 10, length: 20, width: 30, height: 40 }]
};

async function postBooking(draft: Record<string, unknown>, path = '/api/v3/booking') {
  const app = express();
  app.use(express.json());
  app.use('/api/v3/booking', oneWorldBookingRouter);
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not start.');

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Test-User-Email': 'owc-test@example.com'
      },
      body: JSON.stringify({
        mode: 'mock-test',
        confirmed: true,
        scenario: 'success',
        documentId: 'test-owc-0123456789abcdef',
        userName: 'OWC Test',
        draft
      })
    });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

beforeEach(() => {
  process.env.ONEWORLD_BOOKING_MODE = 'mock';
  process.env.TEST_MODE = 'true';
  process.env.ALLOW_DEV_AUTH = '1';
  mockDbState.saved = null;
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const [key, value] of Object.entries({
    ONEWORLD_BOOKING_MODE: originalEnv.mode,
    TEST_MODE: originalEnv.testMode,
    ALLOW_DEV_AUTH: originalEnv.allowDevAuth
  })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('One World mock booking HTTP flow', () => {
  it('returns simulated success only after validating the shared builder payload', async () => {
    const response = await postBooking(validDraft);
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      booking: {
        Created: true,
        BookingReference: 'TEST-OWC-001',
        OwcNumber: 'TEST-OWC-OWC-001'
      },
      meta: { simulation: true, bookingStatus: 'simulated' },
      owcRequest: expect.any(Object)
    });
    expect(Object.keys(response.body.booking as Record<string, unknown>)).toEqual([
      'Created',
      'BookingReference',
      'CarrierTrackingNumber',
      'OwcNumber',
      'ValidationErrors',
      'Errors'
    ]);
    expect(response.body.owcRequest).toEqual(buildRealBookingPayload(validDraft));
    expect(mockDbState.saved).toMatchObject({
      status: 'simulated',
      pickupDate: '30/11/2026',
      shipperContact: 'Alex Sender',
      owcRequest: expect.any(Object),
      oneWorldBooking: { meta: { bookingStatus: 'simulated', simulation: true } }
    });
    expect(mockDbState.saved?.owcRequest).toEqual(buildRealBookingPayload(validDraft));
  });

  it('returns every payload validation error and does not save an invalid booking', async () => {
    const response = await postBooking({
      ...validDraft,
      customerRef: '',
      carrierServiceId: '',
      pickup: { ...validDraft.pickup, phone: '' },
      items: [{ ...validDraft.items[0], weight: 0 }]
    });
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      meta: { simulation: true, bookingStatus: 'booking_failed' },
      booking: {
        Created: false,
        ValidationErrors: {
          CustomerRef: expect.any(Array),
          CarrierServiceId: expect.any(Array),
          'FromPerson.PhoneNumber': expect.any(Array),
          'Items[0].Weight': expect.any(Array)
        }
      }
    });
    expect(mockDbState.saved).toBeNull();
  });

  it('does not make any OWC HTTP request in Test Mode', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const response = await postBooking(validDraft);
    expect(response.body).toMatchObject({ meta: { simulation: true } });
    expect(fetchSpy.mock.calls.some(([input]) =>
      String(input).includes('oneworldcourier.com.au')
    )).toBe(false);
  });

  it('previews the exact final payload and makes no carrier request', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const response = await postBooking(validDraft, '/api/v3/booking/preview');
    const payload = response.body.payload as Record<string, unknown>;
    const fromPerson = payload.FromPerson as Record<string, unknown>;
    const toPerson = payload.ToPerson as Record<string, unknown>;
    const items = payload.Items as Array<Record<string, unknown>>;

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ simulation: true });
    expect(payload).toEqual(buildRealBookingPayload(validDraft));
    expect(payload).toMatchObject({
      CarrierServiceId: 713,
      CustomerRef: 'CRM-TEST-01',
      FromCompany: 'Sender Co',
      FromAddress: { AddressLine1: '1 Pickup Street', CountryCode: 'AU' }
    });
    expect(fromPerson).toMatchObject({
      FirstName: 'Alex',
      EmailAddress: 'sender@example.com',
      PhoneNumber: '+61400000000'
    });
    expect(toPerson.PhoneNumber).toBe('+61400000001');
    expect(items[0]).toMatchObject({
      Quantity: 1,
      Weight: 10,
      Length: 20,
      Width: 30,
      Height: 40
    });
    expect(JSON.stringify(payload)).toContain('+61400000000');
    expect(JSON.stringify(payload)).toContain('sender@example.com');
    expect(fetchSpy.mock.calls.some(([input]) =>
      String(input).includes('oneworldcourier.com.au')
    )).toBe(false);
  });

  it('returns a structured failure if the shared builder cannot map a malformed package', async () => {
    const response = await postBooking({
      ...validDraft,
      items: [null]
    } as unknown as Record<string, unknown>);
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      meta: { simulation: true, bookingStatus: 'booking_failed' },
      booking: {
        Created: false,
        ValidationErrors: { Items: expect.any(Array) }
      }
    });
    expect(mockDbState.saved).toBeNull();
  });
});
