import { describe, expect, it } from 'vitest';
import { customerQuotePath } from '../src/lib/customerQuoteRouting';
import {
  isCustomerQuotePath,
  priceCustomerQuote,
  safeQuoteResponse,
  serviceIdentity,
} from '../server/customerPricing.js';

describe('customer per-provider quote routing', () => {
  it('rewrites Admin quote URLs while preserving each provider path segment', () => {
    for (const provider of [
      'owc', 'dxt', 'apex', 'bigpost', 'hunter', 'crl',
      'localfreight', 'northline', 'pc', 'inxpress', 'blacks', 'farlow',
    ]) {
      expect(customerQuotePath(`/api/freight/quote/${provider}`))
        .toBe(`/api/customer/freight/quote/${provider}`);
    }
    expect(customerQuotePath('/v1/api/freight/quote/localfreight'))
      .toBe('/v1/api/customer/freight/quote/localfreight');
    expect(customerQuotePath('/api/freight/quote'))
      .toBe('/api/customer/freight/quote');
  });

  it('rejects unrelated paths and permits only one provider segment on the backend', () => {
    expect(customerQuotePath('/api/freight/quote/apex/extra')).toBeNull();
    expect(customerQuotePath('/api/freight/status')).toBeNull();
    expect(isCustomerQuotePath('/quote')).toBe(true);
    expect(isCustomerQuotePath('/quote/owc')).toBe(true);
    expect(isCustomerQuotePath('/quote/owc/extra')).toBe(false);
    expect(isCustomerQuotePath('/health')).toBe(false);
  });

  it('keeps safe per-provider metadata and replaces raw quotes with customer quotes', () => {
    const response = safeQuoteResponse({
      ok: true,
      row: { pickup: 'Internal shipment details' },
      portal: 'owc',
      portalGroup: {
        key: 'owc',
        label: 'One World',
        status: 'success',
        quotes: [{ priceEx: 145.5, marginPercentage: 15 }],
      },
      raw: { originalCarrierPrice: 145.5 },
      quotes: [{ priceEx: 145.5 }],
    }, 'quotes', [{
      carrier: 'CRL',
      service: 'General',
      priceEx: 167.33,
      priceInc: 184.06,
      priceAvailable: true,
      quoteToken: 'opaque-token',
    }]);

    expect(response).toMatchObject({
      success: true,
      ok: true,
      portalGroup: {
        key: 'owc',
        label: 'One World',
        status: 'success',
        quotes: [{ carrier: 'CRL', priceEx: 167.33, priceInc: 184.06 }],
      },
      quotes: [{ carrier: 'CRL', priceEx: 167.33, priceInc: 184.06 }],
    });
    expect(JSON.stringify(response)).not.toContain('145.5');
    expect(JSON.stringify(response)).not.toContain('marginPercentage');
    expect(response).not.toHaveProperty('raw');
    expect(response).not.toHaveProperty('row');
  });

  it('converts an Admin-shaped provider response into the saved-margin selling price', () => {
    const adminResponse = {
      ok: true,
      portal: 'owc',
      portalGroup: { key: 'owc', label: 'One World', status: 'success', quotes: [] },
      quotes: [{
        portal: 'owc',
        providerKey: 'owc',
        provider: 'One World',
        carrier: 'One World',
        service: 'General',
        priceEx: 145.5,
        priceInc: 160.05,
        CarrierService: {
          CarrierId: 42,
          CarrierName: 'CRL',
          CarrierServiceId: 713,
          CarrierServiceName: 'General',
        },
      }],
    };
    const identity = serviceIdentity(adminResponse.quotes[0]);
    const priced = priceCustomerQuote(adminResponse.quotes[0], {
      owc: {
        general: {
          providerId: 'owc',
          providerName: 'One World',
          carrierId: '42',
          carrierName: 'CRL',
          serviceId: '713',
          serviceName: 'General',
          marginPercentage: 15,
        },
      },
    }, [identity], identity);
    const response = safeQuoteResponse(adminResponse, 'quotes', [{
      carrier: identity?.carrierName,
      portal: identity?.providerName,
      service: identity?.serviceName,
      serviceName: identity?.serviceName,
      priceEx: priced?.finalPriceEx ?? null,
      priceInc: priced?.finalPriceInc ?? null,
      priceAvailable: priced?.priceAvailable ?? false,
      quoteToken: 'opaque-token',
    }]);

    expect(response).toMatchObject({
      success: true,
      ok: true,
      portalGroup: { status: 'success' },
      quotes: [{
        carrier: 'CRL',
        service: 'General',
        priceEx: 167.33,
        priceInc: 184.06,
        priceAvailable: true,
      }],
    });
    expect(JSON.stringify(response)).not.toContain('145.5');
    expect(JSON.stringify(response)).not.toContain('160.05');
    expect(JSON.stringify(response)).not.toContain('marginPercentage');
  });

  it('does not mark a returned carrier quote as missing when its customer price is unavailable', () => {
    const response = safeQuoteResponse({
      portalGroup: { key: 'owc', label: 'One World', status: 'success' },
      quotes: [{ priceEx: 145.5, priceInc: 160.05 }],
    }, 'quotes', [{
      carrier: 'CRL',
      service: 'General',
      priceEx: null,
      priceInc: null,
      priceAvailable: false,
      quoteToken: null,
    }]);

    expect(response).toMatchObject({
      ok: true,
      portalGroup: { status: 'success' },
      quotes: [{ priceAvailable: false, priceEx: null, priceInc: null, quoteToken: null }],
    });
    expect(JSON.stringify(response)).not.toContain('145.5');
    expect(JSON.stringify(response)).not.toContain('160.05');
  });
});
