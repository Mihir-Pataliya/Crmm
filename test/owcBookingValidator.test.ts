import { describe, expect, it } from 'vitest';
import { buildRealBookingPayload } from '../server/integrations/oneWorldRealBooking.js';
import {
  groupOneWorldValidationErrors,
  validateOneWorldBookingPayload
} from '../server/integrations/owcBookingValidator.js';

const draft = {
  customerRef: 'CRM-OWC-TEST-01',
  carrierServiceId: '713',
  bookingPackageType: 'NonDocuments',
  dangerousGoods: false,
  collectionFromTime: '30/11/2026 09:00',
  collectionTimeWindow: '30/11/2026 17:00',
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
    addressType: 'Commercial',
    tailLift: false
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
    addressType: 'Commercial',
    tailLift: false
  },
  items: [{
    quantity: 1,
    type: 'Carton',
    weight: 10,
    length: 20,
    width: 30,
    height: 40
  }],
  description: 'Carton goods',
  declaredValue: 125,
  currency: 'AUD',
  warranty: 10.5,
  allDuties: false,
  carbonNeutral: false,
  signature: false,
  notifications: false,
  paperless: false,
  stackable: true,
  deliveryDate: ''
};

function payloadFor(overrides: Record<string, unknown> = {}) {
  return buildRealBookingPayload({ ...draft, ...overrides });
}

function errorFor(payload: Record<string, unknown>, field: string) {
  return validateOneWorldBookingPayload(payload).errors.find((error) => error.field === field);
}

describe('OWC final booking payload validator', () => {
  it('accepts a realistic payload produced by the shared real-booking builder', () => {
    const result = validateOneWorldBookingPayload(payloadFor());
    expect(result).toMatchObject({ valid: true, errors: [], warnings: [] });
  });

  it('reports all absent required and nested pickup/delivery fields together', () => {
    const payload = buildRealBookingPayload({
      ...draft,
      customerRef: '',
      carrierServiceId: '',
      description: '',
      pickup: {},
      delivery: {},
      items: []
    });
    const result = validateOneWorldBookingPayload(payload);

    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.field)).toEqual(expect.arrayContaining([
      'CarrierServiceId',
      'CustomerRef',
      'Description',
      'FromCompany',
      'FromAddress',
      'ToAddress',
      'FromPerson',
      'ToPerson',
      'Items'
    ]));
  });

  it.each([
    ['Boolean', true, 'Boolean'],
    ['string', '25.50', 'String'],
    ['null', null, 'Null'],
    ['negative', -1, 'Number']
  ])('rejects Warranty supplied as %s in the final payload', (_label, warranty, received) => {
    const error = errorFor({ ...payloadFor(), Warranty: warranty }, 'Warranty');
    expect(error).toMatchObject({ expected: 'Non-negative Number', received });
  });

  it('accepts zero and decimal Warranty values', () => {
    expect(errorFor({ ...payloadFor(), Warranty: 0 }, 'Warranty')).toBeUndefined();
    expect(errorFor({ ...payloadFor(), Warranty: 250.5 }, 'Warranty')).toBeUndefined();
  });

  it('warns without claiming an undocumented OWC decimal-precision limit', () => {
    const result = validateOneWorldBookingPayload({ ...payloadFor(), Warranty: 10.501 });
    expect(result.valid).toBe(true);
    expect(result.warnings[0]).toMatchObject({ field: 'Warranty' });
    expect(result.warnings[0].reason).toContain('not a confirmed OWC limit');
  });

  it('rejects a missing or structurally invalid carrier service identifier', () => {
    expect(errorFor({ ...payloadFor(), CarrierServiceId: '' }, 'CarrierServiceId')).toBeDefined();
    expect(errorFor({ ...payloadFor(), CarrierServiceId: true }, 'CarrierServiceId')).toBeDefined();
  });

  it('validates pickup and delivery shape, required information, and address enums', () => {
    const payload = payloadFor();
    payload.FromAddress = { ...payload.FromAddress, City: '' };
    payload.ToAddress = { ...payload.ToAddress, AddressLine1: null };
    const fields = validateOneWorldBookingPayload(payload).errors.map((error) => error.field);
    expect(fields).toEqual(expect.arrayContaining([
      'FromAddress.City',
      'ToAddress.AddressLine1'
    ]));
  });

  it('validates shipment item structure and rejects invalid quantities and weights', () => {
    const payload = payloadFor();
    payload.Items = [{ ...payload.Items[0], Quantity: 0, Weight: -1, Unexpected: true }];
    const errors = validateOneWorldBookingPayload(payload).errors;
    expect(errors.map((error) => error.field)).toEqual(expect.arrayContaining([
      'Items[0].Unexpected',
      'Items[0].Quantity',
      'Items[0].Weight'
    ]));
  });

  it('rejects zero dimensions and invalid item array structures', () => {
    const payload = payloadFor();
    payload.Items = [{ ...payload.Items[0], Length: 0, Width: '30', Height: Infinity }];
    expect(validateOneWorldBookingPayload(payload).errors.map((error) => error.field)).toEqual(expect.arrayContaining([
      'Items[0].Length',
      'Items[0].Width',
      'Items[0].Height'
    ]));
    expect(validateOneWorldBookingPayload({ ...payloadFor(), Items: [{}] }).valid).toBe(false);
  });

  it('rejects invalid collection, collection-window, and delivery date formats', () => {
    const payload = {
      ...payloadFor(),
      CollectionFromTime: '2026-11-30T09:00',
      CollectionUntilTime: '31/02/2026 17:00',
      DeliveryDate: '2026-11-30'
    };
    const fields = validateOneWorldBookingPayload(payload).errors.map((error) => error.field);
    expect(fields).toEqual(expect.arrayContaining([
      'CollectionFromTime',
      'CollectionUntilTime',
      'DeliveryDate'
    ]));
  });

  it('requires dangerous goods detail text when the payload flag is enabled', () => {
    const payload = { ...payloadFor(), DangerousGoods: 'DangerousGoods' };
    expect(validateOneWorldBookingPayload(payload).errors.map((error) => error.field))
      .toContain('Items[0].OtherDgContents');
    expect(validateOneWorldBookingPayload({
      ...payload,
      Items: [{ ...payload.Items[0], OtherDgContents: 'UN 1993, Class 3' }]
    }).valid).toBe(true);
  });

  it('reports nested and top-level errors in a field-grouped response shape', () => {
    const result = validateOneWorldBookingPayload({
      ...payloadFor(),
      Warranty: true,
      CarrierServiceId: '',
      ToAddress: { ...payloadFor().ToAddress, Postcode: '' }
    });
    const grouped = groupOneWorldValidationErrors(result.errors);
    expect(grouped.Warranty).toHaveLength(1);
    expect(grouped.CarrierServiceId).toHaveLength(1);
    expect(grouped['ToAddress.Postcode']).toHaveLength(1);
  });

  it('rejects incorrect OWC field names rather than silently accepting them', () => {
    const result = validateOneWorldBookingPayload({ ...payloadFor(), WarrantyAmount: 10 });
    expect(result.errors[0]).toMatchObject({ field: 'WarrantyAmount' });
  });



  it('maps supported values to the supplied field names and omits unavailable optional data', () => {
    const payload = buildRealBookingPayload({
      ...draft,
      bookingForm: {
        lithiumBatteries: 'Yes',
        invoiceItems: ['Widget'],
        commercialInvoiceIncluded: 'Yes',
        reasonForExport: 'Sale',
        importerTaxId: 'TAX-1',
        countryOfOrigin: 'Australia',
        hsTariffCode: '1234',
        deliverySignatureType: 'Signature',
        notificationReceiver: 'notify@example.com',
        removeCommercialInvoice: 'true'
      },
      items: [{
        ...draft.items[0],
        options: ['Fragile'],
        nonStackable: false
      }],
      dangerousGoods: true,
      dangerousGoodsDetails: 'UN 1993, Class 3',
      stackable: true,
      delivery: { ...draft.delivery, country: 'New Zealand' }
    });

    expect(payload).toMatchObject({
      CustomerRef: 'CRM-OWC-TEST-01',
      FromCompany: 'Sender Co',
      FromAddress: {
        CountryCode: 'AU',
        Postcode: '3000',
        City: 'Melbourne',
        Province: 'VIC',
        AddressType: 'Commercial',
        TailLiftRequired: false,
        AddressLine1: '1 Pickup Street'
      },
      FromPerson: {
        FirstName: 'Alex',
        LastName: 'Sender',
        EmailAddress: 'sender@example.com',
        PhoneNumber: '+61400000000'
      },
      Description: 'Carton goods',
      DeclaredCurrency: 'AUD',
      CarrierServiceId: 713,
      Items: [{
        PackageType: 'Carton',
        Quantity: 1,
        Weight: 10,
        Length: 20,
        Width: 30,
        Height: 40,
        BookingItemOptions: ['Fragile'],
        LithiumBatteries: 'Yes',
        OtherDgContents: 'UN 1993, Class 3'
      }],
      CommercialInvoice: {
        ReasonForExport: 'Sale',
        ImporterTaxId: 'TAX-1',
        Items: [{
          Description: 'Widget',
          CountryOfOriginCode: 'AU',
          HsTariffCode: '1234'
        }]
      },
      DeliverySignatureType: 'Signature',
      NotificationReceiver: 'notify@example.com',
      RemoveCommercialInvoice: true
    });
    expect(payload).not.toHaveProperty('GoodsDescription');
    expect(payload).not.toHaveProperty('Currency');
    expect(payload.FromAddress).not.toHaveProperty('Company');
    expect(payload.FromAddress).not.toHaveProperty('StreetAddress');
    expect(payload.Items[0]).not.toHaveProperty('Nonstackable');
    expect(payload.NonstackableItems).toBe(false);
    expect(payload.AllDuties).toBe(false);
    expect(payload.CarbonNeutral).toBe(false);
  });
});
