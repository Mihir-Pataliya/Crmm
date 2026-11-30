import {
  OneWorldBookingError,
  getOneWorldMockResponseError,
  isSuccessfulOneWorldBookingResponse
} from './oneWorldBooking.js';

function safeText(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function safeHttpsUrl(value) {
  const raw = safeText(value);
  if (!raw) return '';
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
}

function safeNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function mapCountryCode(country) {
  const raw = safeText(country);
  if (!raw) return '';
  const upper = raw.toUpperCase();
  if (upper.length === 2) return upper;
  const map = {
    AUSTRALIA: 'AU',
    'NEW ZEALAND': 'NZ',
    'UNITED STATES': 'US',
    USA: 'US',
    'UNITED KINGDOM': 'GB',
    UK: 'GB'
  };
  return map[upper] || '';
}

// TODO: Verify DangerousGoods, DeliverySignatureType and NotificationReceiver enums against OWC Swagger.
const OWC_BOOKING_ENUMS = Object.freeze({
  dangerousGoods: Object.freeze({ none: 'None', declared: 'DangerousGoods' }),
  signature: Object.freeze({ notRequired: 'NotRequired' }),
  notification: Object.freeze({ none: 'None' })
});

function stripEmptyValues(value) {
  if (value === null || value === undefined || value === '') return undefined;
  if (Array.isArray(value)) {
    const items = value.map(stripEmptyValues).filter((item) => item !== undefined);
    return items.length ? items : undefined;
  }
  if (value && typeof value === 'object') {
    const result = {};
    for (const [key, nestedValue] of Object.entries(value)) {
      const cleanValue = stripEmptyValues(nestedValue);
      if (cleanValue !== undefined) result[key] = cleanValue;
    }
    return Object.keys(result).length ? result : undefined;
  }
  return value;
}

function booleanValue(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === 'yes' || normalized === '1') return true;
    if (normalized === 'false' || normalized === 'no' || normalized === '0') return false;
  }
  return null;
}

function numericValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return undefined;
}

function normalizeOwcDate(value) {
  const raw = safeText(value);
  const isoDate = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDate) return `${isoDate[3]}/${isoDate[2]}/${isoDate[1]}`;
  const isoDateTime = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?$/);
  if (isoDateTime) return `${isoDateTime[3]}/${isoDateTime[2]}/${isoDateTime[1]} ${isoDateTime[4]}`;
  return raw;
}

function normalizeOwcDateTime(value) {
  const raw = safeText(value);
  const isoDateTime = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?$/);
  if (isoDateTime) return `${isoDateTime[3]}/${isoDateTime[2]}/${isoDateTime[1]} ${isoDateTime[4]}`;
  return raw;
}

function normalizeAustralianPhone(value, location, field, warnings) {
  const phone = safeText(value);
  if (!phone) return phone;
  if (mapCountryCode(location.country) !== 'AU') {
    warnings.push({
      field,
      message: `${field} is not an Australian number; the original value was retained.`
    });
    return phone;
  }

  const compact = phone.replace(/[\s().-]/g, '');
  const localMatch = compact.match(/^0([2378]\d{8}|4\d{8})$/);
  const internationalMatch = compact.match(/^\+61([2378]\d{8}|4\d{8})$/);
  if (localMatch) return `+61${localMatch[1]}`;
  if (internationalMatch) return `+61${internationalMatch[1]}`;

  warnings.push({
    field,
    message: `${field} is not a recognized Australian phone format; the original value was retained.`
  });
  return phone;
}

function buildAddressPayload(location = {}) {
  return {
    CountryCode: mapCountryCode(location.country),
    Postcode: safeText(location.postcode),
    City: safeText(location.suburb),
    Province: safeText(location.state),
    AddressType: safeText(location.addressType),
    TailLiftRequired: typeof location.tailLift === 'boolean' ? location.tailLift : undefined,
    AddressLine1: safeText(location.address),
    AddressLine2: safeText(location.address2),
    AddressLine3: safeText(location.address3)
  };
}

function buildPersonPayload(location = {}, field, warnings) {
  return {
    FirstName: safeText(location.firstName),
    LastName: safeText(location.lastName),
    EmailAddress: safeText(location.email),
    PhoneNumber: normalizeAustralianPhone(location.phone, location, `${field}.PhoneNumber`, warnings)
  };
}

function buildCommercialInvoicePayload(draft) {
  const form = draft.bookingForm || {};
  const included = safeText(form.commercialInvoiceIncluded).toLowerCase() === 'yes' ||
    (draft.commercialInvoice && typeof draft.commercialInvoice === 'object');
  if (!included) return undefined;

  const invoice = {};
  const reasonForExport = safeText(form.reasonForExport);
  const importerTaxId = safeText(form.importerTaxId);
  if (reasonForExport) invoice.ReasonForExport = reasonForExport;
  if (importerTaxId) invoice.ImporterTaxId = importerTaxId;
  const countryOfOriginCode = mapCountryCode(form.countryOfOrigin);
  const hsTariffCode = safeText(form.hsTariffCode);

  const lines = Array.isArray(form.invoiceItems)
    ? form.invoiceItems
    : typeof form.invoiceItems === 'string'
      ? form.invoiceItems.split(/\r?\n/)
      : [];
  const invoiceItems = lines
    .map((line) => safeText(line))
    .filter(Boolean)
    .map((description) => {
      const item = { Description: description };
      if (countryOfOriginCode) item.CountryOfOriginCode = countryOfOriginCode;
      if (hsTariffCode) item.HsTariffCode = hsTariffCode;
      return item;
    });
  if (invoiceItems.length) invoice.Items = invoiceItems;
  return Object.keys(invoice).length ? invoice : undefined;
}

const OWC_SOURCE_PATHS = Object.freeze([
  ['customerRef', 'CustomerRef'],
  ['carrierServiceId', 'CarrierServiceId'],
  ['pickup.company', 'FromCompany'],
  ['pickup.country', 'FromAddress.CountryCode'],
  ['pickup.postcode', 'FromAddress.Postcode'],
  ['pickup.suburb', 'FromAddress.City'],
  ['pickup.state', 'FromAddress.Province'],
  ['pickup.addressType', 'FromAddress.AddressType'],
  ['pickup.tailLift', 'FromAddress.TailLiftRequired'],
  ['pickup.address', 'FromAddress.AddressLine1'],
  ['pickup.address2', 'FromAddress.AddressLine2'],
  ['pickup.address3', 'FromAddress.AddressLine3'],
  ['pickup.firstName', 'FromPerson.FirstName'],
  ['pickup.lastName', 'FromPerson.LastName'],
  ['pickup.email', 'FromPerson.EmailAddress'],
  ['pickup.phone', 'FromPerson.PhoneNumber'],
  ['pickup.instructions', 'FromInstructions'],
  ['pickup.depot', 'FromAirSeaDepotDetails'],
  ['pickup.contact', 'FromPerson.FirstName'],
  ['delivery.company', 'ToCompany'],
  ['delivery.country', 'ToAddress.CountryCode'],
  ['delivery.postcode', 'ToAddress.Postcode'],
  ['delivery.suburb', 'ToAddress.City'],
  ['delivery.state', 'ToAddress.Province'],
  ['delivery.addressType', 'ToAddress.AddressType'],
  ['delivery.tailLift', 'ToAddress.TailLiftRequired'],
  ['delivery.address', 'ToAddress.AddressLine1'],
  ['delivery.address2', 'ToAddress.AddressLine2'],
  ['delivery.address3', 'ToAddress.AddressLine3'],
  ['delivery.firstName', 'ToPerson.FirstName'],
  ['delivery.lastName', 'ToPerson.LastName'],
  ['delivery.email', 'ToPerson.EmailAddress'],
  ['delivery.phone', 'ToPerson.PhoneNumber'],
  ['delivery.instructions', 'ToInstructions'],
  ['delivery.depot', 'ToAirSeaDepotDetails'],
  ['delivery.contact', 'ToPerson.FirstName'],
  ['collectionFromTime', 'CollectionFromTime'],
  ['collectionTimeWindow', 'CollectionUntilTime'],
  ['description', 'Description'],
  ['bookingPackageType', 'BookingPackageType'],
  ['dangerousGoods', 'DangerousGoods'],
  ['dangerousGoodsDetails', 'Items.OtherDgContents'],
  ['warranty', 'Warranty'],
  ['currency', 'DeclaredCurrency'],
  ['declaredValue', 'DeclaredValue'],
  ['allDuties', 'AllDuties'],
  ['stackable', 'NonstackableItems'],
  ['items', 'Items'],
  ['carbonNeutral', 'CarbonNeutral'],
  ['signature', 'DeliverySignatureType'],
  ['notifications', 'NotificationReceiver'],
  ['deliveryDate', 'DeliveryDate'],
  ['incoterms', 'Incoterms'],
  ['paperless', 'Paperless'],
  ['commercialInvoice', 'CommercialInvoice'],
  ['receiverEori', 'ReceiverEori'],
  ['bookingForm.commercialInvoiceIncluded', 'CommercialInvoice'],
  ['bookingForm.reasonForExport', 'CommercialInvoice.ReasonForExport'],
  ['bookingForm.importerTaxId', 'CommercialInvoice.ImporterTaxId'],
  ['bookingForm.invoiceItems', 'CommercialInvoice.Items.Description'],
  ['bookingForm.countryOfOrigin', 'CommercialInvoice.Items.CountryOfOriginCode'],
  ['bookingForm.hsTariffCode', 'CommercialInvoice.Items.HsTariffCode'],
  ['bookingForm.removeCommercialInvoice', 'RemoveCommercialInvoice'],
  ['bookingForm.airSeaDepot', 'FromAirSeaDepotDetails'],
  ['bookingForm.receiverEori', 'ReceiverEori'],
  ['bookingForm.bookingPackageType', 'BookingPackageType'],
  ['bookingForm.lithiumBatteries', 'Items.LithiumBatteries'],
  ['bookingForm.notificationReceiver', 'NotificationReceiver'],
  ['bookingForm.deliverySignatureType', 'DeliverySignatureType']
]);

function readPath(value, path) {
  return path.split('.').reduce((current, key) => {
    if (Array.isArray(current)) {
      return current.map((item) => item && item[key]).filter((item) =>
        item !== undefined && item !== null && item !== ''
      );
    }
    return current && current[key];
  }, value);
}

function hasValue(value) {
  return Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== '';
}

function getUnmappedSourceFields(draft, payload) {
  return OWC_SOURCE_PATHS
    .filter(([sourcePath, payloadPath]) => {
      const sourceValue = readPath(draft, sourcePath);
      const payloadValue = readPath(payload, payloadPath);
      return hasValue(sourceValue) && !hasValue(payloadValue);
    })
    .map(([sourcePath]) => sourcePath);
}

export function getOneWorldBookingModeStatus(isProductionEnv = false) {
  const rawMode = safeText(process.env.ONEWORLD_BOOKING_MODE).toLowerCase();
  const isProduction = Boolean(isProductionEnv);
  const mode = rawMode === 'real' ? 'real' : 'mock';
  const credentialsConfigured = Boolean(
    safeText(process.env.ONEWORLD_API_KEY || process.env.OWC_API_KEY)
  );
  return { mode, credentialsConfigured, isProduction };
}

function getOneWorldApiModeError() {
  if (getOneWorldBookingModeStatus().mode === 'real') return null;
  return new OneWorldBookingError(
    'One World carrier API requests are disabled while ONEWORLD_BOOKING_MODE=mock.',
    503,
    'ONEWORLD_API_DISABLED_IN_MOCK_MODE'
  );
}

export function assertOneWorldApiRequestsEnabled() {
  const error = getOneWorldApiModeError();
  if (error) throw error;
}

export function requireOneWorldApiMode(req, res, next) {
  const error = getOneWorldApiModeError();
  if (error) {
    return res.status(error.statusCode).json({ error: error.message, code: error.code });
  }
  return next();
}

function isOneWorldApiUrl(input) {
  const requestUrl = typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.href
      : typeof input?.url === 'string'
        ? input.url
        : '';
  if (!requestUrl) return false;

  let hostname;
  try {
    hostname = new URL(requestUrl).hostname.toLowerCase();
  } catch {
    return false;
  }

  if (hostname === 'oneworldcourier.com.au' || hostname.endsWith('.oneworldcourier.com.au')) {
    return true;
  }

  for (const configuredUrl of [
    process.env.ONEWORLD_API_BASE_URL,
    process.env.ONEWORLD_API_URL
  ]) {
    if (!safeText(configuredUrl)) continue;
    try {
      if (new URL(configuredUrl).hostname.toLowerCase() === hostname) return true;
    } catch {
      continue;
    }
  }

  return false;
}

function isOneWorldQuoteApiRequest(input, init) {
  const requestUrl = typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.href
      : typeof input?.url === 'string'
        ? input.url
        : '';
  if (!requestUrl) return false;

  try {
    const url = new URL(requestUrl);
    const method = safeText(init?.method || input?.method || 'GET').toUpperCase();
    return method === 'POST' && url.pathname.toLowerCase() === '/api/v2.1/quote';
  } catch {
    return false;
  }
}

const oneWorldFetchGuard = Symbol.for('crm.oneWorldFetchGuard');

export function installOneWorldFetchGuard() {
  const currentFetch = globalThis.fetch;
  if (typeof currentFetch !== 'function' || currentFetch[oneWorldFetchGuard]) return;

  const guardedFetch = function guardedOneWorldFetch(input, ...init) {
    if (isOneWorldApiUrl(input) && !isOneWorldQuoteApiRequest(input, init[0])) {
      assertOneWorldApiRequestsEnabled();
    }
    return Reflect.apply(currentFetch, this, [input, ...init]);
  };
  Object.defineProperty(guardedFetch, oneWorldFetchGuard, { value: true });
  globalThis.fetch = guardedFetch;
}

export function getOneWorldApiConfig() {
  assertOneWorldApiRequestsEnabled();
  const apiKey = safeText(process.env.ONEWORLD_API_KEY || process.env.OWC_API_KEY);
  if (!apiKey) {
    throw new OneWorldBookingError(
      'One World API key is not configured on the server.',
      503,
      'ONEWORLD_API_KEY_MISSING'
    );
  }

  const rawBaseUrl = safeText(
    process.env.ONEWORLD_API_BASE_URL ||
    process.env.ONEWORLD_API_URL ||
    'https://api.oneworldcourier.com.au'
  );

  let baseUrl = 'https://api.oneworldcourier.com.au';
  try {
    baseUrl = new URL(rawBaseUrl).origin;
  } catch {
    baseUrl = rawBaseUrl.replace(/\/+$/, '');
  }

  return {
    apiKey,
    baseUrl,
    bookingUrl: `${baseUrl}/api/v2.2/booking`,
    documentsUrl: `${baseUrl}/api/v2.2/booking/AllDocuments`
  };
}

/**
 * @param {Record<string, unknown> & {
 *   pickup?: Record<string, unknown>,
 *   delivery?: Record<string, unknown>,
 *   items?: Array<Record<string, unknown>>,
 *   bookingForm?: Record<string, unknown>
 * }} draft
 * @returns {{ payload: Record<string, unknown>, warnings: Array<{field: string, message: string}>, unmappedSourceFields: string[] }}
 */
export function buildOwcBooking(draft = {}) {
  const items = Array.isArray(draft.items) ? draft.items : [];
  const form = draft.bookingForm || {};
  const rawServiceId = safeText(draft.carrierServiceId);
  const numericServiceId = Number(rawServiceId);
  const carrierServiceId = rawServiceId && Number.isFinite(numericServiceId)
    ? numericServiceId
    : rawServiceId;
  const warnings = [];
  const pickup = draft.pickup || {};
  const delivery = draft.delivery || {};
  const pickupCountryCode = mapCountryCode(pickup.country);
  const deliveryCountryCode = mapCountryCode(delivery.country);
  const isDomestic = pickupCountryCode === 'AU' && deliveryCountryCode === 'AU';
  const dangerousGoods = booleanValue(draft.dangerousGoods);
  const signatureType = safeText(form.deliverySignatureType);
  const notificationReceiver = safeText(form.notificationReceiver);
  const deliverySignatureType = signatureType && signatureType !== 'None'
    ? signatureType
    : booleanValue(draft.signature) === false || signatureType === 'None'
      ? OWC_BOOKING_ENUMS.signature.notRequired
      : undefined;
  const normalizedItems = items.map((item) => ({
    PackageType: safeText(item?.type),
    Quantity: numericValue(item?.quantity),
    // TODO: Confirm with OWC whether Items[].Weight is per package or per line.
    Weight: numericValue(item?.weight),
    Length: numericValue(item?.length),
    Width: numericValue(item?.width),
    Height: numericValue(item?.height),
    BookingItemOptions: Array.isArray(item?.options) ? item.options : undefined,
    LithiumBatteries: dangerousGoods === true ? safeText(form.lithiumBatteries) : undefined,
    OtherDgContents: dangerousGoods === true ? safeText(draft.dangerousGoodsDetails) : undefined
  }));
  const warranty = numericValue(draft.warranty);
  const declaredValue = numericValue(draft.declaredValue);
  const payload = stripEmptyValues({
    CustomerRef: safeText(draft.customerRef),
    FromCompany: safeText(pickup.company),
    FromAddress: buildAddressPayload(pickup),
    FromPerson: buildPersonPayload(pickup, 'FromPerson', warnings),
    FromInstructions: safeText(pickup.instructions),
    ToCompany: safeText(delivery.company),
    ToAddress: buildAddressPayload(delivery),
    ToPerson: buildPersonPayload(delivery, 'ToPerson', warnings),
    ToInstructions: safeText(delivery.instructions),
    CollectionFromTime: normalizeOwcDateTime(draft.collectionFromTime),
    CollectionUntilTime: normalizeOwcDateTime(draft.collectionTimeWindow),
    Description: safeText(draft.description),
    BookingPackageType: safeText(draft.bookingPackageType || form.bookingPackageType),
    DangerousGoods: dangerousGoods === null
      ? undefined
      : dangerousGoods
        ? OWC_BOOKING_ENUMS.dangerousGoods.declared
        : OWC_BOOKING_ENUMS.dangerousGoods.none,
    Warranty: warranty === undefined ? undefined : Math.round(warranty * 100) / 100,
    DeclaredCurrency: safeText(draft.currency),
    DeclaredValue: Number.isFinite(declaredValue) ? declaredValue : undefined,
    AllDuties: booleanValue(draft.allDuties),
    CarrierServiceId: carrierServiceId === '' ? undefined : carrierServiceId,
    NonstackableItems: typeof booleanValue(draft.stackable) === 'boolean'
      ? !booleanValue(draft.stackable)
      : undefined,
    MeasurementUnitsSet: 'KgCm',
    Items: normalizedItems,
    CarbonNeutral: booleanValue(draft.carbonNeutral),
    RemoveCommercialInvoice: booleanValue(form.removeCommercialInvoice),
    DeliverySignatureType: deliverySignatureType,
    NotificationReceiver: notificationReceiver ||
      (booleanValue(draft.notifications) === false ? OWC_BOOKING_ENUMS.notification.none : undefined),
    DeliveryDate: normalizeOwcDate(draft.deliveryDate),
    CommercialInvoice: isDomestic ? undefined : buildCommercialInvoicePayload(draft),
    FromAirSeaDepotDetails: isDomestic ? undefined : safeText(pickup.depot || form.airSeaDepot),
    ToAirSeaDepotDetails: isDomestic ? undefined : safeText(delivery.depot),
    ReceiverEori: isDomestic ? undefined : safeText(draft.receiverEori || form.receiverEori),
    Incoterms: isDomestic ? undefined : safeText(draft.incoterms),
    Paperless: booleanValue(draft.paperless)
  }) || {};

  return { payload, warnings, unmappedSourceFields: getUnmappedSourceFields(draft, payload) };
}

export function buildRealBookingPayload(draft) {
  return buildOwcBooking(draft).payload;
}

export async function callOneWorldBookingApi(payload, config, timeoutMs = 30000) {
  assertOneWorldApiRequestsEnabled();
  console.info('[OneWorld Real Booking] Outbound Warranty field:', {
    value: payload?.Warranty,
    type: typeof payload?.Warranty
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(config.bookingUrl, {
      method: 'POST',
      headers: {
        ApiKey: config.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    const textBody = await response.text();
    let data = null;
    try {
      data = textBody ? JSON.parse(textBody) : null;
    } catch {
      data = null;
    }

    if (!response.ok && (!data || typeof data !== 'object')) {
      throw new OneWorldBookingError(
        `One World API returned HTTP ${response.status}.`,
        response.status >= 500 ? 502 : response.status,
        'ONEWORLD_API_HTTP_ERROR'
      );
    }

    return {
      status: response.status,
      ok: response.ok,
      data: data || {}
    };
  } catch (error) {
    if (error instanceof OneWorldBookingError) throw error;
    if (error && error.name === 'AbortError') {
      throw new OneWorldBookingError(
        'One World booking request timed out. Please check your bookings before retrying.',
        504,
        'ONEWORLD_API_TIMEOUT'
      );
    }
    throw new OneWorldBookingError(
      error instanceof Error ? error.message : 'Failed to reach One World booking API.',
      502,
      'ONEWORLD_API_NETWORK_ERROR'
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function callOneWorldDocumentsApi(owcNumber, config, timeoutMs = 20000) {
  assertOneWorldApiRequestsEnabled();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `${config.documentsUrl}?OwcNumber=${encodeURIComponent(owcNumber)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        ApiKey: config.apiKey,
        Accept: 'application/json'
      },
      signal: controller.signal
    });

    const textBody = await response.text();
    let data = null;
    try {
      data = textBody ? JSON.parse(textBody) : null;
    } catch {
      data = null;
    }

    if (!response.ok) {
      const errorMsg = (data && (data.Message || data.message || data.error)) ||
        `Failed to fetch One World documents (HTTP ${response.status}).`;
      throw new OneWorldBookingError(errorMsg, response.status >= 500 ? 502 : response.status, 'ONEWORLD_DOCUMENTS_ERROR');
    }

    const rawList = Array.isArray(data)
      ? data
      : Array.isArray(data?.documents)
        ? data.documents
        : Array.isArray(data?.Documents)
          ? data.Documents
          : data && (data.Base64 || data.base64)
            ? [data]
            : [];

    const documents = rawList
      .map((doc, index) => ({
        fileName: safeText(doc.fileName || doc.FileName || doc.DocumentName || doc.name) || `Document ${index + 1}`,
        ContentType: safeText(doc.ContentType || doc.contentType) || 'application/pdf',
        Base64: safeText(doc.Base64 || doc.base64).replace(/^data:[^,]+;base64,/i, ''),
        url: safeHttpsUrl(doc.Url || doc.URL || doc.url || doc.DocumentUrl || doc.DocumentURL || doc.DownloadUrl || doc.downloadUrl)
      }))
      .filter((doc) => Boolean(doc.Base64 || doc.url));

    return {
      simulation: false,
      OwcNumber: owcNumber,
      documents
    };
  } catch (error) {
    if (error instanceof OneWorldBookingError) throw error;
    if (error && error.name === 'AbortError') {
      throw new OneWorldBookingError('One World documents request timed out.', 504, 'ONEWORLD_DOCUMENTS_TIMEOUT');
    }
    throw new OneWorldBookingError(
      error instanceof Error ? error.message : 'Failed to fetch One World documents.',
      502,
      'ONEWORLD_DOCUMENTS_NETWORK_ERROR'
    );
  } finally {
    clearTimeout(timer);
  }
}

export function buildOneWorldDocumentReferences(documents = []) {
  return documents.map((document) => ({
    fileName: safeText(document.fileName),
    contentType: safeText(document.ContentType),
    ...(safeHttpsUrl(document.url) ? { url: safeHttpsUrl(document.url) } : {})
  }));
}

export function buildRealBookingFirestoreRecord({
  documentId,
  userId,
  userName,
  draft,
  response,
  documents = [],
  now = new Date()
}) {
  if (!isSuccessfulOneWorldBookingResponse(response)) {
    throw new OneWorldBookingError(
      getOneWorldMockResponseError(response) || 'One World did not confirm booking creation.',
      422,
      'ONEWORLD_BOOKING_REJECTED'
    );
  }

  const bookingReference = safeText(response.BookingReference);
  const owcNumber = safeText(response.OwcNumber);
  const carrierTrackingNumber = safeText(response.CarrierTrackingNumber);
  const trackingNumber = safeText(response.TrackingNumber || response.trackingNumber || carrierTrackingNumber);
  const trackingLink = safeHttpsUrl(
    response.TrackingUrl || response.TrackingURL || response.trackingUrl || response.trackingLink
  );
  const documentReferences = buildOneWorldDocumentReferences(documents);

  const items = Array.isArray(draft.items) ? draft.items : [];
  const totalWeight = items.reduce(
    (total, item) => total + safeNumber(item.quantity) * safeNumber(item.weight),
    0
  );
  const carrierName = safeText(draft.carrierName) || 'One World Courier';
  const serviceName = safeText(draft.serviceName);
  const quotedPrice = draft.declaredQuoteAmount === null || draft.declaredQuoteAmount === undefined ||
    draft.declaredQuoteAmount === ''
    ? null
    : safeNumber(draft.declaredQuoteAmount, 0);
  const jobRef = `OWC-${(bookingReference || owcNumber || String(documentId).slice(-8)).toUpperCase()}`;

  const formatAddr = (loc = {}) =>
    [loc.address, loc.suburb, loc.state, loc.postcode]
      .map(safeText)
      .filter(Boolean)
      .join(', ');

  const pickupAddress = formatAddr(draft.pickup);
  const deliveryAddress = formatAddr(draft.delivery);
  const pickupContact = [safeText(draft.pickup?.firstName), safeText(draft.pickup?.lastName)]
    .filter(Boolean)
    .join(' ') || safeText(draft.pickup?.contact);
  const nowIso = now.toISOString();

  return {
    jobRef,
    platform: 'Live Quoting - OWC',
    shipper: safeText(draft.pickup?.company),
    shipperContact: pickupContact,
    carrier: carrierName,
    carrierContact: '',
    pickupAddress,
    pickupDate: safeText(draft.collectionFromTime).split(/\s+/, 1)[0],
    deliveryAddress,
    deliveryDate: safeText(draft.deliveryDate),
    etaDate: safeText(draft.deliveryDate),
    bookedDate: nowIso,
    goodsDescription: safeText(draft.description),
    weight: totalWeight > 0 ? `${totalWeight} kg` : '',
    status: 'booked',
    assignedTo: safeText(userName) || 'Unassigned',
    assignedToId: safeText(userId),
    userId: safeText(userId),
    notes: `Booked via One World Courier API (${bookingReference || owcNumber}).`,
    customerPrice: quotedPrice,
    carrierCost: quotedPrice,
    profit: 0,
    bookingReference,
    trackingNumber,
    carrierTrackingNumber,
    trackingLink,
    portalLink: '',
    owcNumber,
    quoteReference: safeText(draft.customerRef),
    shipmentItems: items,
    shipmentDetails: {
      pickup: draft.pickup || {},
      delivery: draft.delivery || {},
      collectionFromTime: safeText(draft.collectionFromTime),
      collectionTimeWindow: safeText(draft.collectionTimeWindow),
      reference: safeText(draft.customerRef),
      items
    },
    bookingDraft: draft,
    crmBookingId: documentId,
    documentReferences,
    bookingDetails: {
      method: 'oneworld-api-v2.2',
      apiBooking: true,
      carrierName,
      serviceName,
      carrierServiceId: safeText(draft.carrierServiceId),
      quoteIdentity: safeText(draft.quoteIdentity),
      quotedPrice,
      bookingReference,
      trackingNumber,
      carrierTrackingNumber,
      owcNumber
    },
    oneWorldBooking: {
      crmBookingId: documentId,
      freightJobId: documentId,
      quoteReference: safeText(draft.customerRef),
      freightJobReference: jobRef,
      carrierName,
      carrierServiceName: serviceName || null,
      bookingStatus: 'confirmed',
      BookingReference: bookingReference || null,
      OwcNumber: owcNumber || null,
      TrackingNumber: trackingNumber || null,
      CarrierTrackingNumber: carrierTrackingNumber || null,
      quotedPrice,
      trackingUrl: trackingLink || null,
      documentReferences,
      bookingCreatedAt: nowIso,
      responseDetails: response,
      bookingDraft: draft,
      simulation: false
    },
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

export async function checkDuplicateRealBooking(db, documentId) {
  const snapshot = await db.collection('freight_jobs').doc(documentId).get();
  if (snapshot.exists) {
    throw new OneWorldBookingError(
      'This One World booking has already been placed and saved.',
      409,
      'DUPLICATE_BOOKING'
    );
  }
}

export async function saveRealBookingToFirestore(db, documentId, record) {
  const jobRef = db.collection('freight_jobs').doc(documentId);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(jobRef);
    if (snapshot.exists) {
      throw new OneWorldBookingError(
        'This One World booking has already been placed and saved.',
        409,
        'DUPLICATE_BOOKING'
      );
    }
    transaction.set(jobRef, record);
    return record;
  });
}
