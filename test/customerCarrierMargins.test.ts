import { describe, expect, it } from 'vitest';
import {
  createCustomerQuotePriceSnapshot,
  displayCarrierServiceName,
  extractCarrierServiceCatalog,
  findSavedServiceMargin,
  flattenSavedCarrierMargins,
  mergeCarrierServiceCatalog,
  parseSavedCarrierMargins,
  serviceMarginKey,
  type CarrierServiceCatalogItem,
} from '../src/lib/customerCarrierMargins';

describe('customer carrier margin catalog', () => {
  it('keeps provider, actual carrier, and nested service identities separate', () => {
    const catalog = extractCarrierServiceCatalog([
      {
        quotes: [
          {
            carrier: 'One World',
            portal: 'oneworld',
            service: 'General',
            priceEx: 100,
            priceInc: 110,
            transit: '',
            raw: {
              providerKey: 'owc',
              provider: 'One World',
              evidence: JSON.stringify({
                CarrierService: {
                  CarrierName: 'CRL',
                  CarrierServiceName: 'General',
                  CarrierServiceId: 713,
                },
              }),
            },
          },
          {
            carrier: 'One World',
            portal: 'oneworld',
            service: 'General',
            priceEx: 120,
            priceInc: 132,
            transit: '',
            raw: {
              providerKey: 'owc',
              provider: 'One World',
              CarrierService: {
                CarrierName: 'Northline Distribution',
                CarrierServiceName: 'General',
                CarrierServiceId: 714,
              },
            },
          },
          {
            carrier: 'Apex Transport',
            portal: 'apex',
            service: 'Express',
            priceEx: 95,
            priceInc: 104.5,
            transit: '',
            raw: { providerKey: 'apex', provider: 'Apex Transport', serviceName: 'Express' },
          },
        ],
      },
    ]);

    expect(catalog).toEqual(expect.arrayContaining([
      expect.objectContaining({
        providerId: 'owc',
        providerName: 'One World',
        carrierId: 'name:crl',
        carrierName: 'CRL',
        serviceId: '713',
        serviceName: 'General',
        identityMethod: 'name_composite',
        identityStatus: 'identified',
      }),
      expect.objectContaining({
        providerId: 'owc',
        providerName: 'One World',
        carrierId: 'name:northline distribution',
        carrierName: 'Northline Distribution',
        serviceId: '714',
        serviceName: 'General',
        identityMethod: 'name_composite',
        identityStatus: 'identified',
      }),
      expect.objectContaining({
        providerId: 'apex',
        providerName: 'Apex Transport',
        carrierId: 'name:apex transport',
        carrierName: 'Apex Transport',
        serviceId: 'name:express',
        serviceName: 'Express',
        identityMethod: 'name_composite',
        identityStatus: 'identified',
      }),
    ]));
    expect(displayCarrierServiceName(catalog.find((service) => service.carrierName === 'CRL')!)).toBe('CRL General');
  });

  it('uses the provider and exact returned carrier/service names when upstream IDs are absent', () => {
    const quote = {
      carrier: 'Provider A',
      portal: 'provider-a',
      service: 'General',
      priceEx: 100,
      priceInc: 110,
      transit: '',
      raw: {
        providerKey: 'provider-a',
        provider: 'Provider A',
        carrier: 'Carrier East',
        serviceName: 'General',
      },
    };
    const secondProvider = {
      ...quote,
      carrier: 'Provider B',
      portal: 'provider-b',
      raw: { ...quote.raw, providerKey: 'provider-b', provider: 'Provider B' },
    };
    const secondCarrier = {
      ...quote,
      raw: { ...quote.raw, carrier: 'Carrier West' },
    };
    const catalog = extractCarrierServiceCatalog([
      { quotes: [quote, secondProvider, secondCarrier] },
    ]);

    expect(catalog).toHaveLength(3);
    expect(new Set(catalog.map(serviceMarginKey)).size).toBe(3);
    expect(catalog.map((service) => service.carrierId)).toContain('name:carrier east');
    expect(catalog.map((service) => service.carrierId)).toContain('name:carrier west');
  });

  it('does not create a service when a returned quote has no service identity', () => {
    const quotes = [
      {
        carrier: 'Apex Transport',
        portal: 'apex',
        service: '',
        priceEx: 100,
        priceInc: 110,
        transit: '',
        raw: { providerKey: 'apex', provider: 'Apex Transport' },
      },
    ];

    expect(extractCarrierServiceCatalog([{ quotes }])).toEqual([]);
  });

  it('flags conflicting same-name identities instead of merging their upstream IDs', () => {
    const makeQuote = (serviceId: number) => ({
      carrier: 'Provider A',
      portal: 'provider-a',
      service: 'General',
      priceEx: 100,
      priceInc: 110,
      transit: '',
      raw: {
        providerKey: 'provider-a',
        provider: 'Provider A',
        carrierName: 'Carrier A',
        serviceName: 'General',
        serviceId,
      },
    });

    const catalog = extractCarrierServiceCatalog([{
      quotes: [makeQuote(1), makeQuote(2)],
    }]);

    expect(catalog).toHaveLength(2);
    expect(catalog.map((service) => service.serviceId)).toEqual(expect.arrayContaining(['1', '2']));
    expect(catalog.every((service) => service.identityStatus === 'ambiguous')).toBe(true);
  });

  it('keeps a legacy Apex Express 10% margin matched to the provider-aware service', () => {
    const savedMargins = parseSavedCarrierMargins({
      apex: {
        express: {
          carrierId: 'apex',
          carrierName: 'Apex Transport',
          serviceId: 'express',
          serviceName: 'Express',
          marginPercentage: 10,
        },
      },
    });
    const apexExpress: CarrierServiceCatalogItem = {
      providerId: 'apex',
      providerName: 'Apex Transport',
      carrierId: 'name:apex transport',
      carrierName: 'Apex Transport',
      serviceId: 'name:express',
      serviceName: 'Express',
      identityMethod: 'name_composite',
      identityStatus: 'identified',
    };
    const previousMarginWithExpandedName = parseSavedCarrierMargins({
      apex: {
        apex_express: {
          carrierId: 'apex',
          carrierName: 'Apex Transport',
          serviceId: 'apex-express',
          serviceName: 'Apex Express',
          marginPercentage: 10,
        },
      },
    });

    expect(findSavedServiceMargin(apexExpress, savedMargins)?.marginPercentage).toBe(10);
    expect(findSavedServiceMargin(apexExpress, previousMarginWithExpandedName)?.marginPercentage).toBe(10);
    expect(findSavedServiceMargin(apexExpress, previousMarginWithExpandedName, [
      apexExpress,
      {
        ...apexExpress,
        carrierId: 'name:allied express',
        carrierName: 'Allied Express',
      },
    ])).toBeUndefined();
    expect(mergeCarrierServiceCatalog([
      ...flattenSavedCarrierMargins(savedMargins),
      apexExpress,
    ])).toEqual([apexExpress]);
  });

  it('calculates a rounded selling-price snapshot without mutating the carrier price', () => {
    const service: CarrierServiceCatalogItem = {
      providerId: 'apex',
      providerName: 'Apex Transport',
      carrierId: 'name:apex transport',
      carrierName: 'Apex Transport',
      serviceId: 'name:express',
      serviceName: 'Express',
      identityMethod: 'name_composite',
      identityStatus: 'identified',
    };
    const originalCarrierPrice = 500;
    const snapshot = createCustomerQuotePriceSnapshot(service, originalCarrierPrice, 20);

    expect(snapshot).toMatchObject({
      originalCarrierPrice: 500,
      marginPercentage: 20,
      finalSellingPrice: 600,
    });
    expect(originalCarrierPrice).toBe(500);
    expect(createCustomerQuotePriceSnapshot(service, 500, null)).toBeNull();
    expect(createCustomerQuotePriceSnapshot(service, -1, 20)).toBeNull();
  });

  it('keeps customer-specific saved services available if absent from new results', () => {
    const saved = parseSavedCarrierMargins({
      provider: {
        service: {
          providerId: 'provider',
          providerName: 'Provider',
          carrierId: 'carrier-id',
          carrierName: 'Carrier',
          serviceId: 'service-id',
          serviceName: 'Service',
          marginPercentage: 25,
        },
      },
    });

    expect(flattenSavedCarrierMargins(saved)).toHaveLength(1);
    expect(flattenSavedCarrierMargins(saved)[0].marginPercentage).toBe(25);
  });
});
