import { describe, expect, it, vi } from 'vitest';
import {
  customerQuoteRequestKey,
  shareCustomerQuoteRequest,
} from '../src/lib/customerQuoteSearch';

describe('customer portal quote search requests', () => {
  it('shares duplicate provider requests within one search but keeps providers distinct', async () => {
    const requests = new Map<string, Promise<string>>();
    const request = vi.fn(async () => 'quote response');
    const payload = { referenceNumber: 'PO-123' };
    const providerA = customerQuoteRequestKey('/api/customer/freight/quote/apex', payload);
    const providerB = customerQuoteRequestKey('/api/customer/freight/quote/owc', payload);

    const responses = await Promise.all([
      shareCustomerQuoteRequest(requests, providerA, request),
      shareCustomerQuoteRequest(requests, providerA, request),
      shareCustomerQuoteRequest(requests, providerB, request),
    ]);

    expect(responses).toEqual(['quote response', 'quote response', 'quote response']);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('allows the same provider to be requested again for a later search', async () => {
    const requests = new Map<string, Promise<string>>();
    const request = vi.fn(async () => 'quote response');
    const key = customerQuoteRequestKey('/api/customer/freight/quote/apex', {
      referenceNumber: 'PO-123',
    });

    await shareCustomerQuoteRequest(requests, key, request);
    requests.clear();
    await shareCustomerQuoteRequest(requests, key, request);

    expect(request).toHaveBeenCalledTimes(2);
  });
});
