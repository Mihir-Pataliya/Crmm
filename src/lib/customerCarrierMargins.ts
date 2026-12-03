import type { SearchHistoryQuoteSnapshot } from '../services/liveQuoteSearchHistory';

export interface CarrierServiceCatalogItem {
  providerId: string;
  providerName: string;
  carrierId: string;
  carrierName: string;
  serviceId: string;
  serviceName: string;
  identityMethod: 'upstream_ids' | 'name_composite' | 'legacy_name_composite';
  identityStatus: 'identified' | 'ambiguous';
  ambiguityReason?: string;
  legacyIdentity?: boolean;
}

export interface SavedCarrierServiceMargin extends CarrierServiceCatalogItem {
  marginPercentage: number;
  legacyStorageKey?: string;
}

export type SavedCarrierMargins = Record<string, Record<string, SavedCarrierServiceMargin>>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  return '';
}

function firstText(source: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = text(source[key]);
    if (value) return value;
  }
  return '';
}

function stableNameKey(value: string): string {
  return `name:${value.trim().toLocaleLowerCase().replace(/\s+/g, ' ')}`;
}

function evidenceRecord(raw: Record<string, unknown>): Record<string, unknown> {
  const evidence = raw.evidence;
  if (typeof evidence === 'string') {
    try {
      return record(JSON.parse(evidence));
    } catch {
      return {};
    }
  }
  return record(evidence);
}

function serviceRecord(raw: Record<string, unknown>, evidence: Record<string, unknown>): Record<string, unknown> {
  return record(
    raw.CarrierService ??
    raw.carrierService ??
    evidence.CarrierService ??
    evidence.carrierService
  );
}

function serviceFromQuote(quote: SearchHistoryQuoteSnapshot): CarrierServiceCatalogItem | null {
  const raw = record(quote.raw);
  const evidence = evidenceRecord(raw);
  const carrierService = serviceRecord(raw, evidence);
  const nestedCarrierName = firstText(carrierService, 'CarrierName', 'carrierName');
  const nestedServiceName = firstText(carrierService, 'CarrierServiceName', 'carrierServiceName');
  const providerId = firstText(raw, 'providerKey', 'providerId', 'portalId') || quote.portal;
  const providerName = firstText(raw, 'provider', 'providerName', 'portalName', 'companyName') || quote.carrier;
  const rawCarrierName = nestedCarrierName ||
    firstText(raw, 'actualCarrierName', 'carrierName', 'CarrierName', 'carrier') ||
    providerName;
  const rawServiceName = firstText(raw, 'serviceName', 'service', 'carrierServiceName', 'ServiceName');
  const serviceName = nestedServiceName || rawServiceName ||
    (quote.service.toLocaleLowerCase() === 'standard' ? '' : quote.service);
  const carrierName = rawCarrierName.toLocaleLowerCase() === `${providerName} ${serviceName}`.toLocaleLowerCase()
    ? providerName
    : rawCarrierName;

  if (!providerId || !providerName || !carrierName || !serviceName) return null;

  const upstreamCarrierId = firstText(raw, 'actualCarrierId', 'carrierId', 'CarrierId', 'CarrierID', 'carrierCode') ||
    firstText(carrierService, 'CarrierId', 'CarrierID', 'carrierId', 'CarrierCode');
  const upstreamServiceId = firstText(raw, 'actualServiceId', 'serviceId', 'ServiceId', 'ServiceID', 'CarrierServiceId', 'CarrierServiceID', 'carrierServiceId', 'carrier_service_id', 'serviceCode', 'service_code') ||
    firstText(carrierService, 'CarrierServiceId', 'CarrierServiceID', 'carrierServiceId', 'ServiceId', 'ServiceID', 'ServiceCode');
  const carrierId = upstreamCarrierId || stableNameKey(carrierName);
  const serviceId = upstreamServiceId || stableNameKey(serviceName);

  return {
    providerId,
    providerName,
    carrierId,
    carrierName,
    serviceId,
    serviceName,
    identityMethod: upstreamCarrierId && upstreamServiceId ? 'upstream_ids' : 'name_composite',
    identityStatus: 'identified',
  };
}

export function extractCarrierServiceCatalog(
  searches: Array<{ quotes?: SearchHistoryQuoteSnapshot[] }>,
): CarrierServiceCatalogItem[] {
  const observations: CarrierServiceCatalogItem[] = [];
  for (const search of searches) {
    for (const quote of search.quotes || []) {
      const service = serviceFromQuote(quote);
      if (service) observations.push(service);
    }
  }

  const services = new Map<string, CarrierServiceCatalogItem>();
  for (const service of observations) {
    const key = serviceMarginKey(service);
    const existing = services.get(key);
    services.set(key, existing?.identityStatus === 'ambiguous' ? existing : service);
  }

  return markAmbiguousCarrierServiceIdentities(Array.from(services.values())).sort((a, b) =>
    a.providerName.localeCompare(b.providerName) ||
    a.carrierName.localeCompare(b.carrierName) ||
    a.serviceName.localeCompare(b.serviceName)
  );
}

export function markAmbiguousCarrierServiceIdentities(
  services: CarrierServiceCatalogItem[],
): CarrierServiceCatalogItem[] {
  const sameNamedServices = new Map<string, CarrierServiceCatalogItem[]>();
  for (const service of services) {
    const nameKey = JSON.stringify([
      service.providerId,
      service.carrierName.trim().toLocaleLowerCase(),
      service.serviceName.trim().toLocaleLowerCase(),
    ]);
    sameNamedServices.set(nameKey, [...(sameNamedServices.get(nameKey) || []), service]);
  }

  const ambiguousKeys = new Set<string>();
  for (const matches of sameNamedServices.values()) {
    if (new Set(matches.map(serviceMarginKey)).size < 2) continue;
    for (const service of matches) ambiguousKeys.add(serviceMarginKey(service));
  }

  return services.map((service) => ambiguousKeys.has(serviceMarginKey(service))
    ? {
        ...service,
        identityStatus: 'ambiguous',
        ambiguityReason: 'Multiple records share provider, carrier, and service names but have different or missing upstream IDs.',
      }
    : service);
}

export function carrierServiceCatalogItem(value: unknown): CarrierServiceCatalogItem | null {
  const data = record(value);
  const providerId = text(data.providerId) || text(data.carrierId);
  const providerName = text(data.providerName) || text(data.carrierName);
  const carrierName = text(data.carrierName) || providerName;
  const serviceId = text(data.serviceId);
  const serviceName = text(data.serviceName);
  if (!providerId || !providerName || !carrierName || !serviceId || !serviceName) return null;

  const isLegacy = typeof data.providerId !== 'string';
  const carrierId = text(data.carrierId) || stableNameKey(carrierName);
  return {
    providerId,
    providerName,
    carrierId,
    carrierName,
    serviceId,
    serviceName,
    identityMethod: isLegacy
      ? 'legacy_name_composite'
      : data.identityMethod === 'upstream_ids'
        ? 'upstream_ids'
        : 'name_composite',
    identityStatus: data.identityStatus === 'ambiguous' ? 'ambiguous' : 'identified',
    ...(typeof data.ambiguityReason === 'string' ? { ambiguityReason: data.ambiguityReason } : {}),
    ...(isLegacy ? { legacyIdentity: true } : {}),
  };
}

export function parseSavedCarrierMargins(value: unknown): SavedCarrierMargins {
  const saved: SavedCarrierMargins = {};
  for (const [providerKey, rawServices] of Object.entries(record(value))) {
    const services: Record<string, SavedCarrierServiceMargin> = {};
    for (const [storageKey, rawMargin] of Object.entries(record(rawServices))) {
      const data = record(rawMargin);
      const marginPercentage = data.marginPercentage;
      if (typeof marginPercentage !== 'number' || !Number.isFinite(marginPercentage) || marginPercentage < 0) continue;

      const legacyIdentity = typeof data.providerId !== 'string';
      const providerId = text(data.providerId) || providerKey;
      const providerName = text(data.providerName) || text(data.carrierName);
      const carrierName = text(data.actualCarrierName) || text(data.carrierName) || providerName;
      const serviceId = text(data.serviceId);
      const serviceName = text(data.serviceName);
      if (!providerId || !providerName || !carrierName || !serviceId || !serviceName) continue;

      services[storageKey] = {
        providerId,
        providerName,
        carrierId: legacyIdentity
          ? stableNameKey(carrierName)
          : text(data.carrierId),
        carrierName,
        serviceId,
        serviceName,
        identityMethod: legacyIdentity
          ? 'legacy_name_composite'
          : data.identityMethod === 'upstream_ids'
            ? 'upstream_ids'
            : 'name_composite',
        identityStatus: data.identityStatus === 'ambiguous' ? 'ambiguous' : 'identified',
        ...(typeof data.ambiguityReason === 'string' ? { ambiguityReason: data.ambiguityReason } : {}),
        marginPercentage,
        ...(legacyIdentity ? { legacyIdentity: true, legacyStorageKey: storageKey } : {}),
      };
    }
    if (Object.keys(services).length) saved[providerKey] = services;
  }
  return saved;
}

export function flattenSavedCarrierMargins(
  services: SavedCarrierMargins,
): SavedCarrierServiceMargin[] {
  return Object.values(services).flatMap((carrierServices) => Object.values(carrierServices));
}

export function serviceMarginKey(service: CarrierServiceCatalogItem): string {
  return JSON.stringify([service.providerId, service.carrierId, service.serviceId]);
}

export function carrierServiceCatalogDocumentId(service: CarrierServiceCatalogItem): string {
  return encodeURIComponent(serviceMarginKey(service));
}

export function displayCarrierServiceName(service: CarrierServiceCatalogItem): string {
  return service.carrierName.toLocaleLowerCase() === service.providerName.toLocaleLowerCase()
    ? service.serviceName
    : `${service.carrierName} ${service.serviceName}`;
}

function comparableNames(service: CarrierServiceCatalogItem): Set<string> {
  return new Set([
    service.serviceName,
    displayCarrierServiceName(service),
  ].map((name) => name.trim().toLocaleLowerCase().replace(/\s+/g, ' ')));
}

function namesReferToSameService(left: string, right: string): boolean {
  return left === right || left.endsWith(` ${right}`) || right.endsWith(` ${left}`);
}

function serviceNamesOverlap(
  left: CarrierServiceCatalogItem,
  right: CarrierServiceCatalogItem,
): boolean {
  if (left.providerId !== right.providerId) return false;
  const leftNames = comparableNames(left);
  return Array.from(comparableNames(right)).some((name) =>
    Array.from(leftNames).some((leftName) => namesReferToSameService(leftName, name))
  );
}

function legacyServiceMatches(
  legacy: CarrierServiceCatalogItem,
  current: CarrierServiceCatalogItem,
): boolean {
  return Boolean(legacy.legacyIdentity && serviceNamesOverlap(legacy, current));
}

function matchingLegacyMargins(
  service: CarrierServiceCatalogItem,
  margins: SavedCarrierMargins,
  catalog: CarrierServiceCatalogItem[],
): SavedCarrierServiceMargin[] {
  const matchingServices = catalog.filter((candidate) =>
    !candidate.legacyIdentity && serviceNamesOverlap(service, candidate)
  );
  if (
    matchingServices.length !== 1 ||
    serviceMarginKey(matchingServices[0]) !== serviceMarginKey(service)
  ) return [];

  return flattenSavedCarrierMargins(margins).filter((saved) =>
    legacyServiceMatches(saved, service)
  );
}

export function findSavedServiceMargin(
  service: CarrierServiceCatalogItem,
  margins: SavedCarrierMargins,
  catalog: CarrierServiceCatalogItem[] = [service],
): SavedCarrierServiceMargin | undefined {
  const exact = margins[service.providerId]?.[serviceMarginKey(service)];
  if (exact) return exact;
  const legacyMatches = matchingLegacyMargins(service, margins, catalog);
  return legacyMatches.length === 1 ? legacyMatches[0] : undefined;
}

export function findLegacyServiceMargin(
  service: CarrierServiceCatalogItem,
  margins: SavedCarrierMargins,
  catalog: CarrierServiceCatalogItem[] = [service],
): SavedCarrierServiceMargin | undefined {
  const matches = matchingLegacyMargins(service, margins, catalog);
  return matches.length === 1 ? matches[0] : undefined;
}

function sameLegacyService(
  legacy: CarrierServiceCatalogItem,
  current: CarrierServiceCatalogItem,
): boolean {
  return legacyServiceMatches(legacy, current);
}

export function mergeCarrierServiceCatalog(
  entries: CarrierServiceCatalogItem[],
): CarrierServiceCatalogItem[] {
  const unique = new Map<string, CarrierServiceCatalogItem>();
  for (const entry of entries) {
    const key = serviceMarginKey(entry);
    if (!unique.has(key)) unique.set(key, entry);
  }

  const services = Array.from(unique.values());
  const currentServices = services.filter((service) => !service.legacyIdentity);
  return services.filter((service) => {
    if (!service.legacyIdentity) return true;
    const matches = currentServices.filter((candidate) => sameLegacyService(service, candidate));
    return matches.length !== 1;
  });
}

export interface CustomerQuotePriceSnapshot extends CarrierServiceCatalogItem {
  originalCarrierPrice: number;
  marginPercentage: number;
  finalSellingPrice: number;
}

export function createCustomerQuotePriceSnapshot(
  service: CarrierServiceCatalogItem,
  originalCarrierPrice: number,
  marginPercentage: number | null | undefined,
): CustomerQuotePriceSnapshot | null {
  if (
    !Number.isFinite(originalCarrierPrice) ||
    originalCarrierPrice < 0 ||
    marginPercentage === null ||
    marginPercentage === undefined ||
    !Number.isFinite(marginPercentage) ||
    marginPercentage < 0
  ) return null;

  const finalSellingPrice = Math.round(
    (originalCarrierPrice * (1 + marginPercentage / 100) + Number.EPSILON) * 100
  ) / 100;

  return {
    ...service,
    originalCarrierPrice,
    marginPercentage,
    finalSellingPrice,
  };
}
