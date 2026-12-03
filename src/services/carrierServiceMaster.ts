import { arrayUnion, collection, doc, getDocs, runTransaction, serverTimestamp } from 'firebase/firestore';
import { auth, db, writeBatch } from '../lib/firebase';
import {
  carrierServiceCatalogItem,
  carrierServiceCatalogDocumentId,
  extractCarrierServiceCatalog,
  markAmbiguousCarrierServiceIdentities,
  serviceMarginKey,
  type CarrierServiceCatalogItem,
} from '../lib/customerCarrierMargins';
import type { LiveQuoteSearchRecord } from './liveQuoteSearchHistory';

export interface CarrierServiceDiscoveryRoute {
  key: string;
  label: string;
  pickup: { suburb: string; state: string; postcode: string };
  delivery: { suburb: string; state: string; postcode: string };
}

export interface CarrierServiceMasterEntry extends CarrierServiceCatalogItem {
  discoveryStatus: string;
  firstDiscoveredAt: string;
  lastSuccessfulDiscoveryAt: string;
  discoveredRoutes: CarrierServiceDiscoveryRoute[];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asDateString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    const date = value.toDate();
    return date instanceof Date ? date.toISOString() : '';
  }
  return '';
}

export function carrierServiceMasterEntry(value: unknown): CarrierServiceMasterEntry | null {
  const data = asRecord(value);
  const service = carrierServiceCatalogItem(data);
  if (!service) return null;

  const discoveredRoutes = Array.isArray(data.discoveredRoutes)
    ? data.discoveredRoutes.flatMap((entry) => {
        const route = asRecord(entry);
        const pickup = asRecord(route.pickup);
        const delivery = asRecord(route.delivery);
        if (typeof route.key !== 'string') return [];
        return [{
          key: route.key,
          label: asText(route.label),
          pickup: {
            suburb: asText(pickup.suburb),
            state: asText(pickup.state),
            postcode: asText(pickup.postcode),
          },
          delivery: {
            suburb: asText(delivery.suburb),
            state: asText(delivery.state),
            postcode: asText(delivery.postcode),
          },
        }];
      })
    : [];

  return {
    ...service,
    discoveryStatus: asText(data.discoveryStatus) || 'discovered',
    firstDiscoveredAt: asDateString(data.firstDiscoveredAt),
    lastSuccessfulDiscoveryAt: asDateString(data.lastSuccessfulDiscoveryAt),
    discoveredRoutes,
  };
}

function routeForSearch(record: Omit<LiveQuoteSearchRecord, 'id'>): CarrierServiceDiscoveryRoute {
  const pickupRecord = asRecord(record.pickup);
  const deliveryRecord = asRecord(record.delivery);
  const pickup = {
    suburb: asText(pickupRecord.suburb),
    state: asText(pickupRecord.state),
    postcode: asText(pickupRecord.postcode),
  };
  const delivery = {
    suburb: asText(deliveryRecord.suburb),
    state: asText(deliveryRecord.state),
    postcode: asText(deliveryRecord.postcode),
  };
  const normalize = (value: string) => value.toLocaleLowerCase().replace(/\s+/g, ' ');
  const key = JSON.stringify([
    normalize(pickup.suburb), normalize(pickup.state), pickup.postcode,
    normalize(delivery.suburb), normalize(delivery.state), delivery.postcode,
  ]);
  const label = [
    [pickup.suburb, pickup.state, pickup.postcode].filter(Boolean).join(', '),
    [delivery.suburb, delivery.state, delivery.postcode].filter(Boolean).join(', '),
  ].filter(Boolean).join(' → ');
  return { key, label, pickup, delivery };
}

function timestampValue(value: unknown): number {
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (value && typeof value === 'object' && 'toMillis' in value && typeof value.toMillis === 'function') {
    return value.toMillis();
  }
  return 0;
}

function retainedDate(existing: unknown, incoming: string, mode: 'earliest' | 'latest'): string {
  const existingDate = timestampValue(existing);
  const incomingDate = timestampValue(incoming);
  if (!existingDate) return incoming;
  if (!incomingDate) return typeof existing === 'string' ? existing : new Date(existingDate).toISOString();
  if (mode === 'earliest' ? incomingDate < existingDate : incomingDate > existingDate) return incoming;
  return typeof existing === 'string' ? existing : new Date(existingDate).toISOString();
}

export async function syncCarrierServiceMasterFromSearch(
  searchId: string,
  record: Omit<LiveQuoteSearchRecord, 'id'>,
  actorUid = auth.currentUser?.uid,
  serviceOverrides?: CarrierServiceCatalogItem[],
): Promise<number> {
  if (!actorUid) throw new Error('An authenticated user is required to update the carrier service master.');

  const services = serviceOverrides || extractCarrierServiceCatalog([record]);
  if (!services.length) return 0;

  const discoveredAt = timestampValue(record.createdAt)
    ? new Date(timestampValue(record.createdAt)).toISOString()
    : new Date().toISOString();
  const route = routeForSearch(record);
  const masterRefs = services.map((service) =>
    doc(db, 'carrier_service_catalog', carrierServiceCatalogDocumentId(service))
  );

  await runTransaction(db, async (transaction) => {
    const snapshots = await Promise.all(masterRefs.map((reference) => transaction.get(reference)));
    snapshots.forEach((snapshot, index) => {
      const service = services[index];
      const existing = snapshot.exists() ? snapshot.data() : {};
      const previousIdentityStatus = existing.identityStatus === 'ambiguous' ? 'ambiguous' : 'identified';
      const discoveryStatus = previousIdentityStatus === 'ambiguous' || service.identityStatus === 'ambiguous'
        ? 'review_required'
        : 'discovered';
      const ambiguityReason = service.ambiguityReason ||
        (typeof existing.ambiguityReason === 'string' ? existing.ambiguityReason : undefined);

      transaction.set(masterRefs[index], {
        ...(snapshot.exists() ? {} : service),
        identityMethod: existing.identityMethod || service.identityMethod,
        identityStatus: previousIdentityStatus === 'ambiguous' || service.identityStatus === 'ambiguous'
          ? 'ambiguous'
          : 'identified',
        discoveryStatus,
        firstDiscoveredAt: retainedDate(existing.firstDiscoveredAt, discoveredAt, 'earliest'),
        lastSuccessfulDiscoveryAt: retainedDate(existing.lastSuccessfulDiscoveryAt, discoveredAt, 'latest'),
        discoveredRoutes: arrayUnion(route),
        updatedAt: serverTimestamp(),
        ...(ambiguityReason ? { ambiguityReason } : {}),
      }, { merge: true });
    });
  });

  for (let offset = 0; offset < services.length; offset += 450) {
    const batch = writeBatch(db);
    for (const service of services.slice(offset, offset + 450)) {
      const discoveryId = encodeURIComponent(JSON.stringify([searchId, serviceMarginKey(service)]));
      batch.set(doc(db, 'carrier_service_discoveries', discoveryId), {
        sourceSearchId: searchId,
        sourceUserId: record.userId,
        discoveredBy: record.userId,
        serviceKey: serviceMarginKey(service),
        providerId: service.providerId,
        carrierId: service.carrierId,
        serviceId: service.serviceId,
        route,
        discoveredAt,
        updatedAt: serverTimestamp(),
      }, { merge: true });
    }
    await batch.commit();
  }

  return services.length;
}

export async function backfillCarrierServiceMasterFromHistory(
  searches: Array<{ id: string; record: Omit<LiveQuoteSearchRecord, 'id'> }>,
): Promise<number> {
  if (!searches.length) return 0;

  const existingCatalog = await getDocs(collection(db, 'carrier_service_catalog'));
  const knownEntries = existingCatalog.docs.flatMap((serviceDoc) => {
    const service = carrierServiceCatalogItem(serviceDoc.data());
    return service ? [{ documentId: serviceDoc.id, service }] : [];
  });
  const knownServices = knownEntries.map((entry) => entry.service);
  const discoveredServices = extractCarrierServiceCatalog(searches.map(({ record }) => record));
  const reconciledServices = markAmbiguousCarrierServiceIdentities([
    ...knownServices,
    ...discoveredServices,
  ]);
  const reconciledByKey = new Map(reconciledServices.map((service) => [serviceMarginKey(service), service]));

  const reviewUpdates = knownEntries.flatMap((entry) => {
    const reconciled = reconciledByKey.get(serviceMarginKey(entry.service));
    return reconciled?.identityStatus === 'ambiguous'
      ? [{ ...entry, service: reconciled }]
      : [];
  });
  for (let offset = 0; offset < reviewUpdates.length; offset += 450) {
    const reviewChunk = reviewUpdates.slice(offset, offset + 450);
    await runTransaction(db, async (transaction) => {
      const references = reviewChunk.map((entry) =>
        doc(db, 'carrier_service_catalog', entry.documentId)
      );
      const snapshots = await Promise.all(references.map((reference) => transaction.get(reference)));
      snapshots.forEach((snapshot, index) => {
        if (!snapshot.exists()) return;
        const service = reviewChunk[index].service;
        transaction.set(references[index], {
          identityStatus: 'ambiguous',
          discoveryStatus: 'review_required',
          ambiguityReason: service.ambiguityReason,
          updatedAt: serverTimestamp(),
        }, { merge: true });
      });
    });
  }

  let discoveredCount = 0;
  const failures: string[] = [];

  for (let offset = 0; offset < searches.length; offset += 8) {
    const results = await Promise.allSettled(
      searches.slice(offset, offset + 8).map(({ id, record }) => {
        const observedServices = extractCarrierServiceCatalog([record]);
        const reconciled = observedServices.flatMap((service) => {
          const current = reconciledByKey.get(serviceMarginKey(service));
          return current ? [current] : [];
        });
        return syncCarrierServiceMasterFromSearch(id, record, auth.currentUser?.uid, reconciled);
      }),
    );
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        discoveredCount += result.value;
      } else {
        failures.push(searches[offset + index].id);
        console.error(
          `[Carrier Service Master] Failed to backfill saved Live Quote search ${searches[offset + index].id}:`,
          result.reason,
        );
      }
    });
  }

  if (failures.length) {
    throw new Error(`Failed to add carrier services from ${failures.length} saved search record(s).`);
  }
  return discoveredCount;
}

export function extractCarrierServicesFromSearchHistory(
  searches: Array<{ quotes?: LiveQuoteSearchRecord['quotes'] }>,
): CarrierServiceCatalogItem[] {
  return extractCarrierServiceCatalog(searches);
}
