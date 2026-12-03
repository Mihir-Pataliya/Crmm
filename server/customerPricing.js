function toRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function text(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  return '';
}

function firstText(source, keys) {
  for (const key of keys) {
    const value = text(source[key]);
    if (value) return value;
  }
  return '';
}

function quoteSource(quote) {
  const outer = toRecord(quote);
  return { ...outer, ...toRecord(outer.raw) };
}

export function serviceIdentity(quote) {
  const source = quoteSource(quote);
  const evidenceRaw = source.evidence;
  let evidence = toRecord(evidenceRaw);
  if (typeof evidenceRaw === 'string') {
    try {
      evidence = toRecord(JSON.parse(evidenceRaw));
    } catch {
      evidence = {};
    }
  }
  const carrierService = toRecord(
    source.CarrierService || source.carrierService ||
    evidence.CarrierService || evidence.carrierService,
  );
  const providerId = firstText(source, ['providerKey', 'providerId', 'portalId']) ||
    text(source.portal);
  const providerName = firstText(source, ['provider', 'providerName', 'portalName', 'companyName']) ||
    text(source.carrier);
  const rawCarrierName = firstText(carrierService, ['CarrierName', 'carrierName']) ||
    firstText(source, ['actualCarrierName', 'carrierName', 'CarrierName', 'carrier']) ||
    providerName;
  const rawServiceName = firstText(carrierService, ['CarrierServiceName', 'carrierServiceName']) ||
    firstText(source, ['serviceName', 'service', 'carrierServiceName', 'ServiceName']);
  const serviceName = rawServiceName || (text(source.service).toLocaleLowerCase() === 'standard'
    ? ''
    : text(source.serviceName || source.service));
  const carrierName = rawCarrierName.toLocaleLowerCase() === `${providerName} ${serviceName}`.toLocaleLowerCase()
    ? providerName
    : rawCarrierName;
  const carrierId = firstText(source, ['actualCarrierId', 'carrierId', 'CarrierId', 'CarrierID', 'carrierCode']) ||
    firstText(carrierService, ['CarrierId', 'CarrierID', 'carrierId', 'CarrierCode']) ||
    `name:${carrierName.toLocaleLowerCase().replace(/\s+/g, ' ')}`;
  const serviceId = firstText(source, [
    'actualServiceId', 'serviceId', 'ServiceId', 'ServiceID',
    'CarrierServiceId', 'CarrierServiceID', 'carrierServiceId',
    'carrier_service_id', 'serviceCode', 'service_code',
  ]) || firstText(carrierService, [
    'CarrierServiceId', 'CarrierServiceID', 'carrierServiceId',
    'ServiceId', 'ServiceID', 'ServiceCode',
  ]) || `name:${serviceName.toLocaleLowerCase().replace(/\s+/g, ' ')}`;

  if (!providerId || !providerName || !carrierName || !serviceName) return null;
  return { providerId, providerName, carrierId, carrierName, serviceId, serviceName };
}

export function isCustomerQuotePath(pathname) {
  return /^\/quote(?:\/[A-Za-z0-9_-]+)?$/i.test(pathname);
}

function namesReferToSameService(left, right) {
  const a = text(left).toLocaleLowerCase().replace(/\s+/g, ' ');
  const b = text(right).toLocaleLowerCase().replace(/\s+/g, ' ');
  return a === b || a.endsWith(` ${b}`) || b.endsWith(` ${a}`);
}

function serviceNamesOverlap(left, right) {
  return [
    left.serviceName,
    `${text(left.carrierName)} ${text(left.serviceName)}`,
  ].some((leftName) => [
    right.serviceName,
    `${text(right.carrierName)} ${text(right.serviceName)}`,
  ].some((rightName) => namesReferToSameService(leftName, rightName)));
}

export function matchesMargin(identity, margins, catalog) {
  const services = Object.entries(toRecord(margins)).flatMap(([providerId, providerServices]) =>
    Object.values(toRecord(providerServices)).map((service) => ({
      ...toRecord(service),
      resolvedProviderId: text(toRecord(service).providerId) || providerId,
      legacyIdentity: typeof toRecord(service).providerId !== 'string',
    })),
  );
  const exact = services.filter((saved) =>
    saved.resolvedProviderId === identity.providerId &&
    text(saved.carrierId) === identity.carrierId &&
    text(saved.serviceId) === identity.serviceId &&
    Number.isFinite(saved.marginPercentage) &&
    saved.marginPercentage >= 0,
  );
  if (exact.length === 1) return exact[0].marginPercentage;

  const currentMatches = catalog.filter((candidate) =>
    candidate.providerId === identity.providerId &&
    serviceNamesOverlap(candidate, identity),
  );
  if (
    currentMatches.length !== 1 ||
    currentMatches[0].carrierId !== identity.carrierId ||
    currentMatches[0].serviceId !== identity.serviceId
  ) return null;

  const compatible = services.filter((saved) =>
    saved.legacyIdentity &&
    saved.resolvedProviderId === identity.providerId &&
    text(saved.carrierName).toLocaleLowerCase() === identity.carrierName.toLocaleLowerCase() &&
    serviceNamesOverlap(saved, identity) &&
    Number.isFinite(saved.marginPercentage) &&
    saved.marginPercentage >= 0,
  );
  return compatible.length === 1 ? compatible[0].marginPercentage : null;
}

export function customerMarginSummaries(margins) {
  return Object.values(toRecord(margins)).flatMap((providerServices) =>
    Object.values(toRecord(providerServices)).flatMap((service) => {
      const saved = toRecord(service);
      const carrierName = firstText(saved, ['actualCarrierName', 'carrierName']);
      const serviceName = text(saved.serviceName);
      const marginPercentage = saved.marginPercentage;
      if (
        !carrierName ||
        !serviceName ||
        typeof marginPercentage !== 'number' ||
        !Number.isFinite(marginPercentage) ||
        marginPercentage < 0
      ) return [];
      return [{ carrierName, serviceName, marginPercentage }];
    }),
  );
}

function numericValue(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === 'string') {
    const parsed = Number(value.replace(/[^0-9.-]/g, ''));
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

function firstNumber(quote, keys) {
  for (const key of keys) {
    const value = numericValue(quote[key]);
    if (value !== null) return value;
  }
  return null;
}

export function carrierPrices(quote) {
  const source = quoteSource(quote);
  return {
    priceEx: firstNumber(source, ['priceEx', 'price_ex', 'exGst', 'totalExGst', 'cost']),
    priceInc: firstNumber(source, ['priceInc', 'price_inc', 'incGst', 'totalIncGst', 'TotalPrice']),
  };
}

export function sellingPrice(price, marginPercentage) {
  if (price === null) return null;
  const result = Math.round((price * (1 + marginPercentage / 100) + Number.EPSILON) * 100) / 100;
  return Number.isFinite(result) ? result : null;
}

export function priceCustomerQuote(quote, margins, catalog, identity = serviceIdentity(quote)) {
  const { priceEx: originalPriceEx, priceInc: originalPriceInc } = carrierPrices(quote);
  if (originalPriceEx === null && originalPriceInc === null) return null;

  const marginPercentage = identity ? matchesMargin(identity, margins, catalog) : null;
  const finalPriceEx = marginPercentage === null ? null : sellingPrice(originalPriceEx, marginPercentage);
  const finalPriceInc = marginPercentage === null ? null : sellingPrice(originalPriceInc, marginPercentage);

  return {
    identity,
    originalPriceEx,
    originalPriceInc,
    marginPercentage,
    finalPriceEx,
    finalPriceInc,
    priceAvailable: finalPriceEx !== null || finalPriceInc !== null,
  };
}

export function safeQuoteResponse(response, key, quotes) {
  if (Array.isArray(response)) return quotes;
  const root = toRecord(response);
  const sourceGroup = toRecord(root.portalGroup);
  if (Object.keys(sourceGroup).length) {
    const portalGroup = {};
    for (const field of ['key', 'label', 'title', 'accent']) {
      const value = text(sourceGroup[field]);
      if (value) portalGroup[field] = value.slice(0, 160);
    }
    portalGroup.status = quotes.length ? 'success' : 'no_quote';
    portalGroup.message = quotes.length ? '' : 'No carrier quote was returned for this shipment.';
    portalGroup.quotes = quotes;
    return { success: true, ok: quotes.length > 0, portalGroup, quotes };
  }
  if (key) return { success: true, [key]: quotes };
  return { success: true, quotes };
}
