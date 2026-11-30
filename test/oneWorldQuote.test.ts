import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { 
  buildOneWorldPayload, 
  mapPackageType, 
  quoteOneWorldDirect 
} from '../server/integrations/oneWorldQuote.js';
import { installOneWorldFetchGuard } from '../server/integrations/oneWorldRealBooking.js';
import { getNextOneWorldCollectionTime } from '../server/integrations/oneWorldCollectionTime.js';

describe('getNextOneWorldCollectionTime', () => {
  it('moves weekend pickups to the next weekday in the pickup timezone', () => {
    expect(getNextOneWorldCollectionTime(
      { state: 'VIC', postcode: '3000' },
      new Date('2026-11-27T23:10:00.000Z')
    )).toBe('30/11/2026 09:00');
  });

  it('does not guess a timezone when pickup location details are insufficient', () => {
    expect(() => getNextOneWorldCollectionTime({}, new Date('2026-11-25T23:10:00.000Z')))
      .toThrow('Cannot determine the OWC pickup timezone');
  });
});

describe('OneWorld Courier Integration (OWC)', () => {
  describe('mapPackageType', () => {
    it('maps pallet and skid to Pallet', () => {
      expect(mapPackageType('Pallet')).toBe('Pallet');
      expect(mapPackageType('pallet')).toBe('Pallet');
      expect(mapPackageType('Skid')).toBe('Pallet');
      expect(mapPackageType('skid')).toBe('Pallet');
    });

    it('maps crate and drum to Crate', () => {
      expect(mapPackageType('Crate')).toBe('Crate');
      expect(mapPackageType('crate')).toBe('Crate');
      expect(mapPackageType('Drum')).toBe('Crate');
      expect(mapPackageType('drum')).toBe('Crate');
    });

    it('maps roll and tube to Roll (valid OWC .NET enum value, avoiding 400 Bad Request)', () => {
      expect(mapPackageType('Roll')).toBe('Roll');
      expect(mapPackageType('roll')).toBe('Roll');
      expect(mapPackageType('Tube')).toBe('Roll');
      expect(mapPackageType('tube')).toBe('Roll');
    });

    it('maps carton and box to Carton', () => {
      expect(mapPackageType('Carton')).toBe('Carton');
      expect(mapPackageType('carton')).toBe('Carton');
      expect(mapPackageType('Box')).toBe('Carton');
      expect(mapPackageType('box')).toBe('Carton');
    });

    it('maps satchel and bag to Satchel', () => {
      expect(mapPackageType('Satchel')).toBe('Satchel');
      expect(mapPackageType('satchel')).toBe('Satchel');
      expect(mapPackageType('Bag')).toBe('Satchel');
    });

    it('defaults unknown types to Carton', () => {
      expect(mapPackageType('')).toBe('Carton');
      expect(mapPackageType(null)).toBe('Carton');
      expect(mapPackageType('Item')).toBe('Carton');
    });
  });

  it('allows real One World quotes in mock mode while keeping booking and document requests blocked', async () => {
    const previousMode = process.env.ONEWORLD_BOOKING_MODE;
    const previousFetch = global.fetch;
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        Quotes: [{
          CarrierService: {
            CarrierName: 'Test carrier',
            CarrierServiceName: 'Road',
            CarrierServiceId: 713
          },
          PriceExTax: 100,
          PriceTax: 10,
          EstimatedDelivery: '30/11/2026',
          QuoteId: 'owc-mock-mode-quote'
        }]
      })
    });
    process.env.ONEWORLD_BOOKING_MODE = 'mock';
    global.fetch = fetchMock;
    installOneWorldFetchGuard();

    try {
      const result = await quoteOneWorldDirect({
        Pickup_Suburb: 'BRISBANE',
        Pickup_Postcode: '4000',
        Pickup_State: 'QLD',
        Delivery_Suburb: 'PERTH',
        Delivery_Postcode: '6000',
        Delivery_State: 'WA',
        _items: [{ Qty: 1, Type: 'Carton', Weight: 1, Length: 1, Width: 1, Height: 1 }]
      }, {
        credentials: { owc: { api_key: 'test-api-key' } }
      });
      const quoteRequestCount = fetchMock.mock.calls.length;

      expect(result.status).toBe('success');
      expect(result.quotes[0]).toMatchObject({
        carrier: 'Test carrier (Road)',
        price_ex: 100,
        price_inc: 110
      });
      expect(result.quotes[0].evidence).toContain('"CarrierServiceId":713');
      expect(result.quotes[0].evidence).toContain('"CarrierServiceName":"Road"');
      expect(fetchMock).toHaveBeenCalled();
      expect(fetchMock.mock.calls.every(([url]) => String(url) === 'https://api.oneworldcourier.com.au/api/v2.1/Quote')).toBe(true);

      expect(() => global.fetch('https://api.oneworldcourier.com.au/api/v2.2/booking', {
        method: 'POST'
      })).toThrow('One World carrier API requests are disabled');
      expect(() => global.fetch('https://api.oneworldcourier.com.au/api/v2.2/booking/AllDocuments', {
        method: 'GET'
      })).toThrow('One World carrier API requests are disabled');
      expect(fetchMock).toHaveBeenCalledTimes(quoteRequestCount);
    } finally {
      global.fetch = previousFetch;
      if (previousMode === undefined) delete process.env.ONEWORLD_BOOKING_MODE;
      else process.env.ONEWORLD_BOOKING_MODE = previousMode;
    }
  });

  describe('buildOneWorldPayload', () => {
    it('constructs valid OWC payload with per-unit weights and dimensions', () => {
      const row = {
        Pickup_Suburb: 'COOPERS PLAINS',
        Pickup_Postcode: '4108',
        Pickup_State: 'QLD',
        Pickup_Address_Type: 'Commercial',
        Pickup_Loading: 'Forklift',
        Delivery_Suburb: 'TOWNSVILLE',
        Delivery_Postcode: '4810',
        Delivery_State: 'QLD',
        Delivery_Address_Type: 'Commercial',
        Delivery_Unloading: 'Forklift',
        Stackable: 'Yes',
        Dangerous_Goods: 'No',
        _items: [
          { Qty: 2, Type: 'Carton', Weight: 300, Length: 120, Width: 120, Height: 180 }
        ]
      };

      const payload = buildOneWorldPayload(row);
      expect(payload.BookingPackageType).toBe('NonDocuments');
      expect(payload.DangerousGoods).toBe(0);
      expect(payload.MeasurementUnitsSet).toBe('KgCm');
      expect(payload.NonstackableItems).toBe(false);
      expect(payload.FromAddress.City).toBe('COOPERS PLAINS');
      expect(payload.FromAddress.Postcode).toBe('4108');
      expect(payload.FromAddress.Province).toBe('QLD');
      expect(payload.FromAddress.AddressType).toBe('Commercial');
      expect(payload.FromAddress.TailLiftRequired).toBe(false);

      expect(payload.ToAddress.City).toBe('TOWNSVILLE');
      expect(payload.ToAddress.Postcode).toBe('4810');
      expect(payload.ToAddress.Province).toBe('QLD');
      expect(payload.ToAddress.AddressType).toBe('Commercial');
      expect(payload.ToAddress.TailLiftRequired).toBe(false);

      expect(payload.Items).toHaveLength(1);
      expect(payload.Items[0].PackageType).toBe('Carton');
      expect(payload.Items[0].Quantity).toBe(2);
      expect(payload.Items[0].Weight).toBe(300);
      expect(payload.Items[0].Length).toBe(120);
      expect(payload.Items[0].Width).toBe(120);
      expect(payload.Items[0].Height).toBe(180);
    });

  });

  describe('quoteOneWorldDirect (End-to-End multi-category price discovery)', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
      global.fetch = originalFetch;
      vi.restoreAllMocks();
    });

    it('sends a future Melbourne-local weekday pickup time for the requested shipment', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-25T23:10:00.000Z'));

      const row = {
        Pickup_Suburb: 'MELBOURNE',
        Pickup_Postcode: '3000',
        Pickup_State: 'VIC',
        Pickup_Address_Type: 'Commercial',
        Pickup_Loading: 'Forklift',
        Delivery_Suburb: 'BRISBANE',
        Delivery_Postcode: '4000',
        Delivery_State: 'QLD',
        Delivery_Address_Type: 'Commercial',
        Delivery_Unloading: 'Forklift',
        Stackable: 'Yes',
        Dangerous_Goods: 'No',
        _items: [
          { Qty: 20, Type: 'Carton', Weight: 500, Length: 100, Width: 100, Height: 100 }
        ]
      };
      const sentPayloads: any[] = [];

      global.fetch = vi.fn().mockImplementation(async (_url, options) => {
        sentPayloads.push(JSON.parse(options.body));
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            Quotes: [{
              CarrierService: { CarrierName: 'Test carrier', CarrierServiceName: 'Road' },
              PriceExTax: 100,
              PriceTax: 10,
              EstimatedDelivery: '30/11/2026',
              QuoteId: 'owc-time-test'
            }]
          })
        };
      });

      try {
        await quoteOneWorldDirect(row, {
          credentials: { owc: { api_key: 'test-api-key' } }
        });
      } finally {
        vi.useRealTimers();
      }

      expect(sentPayloads.length).toBeGreaterThan(0);
      for (const payload of sentPayloads) {
        expect(payload.CollectionFromTime).toBe('27/11/2026 09:00');
        expect(payload.FromAddress.Province).toBe('VIC');
        expect(payload.ToAddress.Province).toBe('QLD');
        expect(payload.Items).toEqual([
          {
            PackageType: 'Carton',
            Quantity: 20,
            Weight: 500,
            Length: 100,
            Width: 100,
            Height: 100
          }
        ]);
        expect(payload.Items.reduce((total, item) => total + item.Quantity * item.Weight, 0)).toBe(10000);
      }
    });

    it('queries both Carton and Pallet categories in parallel and merges quotes so CRL and TNT are not filtered out when user enters Carton', async () => {
      const row = {
        Pickup_Suburb: 'COOPERS PLAINS',
        Pickup_Postcode: '4108',
        Pickup_State: 'QLD',
        Pickup_Address_Type: 'Commercial',
        Pickup_Loading: 'Forklift',
        Delivery_Suburb: 'TOWNSVILLE',
        Delivery_Postcode: '4810',
        Delivery_State: 'QLD',
        Delivery_Address_Type: 'Commercial',
        Delivery_Unloading: 'Forklift',
        _items: [
          { Qty: 2, Type: 'Carton', Weight: 300, Length: 120, Width: 120, Height: 180 }
        ]
      };

      // Mock fetch: when Items[0].PackageType is Carton, return Northline & Hunter
      // when Items[0].PackageType is Pallet, return CRL, TNT, HiTrans, Followmont, Northline
      global.fetch = vi.fn().mockImplementation(async (url, options) => {
        const body = JSON.parse(options.body);
        const pkgType = body.Items[0].PackageType;

        if (pkgType === 'Carton') {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              Quotes: [
                {
                  CarrierService: { CarrierName: 'Northline Distribution', CarrierServiceName: 'GENERAL' },
                  PriceExTax: 1106.29,
                  PriceTax: 110.63,
                  EstimatedDelivery: '06/11/2026',
                  QuoteId: 'q-carton-northline'
                },
                {
                  CarrierService: { CarrierName: 'Hunter Express', CarrierServiceName: 'Road Express' },
                  PriceExTax: 3685.39,
                  PriceTax: 368.54,
                  EstimatedDelivery: '12/11/2026',
                  QuoteId: 'q-carton-hunter'
                }
              ]
            })
          };
        }

        if (pkgType === 'Pallet') {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              Quotes: [
                {
                  CarrierService: { CarrierName: 'CRL', CarrierServiceName: 'General' },
                  PriceExTax: 855.28,
                  PriceTax: 85.52,
                  EstimatedDelivery: '05/11/2026',
                  QuoteId: 'q-pallet-crl'
                },
                {
                  CarrierService: { CarrierName: 'TNT Domestic', CarrierServiceName: 'Road Express' },
                  PriceExTax: 1451.99,
                  PriceTax: 145.20,
                  EstimatedDelivery: '30/10/2026',
                  QuoteId: 'q-pallet-tnt'
                },
                {
                  CarrierService: { CarrierName: 'HiTrans (Machship)', CarrierServiceName: 'General' },
                  PriceExTax: 954.25,
                  PriceTax: 95.42,
                  EstimatedDelivery: '05/11/2026',
                  QuoteId: 'q-pallet-hitrans'
                },
                {
                  CarrierService: { CarrierName: 'Northline Distribution', CarrierServiceName: 'GENERAL' },
                  PriceExTax: 1054.44, // cheaper on pallet
                  PriceTax: 105.44,
                  EstimatedDelivery: '06/11/2026',
                  QuoteId: 'q-pallet-northline'
                }
              ]
            })
          };
        }

        return {
          ok: false,
          status: 400,
          text: async () => JSON.stringify({ message: 'Bad request' })
        };
      });

      const result = await quoteOneWorldDirect(row, {
        credentials: { owc: { api_key: 'test-api-key' } }
      });

      expect(result.status).toBe('success');
      expect(result.portal).toBe('OWC');
      expect(result.quotes).toBeDefined();

      // CRL Express ($940.80) should be present and be the BEST price (index 0)
      expect(result.carrier).toContain('CRL');
      expect(result.price_inc).toBe(940.80);

      // Verify all carriers returned across both Carton and Pallet queries
      const carrierNames = result.quotes.map((q: any) => q.carrier);
      expect(carrierNames.some((c: string) => c.includes('CRL'))).toBe(true);
      expect(carrierNames.some((c: string) => c.includes('TNT'))).toBe(true);
      expect(carrierNames.some((c: string) => c.includes('HiTrans'))).toBe(true);
      expect(carrierNames.some((c: string) => c.includes('Northline'))).toBe(true);
      expect(carrierNames.some((c: string) => c.includes('Hunter'))).toBe(true);

      // Verify that for Northline, the primary Carton rate ($1216.92) is accurately preserved
      // rather than being overwritten by an artificial packaging rate
      const northlineQuote = result.quotes.find((q: any) => q.carrier.includes('Northline'));
      expect(northlineQuote.price_inc).toBe(1216.92);
    });

    it('preserves official Pallet rates when user requests Pallet and prevents cheaper Carton rates from corrupting the quote', async () => {
      const row = {
        Pickup_Suburb: 'SPRINGVALE',
        Pickup_Postcode: '3171',
        Delivery_Suburb: 'GEEBUNG',
        Delivery_Postcode: '4034',
        _items: [{ Qty: 1, Type: 'Pallet', Weight: 120, Length: 224, Width: 120, Height: 35 }]
      };

      global.fetch = vi.fn().mockImplementation(async (url, options) => {
        const body = JSON.parse(options.body);
        const pkgType = body.Items[0].PackageType;

        if (pkgType === 'Pallet') {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              Quotes: [
                {
                  CarrierService: { CarrierName: 'Tasfreight', CarrierServiceName: 'General' },
                  PriceExTax: 386.34,
                  PriceTax: 38.64,
                  EstimatedDelivery: '06/11/2026',
                  QuoteId: 'q-pallet-tas-gen'
                },
                {
                  CarrierService: { CarrierName: 'Tasfreight', CarrierServiceName: 'Express' },
                  PriceExTax: 473.03,
                  PriceTax: 47.31,
                  EstimatedDelivery: '03/11/2026',
                  QuoteId: 'q-pallet-tas-exp'
                }
              ]
            })
          };
        }

        if (pkgType === 'Carton') {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              Quotes: [
                {
                  CarrierService: { CarrierName: 'Tasfreight', CarrierServiceName: 'General' },
                  PriceExTax: 384.77, // cheaper on carton, must NOT overwrite pallet
                  PriceTax: 38.48,
                  EstimatedDelivery: '06/11/2026',
                  QuoteId: 'q-carton-tas-gen'
                },
                {
                  CarrierService: { CarrierName: 'Northline Distribution', CarrierServiceName: 'GENERAL' },
                  PriceExTax: 439.95,
                  PriceTax: 44.00,
                  EstimatedDelivery: '05/11/2026',
                  QuoteId: 'q-carton-northline'
                }
              ]
            })
          };
        }

        return { ok: false, status: 400, text: async () => 'Bad request' };
      });

      const result = await quoteOneWorldDirect(row, {
        credentials: { owc: { api_key: 'test-api-key' } }
      });

      expect(result.status).toBe('success');
      // Tasfreight General must be $424.98 (Pallet rate matching OneWorld portal)
      const tasGeneral = result.quotes.find((q: any) => q.carrier === 'Tasfreight (General)');
      expect(tasGeneral.price_inc).toBe(424.98);
      expect(tasGeneral.price_ex).toBe(386.34);

      // Tasfreight Express must be $520.34
      const tasExpress = result.quotes.find((q: any) => q.carrier === 'Tasfreight (Express)');
      expect(tasExpress.price_inc).toBe(520.34);
      expect(tasExpress.price_ex).toBe(473.03);

      // Northline is a carton-only service and must NOT be injected into Pallet freight quotes
      const northline = result.quotes.find((q: any) => q.carrier.includes('Northline'));
      expect(northline).toBeUndefined();
    });

    it('gracefully handles one query failing while the other succeeds', async () => {
      const row = {
        Pickup_Suburb: 'COOPERS PLAINS',
        Pickup_Postcode: '4108',
        Delivery_Suburb: 'TOWNSVILLE',
        Delivery_Postcode: '4810',
        _items: [{ Qty: 1, Type: 'Carton', Weight: 10, Length: 20, Width: 20, Height: 20 }]
      };

      global.fetch = vi.fn().mockImplementation(async (url, options) => {
        const body = JSON.parse(options.body);
        if (body.Items[0].PackageType === 'Carton') {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              Quotes: [
                {
                  CarrierService: { CarrierName: 'Aramex', CarrierServiceName: 'Courier' },
                  PriceExTax: 15.00,
                  PriceTax: 1.50,
                  EstimatedDelivery: '30/10/2026',
                  QuoteId: 'q-aramex'
                }
              ]
            })
          };
        }
        // Pallet query returns 500 error
        return {
          ok: false,
          status: 500,
          text: async () => 'Internal Server Error'
        };
      });

      const result = await quoteOneWorldDirect(row, {
        credentials: { owc: { api_key: 'test-api-key' } }
      });

      expect(result.status).toBe('success');
      expect(result.quotes).toHaveLength(1);
      expect(result.quotes[0].carrier).toContain('Aramex');
    });
  });
});
