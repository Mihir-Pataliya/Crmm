import { auth, collection, db, deleteDoc, doc, setDoc, writeBatch } from '../lib/firebase';

export interface SearchHistoryLocation {
  suburb: string;
  state: string;
  postcode: string;
  addressType: string;
  equipment: string;
}

export interface SearchHistoryItem {
  qty: number;
  type: string;
  weight: number;
  length: number;
  width: number;
  height: number;
}

export interface SearchHistoryQuoteSnapshot {
  carrier: string;
  portal: string;
  service: string;
  priceEx: number | null;
  priceInc: number | null;
  transit: string;
  raw?: Record<string, unknown>;
}

export interface SearchHistoryReplayRequest {
  url: string;
  body: Record<string, unknown>;
}

export interface LiveQuoteSearchRecord {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  createdAt: string;
  pickup: SearchHistoryLocation;
  delivery: SearchHistoryLocation;
  freightType: string;
  items: SearchHistoryItem[];
  totalWeight: number;
  totalItems: number;
  quotes: SearchHistoryQuoteSnapshot[];
  replayRequests: SearchHistoryReplayRequest[];
  searchLabel: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function nullableNum(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatLocation(loc: SearchHistoryLocation): string {
  return [loc.suburb, loc.state, loc.postcode].filter(Boolean).join(', ') || 'Not specified';
}

export function extractShipmentFromPayload(payload: Record<string, unknown>): {
  pickup: SearchHistoryLocation;
  delivery: SearchHistoryLocation;
  freightType: string;
  items: SearchHistoryItem[];
} {
  const shipment = asRecord(payload.shipment);
  const fromAddr = asRecord(payload.FromAddress ?? payload.pickup ?? shipment.pickup);
  const toAddr = asRecord(payload.ToAddress ?? payload.delivery ?? shipment.delivery);

  const pickup: SearchHistoryLocation = {
    suburb:
      str(payload.originSuburb ?? payload.Pickup_Suburb ?? payload.pickupSuburb ?? shipment.originSuburb ?? fromAddr.suburb ?? fromAddr.City) ||
      '',
    state:
      str(payload.originState ?? payload.Pickup_State ?? payload.pickupState ?? shipment.originState ?? fromAddr.state ?? fromAddr.Province) ||
      '',
    postcode:
      str(payload.originPostcode ?? payload.Pickup_Postcode ?? payload.pickupPostcode ?? shipment.originPostcode ?? fromAddr.postcode ?? fromAddr.Postcode) ||
      '',
    addressType:
      str(payload.originType ?? payload.Pickup_Address_Type ?? shipment.originType ?? fromAddr.addressType ?? fromAddr.AddressType) ||
      '',
    equipment:
      str(payload.originEquipment ?? payload.Pickup_Loading ?? shipment.originEquipment) || ''
  };

  const delivery: SearchHistoryLocation = {
    suburb:
      str(payload.destSuburb ?? payload.Delivery_Suburb ?? payload.deliverySuburb ?? shipment.destSuburb ?? toAddr.suburb ?? toAddr.City) ||
      '',
    state:
      str(payload.destState ?? payload.Delivery_State ?? payload.deliveryState ?? shipment.destState ?? toAddr.state ?? toAddr.Province) ||
      '',
    postcode:
      str(payload.destPostcode ?? payload.Delivery_Postcode ?? payload.deliveryPostcode ?? shipment.destPostcode ?? toAddr.postcode ?? toAddr.Postcode) ||
      '',
    addressType:
      str(payload.destType ?? payload.Delivery_Address_Type ?? shipment.destType ?? toAddr.addressType ?? toAddr.AddressType) ||
      '',
    equipment:
      str(payload.destEquipment ?? payload.Delivery_Unloading ?? shipment.destEquipment) || ''
  };

  const rawItems = Array.isArray(payload.items)
    ? payload.items
    : Array.isArray(payload._items)
      ? payload._items
      : Array.isArray(payload.Items)
        ? payload.Items
        : [];

  const items: SearchHistoryItem[] = rawItems.map((entry) => {
    const item = asRecord(entry);
    return {
      qty: num(item.qty ?? item.Qty ?? item.quantity ?? item.Quantity, 1),
      type: str(item.type ?? item.Type ?? item.packageType ?? item.PackageType) || 'Carton',
      weight: num(item.weight ?? item.Weight ?? item.deadWeight, 0),
      length: num(item.length ?? item.Length, 0),
      width: num(item.width ?? item.Width, 0),
      height: num(item.height ?? item.Height, 0)
    };
  });

  const freightType =
    str(payload.freightType ?? payload.packageType ?? shipment.freightType) ||
    Array.from(new Set(items.map((item) => item.type).filter(Boolean))).join(', ') ||
    'General Freight';

  return { pickup, delivery, freightType, items };
}

export function extractQuotesFromResponse(responseData: unknown): SearchHistoryQuoteSnapshot[] {
  const root = asRecord(responseData);
  const candidates: unknown[] = [];

  if (Array.isArray(responseData)) {
    candidates.push(...responseData);
  } else if (Array.isArray(root.quotes)) {
    candidates.push(...root.quotes);
  } else if (Array.isArray(root.results)) {
    candidates.push(...root.results);
  } else if (Array.isArray(root.rates)) {
    candidates.push(...root.rates);
  } else if (root.provider || root.carrier || root.priceInc !== undefined || root.priceEx !== undefined || root.price_inc !== undefined || root.price_ex !== undefined) {
    candidates.push(root);
  }

  const portalFallback = str(root.portal ?? root.carrier ?? root.provider);

  const normalized: SearchHistoryQuoteSnapshot[] = [];
  for (const entry of candidates) {
    const q = asRecord(entry);
    const priceEx = nullableNum(q.priceEx ?? q.price_ex ?? q.exGst ?? q.totalExGst ?? q.cost);
    const priceInc = nullableNum(q.priceInc ?? q.price_inc ?? q.incGst ?? q.totalIncGst ?? q.TotalPrice);
    if (priceEx === null && priceInc === null) continue;

    const carrier = str(q.provider ?? q.carrier ?? q.carrierName ?? portalFallback) || 'Carrier';
    const portal = str(q.portal ?? portalFallback ?? carrier);
    const service = str(q.serviceName ?? q.service ?? q.carrierServiceName ?? q.ServiceName) || 'Standard';
    const transit = str(q.transit ?? q.transitTime ?? q.eta ?? q.EstimatedDelivery ?? q.deliveryDays);

    normalized.push({
      carrier,
      portal,
      service,
      priceEx,
      priceInc,
      transit,
      raw: q
    });
  }

  return normalized;
}

export function buildSearchFingerprint(
  pickup: SearchHistoryLocation,
  delivery: SearchHistoryLocation,
  items: SearchHistoryItem[]
): string {
  return JSON.stringify({
    p: [pickup.suburb.toLowerCase(), pickup.state.toLowerCase(), pickup.postcode],
    d: [delivery.suburb.toLowerCase(), delivery.state.toLowerCase(), delivery.postcode],
    i: items.map((item) => [item.qty, item.type.toLowerCase(), item.weight, item.length, item.width, item.height])
  });
}

function mergeQuotes(
  existing: SearchHistoryQuoteSnapshot[],
  incoming: SearchHistoryQuoteSnapshot[]
): SearchHistoryQuoteSnapshot[] {
  const map = new Map<string, SearchHistoryQuoteSnapshot>();
  for (const q of [...existing, ...incoming]) {
    const key = `${q.portal.toLowerCase()}|${q.carrier.toLowerCase()}|${q.service.toLowerCase()}|${q.priceInc ?? ''}|${q.priceEx ?? ''}`;
    if (!map.has(key)) {
      map.set(key, q);
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const pa = a.priceInc ?? a.priceEx ?? Number.MAX_SAFE_INTEGER;
    const pb = b.priceInc ?? b.priceEx ?? Number.MAX_SAFE_INTEGER;
    return pa - pb;
  });
}

export async function saveLiveQuoteSearchSnapshot(
  searchId: string,
  record: Omit<LiveQuoteSearchRecord, 'id'>
): Promise<void> {
  await setDoc(doc(db, 'live_quote_searches', searchId), record, { merge: true });
}

export function createNewSearchRecordId(): string {
  return doc(collection(db, 'live_quote_searches')).id;
}

export function mergeSearchSnapshotRecords(
  current: Omit<LiveQuoteSearchRecord, 'id'>,
  incomingQuotes: SearchHistoryQuoteSnapshot[],
  incomingReplay?: SearchHistoryReplayRequest
): Omit<LiveQuoteSearchRecord, 'id'> {
  const replayRequests = [...current.replayRequests];
  if (
    incomingReplay &&
    !replayRequests.some(
      (req) => req.url === incomingReplay.url && JSON.stringify(req.body) === JSON.stringify(incomingReplay.body)
    )
  ) {
    replayRequests.push(incomingReplay);
  }

  return {
    ...current,
    quotes: mergeQuotes(current.quotes, incomingQuotes),
    replayRequests
  };
}

export async function replayLiveQuoteSearch(
  record: LiveQuoteSearchRecord
): Promise<{ quotes: SearchHistoryQuoteSnapshot[]; savedSearchId: string }> {
  if (!record.replayRequests || record.replayRequests.length === 0) {
    throw new Error('This historical search does not have replayable shipment request data.');
  }

  const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const settled = await Promise.allSettled(
    record.replayRequests.map(async (req) => {
      const response = await fetch(req.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(req.body)
      });
      if (!response.ok) {
        throw new Error(`Carrier quote request failed (${response.status})`);
      }
      const json = await response.json();
      return extractQuotesFromResponse(json);
    })
  );

  const freshQuotes: SearchHistoryQuoteSnapshot[] = [];
  let succeededCount = 0;
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      succeededCount += 1;
      freshQuotes.push(...outcome.value);
    }
  }

  if (succeededCount === 0) {
    throw new Error('Could not fetch fresh live prices from carriers. Please try again.');
  }

  const sortedQuotes = mergeQuotes([], freshQuotes);
  const newId = createNewSearchRecordId();
  await saveLiveQuoteSearchSnapshot(newId, {
    userId: record.userId,
    userEmail: record.userEmail,
    userName: record.userName,
    createdAt: new Date().toISOString(),
    pickup: record.pickup,
    delivery: record.delivery,
    freightType: record.freightType,
    items: record.items,
    totalWeight: record.totalWeight,
    totalItems: record.totalItems,
    quotes: sortedQuotes,
    replayRequests: record.replayRequests,
    searchLabel: record.searchLabel
  });

  return { quotes: sortedQuotes, savedSearchId: newId };
}

export async function createDraftQuoteFromHistory(
  record: LiveQuoteSearchRecord,
  user: { uid: string; email?: string | null; displayName?: string | null },
  selectedQuote?: SearchHistoryQuoteSnapshot | null
): Promise<string> {
  const chosenQuote = selectedQuote || record.quotes[0] || null;
  const now = new Date().toISOString();
  const quoteRef = doc(collection(db, 'quotes'));
  const batch = writeBatch(db);

  const reference = `DRAFT-${now.slice(0, 10).replace(/-/g, '')}-${quoteRef.id.slice(-5).toUpperCase()}`;

  batch.set(quoteRef, {
    userId: user.uid,
    userEmail: user.email || record.userEmail || '',
    userName: user.displayName || record.userName || user.email?.split('@')[0] || 'CRM Employee',
    status: 'draft',
    reference,
    source: 'live_quote_search_history',
    sourceSearchId: record.id,
    createdAt: now,
    updatedAt: now,
    freightType: record.freightType,
    shipment: {
      originSuburb: record.pickup.suburb,
      originState: record.pickup.state,
      originPostcode: record.pickup.postcode,
      originType: record.pickup.addressType,
      originEquipment: record.pickup.equipment,
      destSuburb: record.delivery.suburb,
      destState: record.delivery.state,
      destPostcode: record.delivery.postcode,
      destType: record.delivery.addressType,
      destEquipment: record.delivery.equipment,
      pickup: {
        suburb: record.pickup.suburb,
        state: record.pickup.state,
        postcode: record.pickup.postcode
      },
      delivery: {
        suburb: record.delivery.suburb,
        state: record.delivery.state,
        postcode: record.delivery.postcode
      }
    },
    items: record.items.map((item, idx) => ({
      id: String(idx + 1),
      qty: item.qty,
      type: item.type,
      weight: item.weight,
      length: item.length,
      width: item.width,
      height: item.height
    })),
    selectedQuote: chosenQuote
      ? {
          provider: chosenQuote.carrier,
          carrier: chosenQuote.carrier,
          portal: chosenQuote.portal,
          service: chosenQuote.service,
          serviceName: chosenQuote.service,
          priceEx: chosenQuote.priceEx,
          priceInc: chosenQuote.priceInc,
          transit: chosenQuote.transit
        }
      : null,
    historicalPriceWarning: 'Prices shown are from the original search and may have changed.'
  });

  await batch.commit();
  return quoteRef.id;
}

export async function deleteLiveQuoteSearch(searchId: string): Promise<void> {
  if (!searchId) return;
  await deleteDoc(doc(db, 'live_quote_searches', searchId));
}
