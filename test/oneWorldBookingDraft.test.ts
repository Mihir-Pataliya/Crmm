import { describe, expect, it, vi } from 'vitest';
import {
  buildOneWorldBookingTestDraft,
  getOneWorldMockDocuments,
  getOneWorldTestBookingDocumentId,
  getOneWorldResponseError,
  postOneWorldMockBooking,
  validateOneWorldBookingTestDraft
} from '../src/services/oneWorldBookingDraft';
import {
  buildOwcBooking,
  buildRealBookingPayload
} from '../server/integrations/oneWorldRealBooking.js';

const shipment = {
  reference: 'LOCAL-OWC-TEST',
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
  dangerousGoods: 'No',
  stackable: 'Yes'
};
const items = [
  { id: 'item-1', qty: 20, type: 'Carton', weight: 500, length: 100, width: 100, height: 100 }
];

describe('One World local booking draft', () => {
  it('maps existing quote and shipment data without changing quote prices', () => {
    const quote = {
      provider: 'One World Courier',
      serviceName: 'Road',
      CarrierServiceId: 'service-from-quote',
      priceInc: 1250,
      currencyCode: 'NZD'
    };
    const draft = buildOneWorldBookingTestDraft(
      quote,
      shipment,
      items,
      'quote-identity',
      new Date('2026-11-25T23:10:00.000Z')
    );

    expect(draft).toMatchObject({
      customerRef: 'LOCAL-OWC-TEST',
      carrierServiceId: 'service-from-quote',
      pickup: { suburb: 'MELBOURNE', state: 'VIC', postcode: '3000' },
      delivery: { suburb: 'BRISBANE', state: 'QLD', postcode: '4000' },
      collectionFromTime: '27/11/2026 09:00',
      dangerousGoods: false,
      stackable: true,
      declaredQuoteAmount: 1250,
      quotedPriceCurrency: 'NZD'
    });
    expect(draft.items).toEqual([
      { quantity: 20, type: 'Carton', weight: 500, length: 100, width: 100, height: 100 }
    ]);
    expect(draft).not.toHaveProperty('unmappedSourceFields');
    expect(validateOneWorldBookingTestDraft(draft)).toEqual([]);
    expect(quote.priceInc).toBe(1250);
  });

  it('maps the One World service ID from quote evidence into the real booking payload', () => {
    const quote = {
      provider: 'One World Courier',
      serviceName: 'Road',
      evidence: JSON.stringify({
        quoteId: 'quote-selected',
        carrierService: {
          CarrierServiceId: 713,
          CarrierName: 'One World Courier',
          CarrierServiceName: 'Road'
        }
      })
    };
    const draft = buildOneWorldBookingTestDraft(quote, shipment, items, 'quote-selected');

    expect(draft.carrierServiceId).toBe('713');
    expect(buildRealBookingPayload(draft).CarrierServiceId).toBe(713);
  });

  it('builds one OWC request with numeric service ID, local date formats, and inverted stackability', () => {
    const draft = {
      customerRef: 'CRM-OWC-315',
      carrierServiceId: '315',
      collectionFromTime: '04/12/2026 09:00',
      collectionTimeWindow: '04/12/2026 17:00',
      deliveryDate: '2026-12-04',
      description: 'Pallet freight',
      dangerousGoods: false,
      warranty: 0,
      currency: 'AUD',
      declaredValue: 125,
      allDuties: false,
      stackable: false,
      signature: false,
      notifications: false,
      carbonNeutral: false,
      paperless: false,
      pickup: {
        company: 'Sender Co',
        firstName: 'Alex',
        lastName: 'Sender',
        email: 'sender@example.com',
        phone: '0412345678',
        address: '1 Pickup Street',
        suburb: 'Melbourne',
        state: 'VIC',
        postcode: '3000',
        country: 'Australia',
        addressType: 'Commercial',
        tailLift: false
      },
      delivery: {
        company: 'Receiver Co',
        firstName: 'Sam',
        lastName: 'Receiver',
        email: 'receiver@example.com',
        phone: '03 9123 4567',
        address: '2 Delivery Street',
        suburb: 'Brisbane',
        state: 'QLD',
        postcode: '4000',
        country: 'Australia',
        addressType: 'Commercial',
        tailLift: false
      },
      items: [{
        quantity: 20,
        type: 'Pallet',
        weight: 500,
        length: 120,
        width: 120,
        height: 120,
        options: ['Fragile']
      }]
    };

    const built = buildOwcBooking(draft);
    expect(built.payload).toMatchObject({
      CustomerRef: 'CRM-OWC-315',
      CarrierServiceId: 315,
      CollectionUntilTime: '04/12/2026 17:00',
      DeliveryDate: '04/12/2026',
      DangerousGoods: 'None',
      Warranty: 0,
      DeclaredCurrency: 'AUD',
      DeclaredValue: 125,
      NonstackableItems: true,
      MeasurementUnitsSet: 'KgCm',
      FromAddress: { CountryCode: 'AU', TailLiftRequired: false },
      ToAddress: { CountryCode: 'AU' },
      FromPerson: { PhoneNumber: '+61412345678' },
      ToPerson: { PhoneNumber: '+61391234567' },
      DeliverySignatureType: 'NotRequired',
      NotificationReceiver: 'None',
      Items: [{
        PackageType: 'Pallet',
        Quantity: 20,
        Weight: 500,
        Length: 120,
        Width: 120,
        Height: 120,
        BookingItemOptions: ['Fragile']
      }]
    });
    expect(buildRealBookingPayload(draft)).toEqual(built.payload);
    expect(JSON.stringify(built.payload)).not.toMatch(/"":|null|\[\]/);
    expect(built.unmappedSourceFields).toEqual([]);
  });

  it('keeps non-Australian and invalid Australian phone values unchanged and warns', () => {
    const draft = {
      pickup: { country: 'India', phone: '+91 98765 43210' },
      delivery: { country: 'Australia', phone: '04123' },
      items: []
    };
    const built = buildOwcBooking(draft);
    expect(built.payload.FromPerson.PhoneNumber).toBe('+91 98765 43210');
    expect(built.payload.ToPerson.PhoneNumber).toBe('04123');
    expect(built.warnings).toEqual([
      expect.objectContaining({ field: 'FromPerson.PhoneNumber' }),
      expect.objectContaining({ field: 'ToPerson.PhoneNumber' })
    ]);
  });

  it('omits international-only booking fields for an Australia-to-Australia shipment', () => {
    const built = buildOwcBooking({
      pickup: { country: 'Australia', depot: 'Pickup depot' },
      delivery: { country: 'Australia', depot: 'Delivery depot' },
      receiverEori: 'EORI-123',
      incoterms: 'DDP',
      bookingForm: {
        commercialInvoiceIncluded: 'Yes',
        reasonForExport: 'Sale',
        invoiceItems: ['Widget'],
        airSeaDepot: 'Air depot'
      },
      items
    });

    expect(built.payload).not.toHaveProperty('CommercialInvoice');
    expect(built.payload).not.toHaveProperty('Incoterms');
    expect(built.payload).not.toHaveProperty('FromAirSeaDepotDetails');
    expect(built.payload).not.toHaveProperty('ToAirSeaDepotDetails');
    expect(built.payload).not.toHaveProperty('ReceiverEori');
  });

  it('maps warranty coverage as a numeric amount for the OWC booking payload', () => {
    const draft = buildOneWorldBookingTestDraft(
      { provider: 'One World Courier' },
      { ...shipment, warranty: '250.50' },
      items,
      'quote-warranty'
    );

    expect(draft.warranty).toBe(250.5);
    expect(buildRealBookingPayload(draft).Warranty).toBe(250.5);
    expect(typeof buildRealBookingPayload(draft).Warranty).toBe('number');

    const legacyBooleanDraft = buildOneWorldBookingTestDraft(
      { provider: 'One World Courier' },
      { ...shipment, warranty: true },
      items,
      'quote-legacy-warranty'
    );
    expect(legacyBooleanDraft.warranty).toBeNull();
    expect(buildRealBookingPayload(legacyBooleanDraft)).not.toHaveProperty('Warranty');
  });

  it('reports invalid package data before the mock request is made', () => {
    const draft = buildOneWorldBookingTestDraft(
      { provider: 'One World Courier' },
      { originState: 'VIC', originPostcode: '3000', destState: 'QLD', destPostcode: '4000' },
      [{ qty: 1, weight: 0, length: 1, width: 1, height: 1 }],
      'invalid-quote',
      new Date('2026-11-25T23:10:00.000Z')
    );

    expect(validateOneWorldBookingTestDraft(draft)).toContain('Package 1 weight must be greater than zero.');
  });

  it('uses deterministic test-only document IDs', () => {
    const draft = buildOneWorldBookingTestDraft(
      { provider: 'One World Courier' },
      shipment,
      items,
      'quote-identity',
      new Date('2026-11-25T23:10:00.000Z')
    );

    expect(getOneWorldTestBookingDocumentId('user-1', draft))
      .toBe(getOneWorldTestBookingDocumentId('user-1', draft));
    expect(getOneWorldTestBookingDocumentId('user-1', draft)).toMatch(/^test-owc-[a-f0-9]{16}$/);
  });

  it('calls only the local mock booking and document routes with the OWC number', async () => {
    const draft = buildOneWorldBookingTestDraft(
      { provider: 'One World Courier' },
      shipment,
      items,
      'quote-identity',
      new Date('2026-11-25T23:10:00.000Z')
    );
    const request = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        meta: { simulation: true, bookingStatus: 'simulated' },
        booking: { Created: true, BookingReference: 'TEST-OWC-001' },
        owcRequest: { CustomerRef: 'LOCAL-OWC-TEST' },
        job: { jobRef: 'TEST-LQ-001' }
      }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        simulation: true,
        OwcNumber: 'TEST-OWC-OWC-001',
        documents: []
      }), { status: 200 }));

    await postOneWorldMockBooking(request, {
      confirmed: true,
      scenario: 'success',
      documentId: getOneWorldTestBookingDocumentId('user-1', draft),
      userName: 'Test User',
      draft
    });
    await getOneWorldMockDocuments(request, 'TEST-OWC-OWC-001');

    expect(request.mock.calls[0][0]).toBe('/api/v3/booking');
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({
      mode: 'mock-test',
      scenario: 'success',
      confirmed: true
    });
    expect(request.mock.calls[1][0]).toBe(
      '/api/v3/booking/AllDocuments?OwcNumber=TEST-OWC-OWC-001'
    );
    expect(request.mock.calls[0][0]).not.toMatch(/^https?:\/\//);
  });

  it('displays grouped validation and backend HTTP errors instead of treating them as success', async () => {
    const message = getOneWorldResponseError({
      Created: false,
      ValidationErrors: {
        Warranty: ['Warranty must be numeric.'],
        CarrierServiceId: ['CarrierServiceId is required.']
      },
      Errors: ['Backend rejected the simulated booking.']
    });
    expect(message).toContain('Warranty: Warranty must be numeric.');
    expect(message).toContain('CarrierServiceId: CarrierServiceId is required.');
    expect(message).toContain('Backend rejected the simulated booking.');

    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      Created: false,
      ValidationErrors: { Warranty: ['Warranty must be numeric.'] },
      Errors: []
    }), { status: 422 }));
    const draft = buildOneWorldBookingTestDraft(
      { provider: 'One World Courier' },
      shipment,
      items,
      'quote-identity'
    );

    await expect(postOneWorldMockBooking(request, {
      confirmed: true,
      scenario: 'success',
      documentId: getOneWorldTestBookingDocumentId('user-1', draft),
      userName: 'Test User',
      draft
    })).rejects.toThrow('Warranty: Warranty must be numeric. (HTTP 422).');

    const successStatusFailureBody = {
      meta: { simulation: true, bookingStatus: 'booking_failed' },
      booking: { Created: false, ValidationErrors: { Warranty: ['Warranty is invalid.'] }, Errors: [] },
      job: {}
    };
    await expect(postOneWorldMockBooking(
      vi.fn().mockResolvedValue(new Response(JSON.stringify(successStatusFailureBody), { status: 200 })),
      {
        confirmed: true,
        scenario: 'success',
        documentId: getOneWorldTestBookingDocumentId('user-1', draft),
        userName: 'Test User',
        draft
      }
    )).rejects.toThrow('Warranty: Warranty is invalid.');
  });
});
