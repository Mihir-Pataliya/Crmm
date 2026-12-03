import { describe, expect, it } from 'vitest';
import {
  buildSearchFingerprint,
  createNewSearchRecordId,
  extractQuotesFromResponse,
  extractShipmentFromPayload,
  mergeSearchSnapshotRecords,
  type LiveQuoteSearchRecord
} from '../src/services/liveQuoteSearchHistory';
import { extractCarrierServiceCatalog } from '../src/lib/customerCarrierMargins';

describe('liveQuoteSearchHistory', () => {
  it('extracts pickup, delivery, freight type, and items from quoting payloads', () => {
    const extracted = extractShipmentFromPayload({
      originSuburb: 'Dandenong South',
      originState: 'VIC',
      originPostcode: '3175',
      originType: 'Commercial',
      originEquipment: 'Forklift',
      destSuburb: 'Coopers Plains',
      destState: 'QLD',
      destPostcode: '4108',
      destType: 'Commercial',
      destEquipment: 'Forklift',
      items: [
        { qty: 2, type: 'Pallet', weight: 450, length: 120, width: 120, height: 150 }
      ]
    });

    expect(extracted.pickup.suburb).toBe('Dandenong South');
    expect(extracted.pickup.state).toBe('VIC');
    expect(extracted.pickup.postcode).toBe('3175');
    expect(extracted.delivery.suburb).toBe('Coopers Plains');
    expect(extracted.delivery.postcode).toBe('4108');
    expect(extracted.freightType).toBe('Pallet');
    expect(extracted.items).toEqual([
      { qty: 2, type: 'Pallet', weight: 450, length: 120, width: 120, height: 150 }
    ]);
  });

  it('extracts carrier price snapshots without recalculating them', () => {
    const quotes = extractQuotesFromResponse({
      portal: 'oneworld',
      quotes: [
        {
          provider: 'One World Courier',
          serviceName: 'Road Express',
          priceEx: 145.5,
          priceInc: 160.05,
          transit: '2-3 days'
        }
      ]
    });

    expect(quotes).toHaveLength(1);
    expect(quotes[0].carrier).toBe('One World Courier');
    expect(quotes[0].service).toBe('Road Express');
    expect(quotes[0].priceEx).toBe(145.5);
    expect(quotes[0].priceInc).toBe(160.05);
    expect(quotes[0].transit).toBe('2-3 days');
  });

  it('does not invent a Standard service when the quote response has no service name', () => {
    const quotes = extractQuotesFromResponse({
      portal: 'apex',
      quotes: [{ providerKey: 'apex', provider: 'Apex Transport', priceInc: 110 }],
    });

    expect(quotes[0].service).toBe('');
    expect(extractCarrierServiceCatalog([{ quotes }])).toEqual([]);
  });

  it('merges parallel carrier responses and sorts snapshots by price', () => {
    const base: Omit<LiveQuoteSearchRecord, 'id'> = {
      userId: 'user-1',
      userEmail: 'rep@humefreight.com.au',
      userName: 'Rep',
      createdAt: '2026-11-26T00:00:00.000Z',
      pickup: { suburb: 'Melbourne', state: 'VIC', postcode: '3000', addressType: '', equipment: '' },
      delivery: { suburb: 'Sydney', state: 'NSW', postcode: '2000', addressType: '', equipment: '' },
      freightType: 'Carton',
      items: [{ qty: 1, type: 'Carton', weight: 20, length: 40, width: 40, height: 40 }],
      totalWeight: 20,
      totalItems: 1,
      quotes: [
        { carrier: 'DXT', portal: 'dxt', service: 'Standard', priceEx: 120, priceInc: 132, transit: '2 days' }
      ],
      replayRequests: [{ url: '/api/freight/dxt', body: { originPostcode: '3000' } }],
      searchLabel: 'Melbourne, VIC, 3000 -> Sydney, NSW, 2000'
    };

    const merged = mergeSearchSnapshotRecords(
      base,
      [{ carrier: 'Apex', portal: 'apex', service: 'General', priceEx: 95, priceInc: 104.5, transit: '3 days' }],
      { url: '/api/freight/apex', body: { originPostcode: '3000' } }
    );

    expect(merged.quotes).toHaveLength(2);
    expect(merged.quotes[0].carrier).toBe('Apex');
    expect(merged.quotes[1].carrier).toBe('DXT');
    expect(merged.replayRequests).toHaveLength(2);
  });

  it('produces stable fingerprints for identical route and items', () => {
    const a = buildSearchFingerprint(
      { suburb: 'Melbourne', state: 'VIC', postcode: '3000', addressType: '', equipment: '' },
      { suburb: 'Sydney', state: 'NSW', postcode: '2000', addressType: '', equipment: '' },
      [{ qty: 1, type: 'Carton', weight: 10, length: 30, width: 30, height: 30 }]
    );
    const b = buildSearchFingerprint(
      { suburb: 'melbourne', state: 'vic', postcode: '3000', addressType: 'Commercial', equipment: 'Forklift' },
      { suburb: 'sydney', state: 'nsw', postcode: '2000', addressType: '', equipment: '' },
      [{ qty: 1, type: 'carton', weight: 10, length: 30, width: 30, height: 30 }]
    );
    expect(a).toBe(b);
    expect(createNewSearchRecordId()).toBeTruthy();
  });
});
