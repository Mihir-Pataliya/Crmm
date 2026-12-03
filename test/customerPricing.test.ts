import { describe, expect, it } from 'vitest';
import {
  customerMarginSummaries,
  priceCustomerQuote,
  serviceIdentity,
} from '../server/customerPricing.js';

const directQuote = {
  portal: 'oneworld',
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
};

const savedMargins = {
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
};

describe('customer quote pricing', () => {
  it('summarizes only valid saved carrier margin details for the customer profile', () => {
    expect(customerMarginSummaries({
      owc: {
        service: {
          providerId: 'owc',
          providerName: 'One World',
          carrierId: '42',
          carrierName: 'CRL',
          serviceId: '713',
          serviceName: 'General',
          marginPercentage: 15,
        },
        invalid: {
          carrierName: 'CRL',
          serviceName: 'Express',
          marginPercentage: -1,
        },
      },
    })).toEqual([{
      carrierName: 'CRL',
      serviceName: 'General',
      marginPercentage: 15,
    }]);
  });

  it('matches direct live quote identities and applies the saved customer margin', () => {
    const identity = serviceIdentity(directQuote);
    expect(identity).toEqual({
      providerId: 'owc',
      providerName: 'One World',
      carrierId: '42',
      carrierName: 'CRL',
      serviceId: '713',
      serviceName: 'General',
    });

    const priced = priceCustomerQuote(directQuote, savedMargins, [identity], identity);
    expect(priced).toMatchObject({
      originalPriceEx: 145.5,
      originalPriceInc: 160.05,
      marginPercentage: 15,
      finalPriceEx: 167.33,
      finalPriceInc: 184.06,
      priceAvailable: true,
    });
  });

  it('supports normalized quotes with nested raw provider data', () => {
    const wrappedQuote = {
      carrier: 'One World',
      portal: 'oneworld',
      service: 'General',
      raw: directQuote,
    };

    expect(serviceIdentity(wrappedQuote)).toMatchObject({
      providerId: 'owc',
      carrierId: '42',
      serviceId: '713',
    });
    expect(priceCustomerQuote(wrappedQuote, savedMargins, [serviceIdentity(wrappedQuote)]))
      .toMatchObject({ finalPriceEx: 167.33, finalPriceInc: 184.06, priceAvailable: true });
  });

  it('keeps a valid carrier quote visible without exposing a price when no margin matches', () => {
    const priced = priceCustomerQuote(
      directQuote,
      {
        otherProvider: {
          general: { ...savedMargins.owc.general, providerId: 'otherProvider' },
        },
      },
      [serviceIdentity(directQuote)],
    );

    expect(priced).toMatchObject({
      originalPriceEx: 145.5,
      originalPriceInc: 160.05,
      marginPercentage: null,
      finalPriceEx: null,
      finalPriceInc: null,
      priceAvailable: false,
    });
  });

  it('does not produce a customer price when the carrier response has no usable price', () => {
    expect(priceCustomerQuote({ ...directQuote, priceEx: undefined, priceInc: undefined }, savedMargins, []))
      .toBeNull();
  });
});
