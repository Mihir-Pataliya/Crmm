import { getNextOneWorldCollectionTime } from '../../server/integrations/oneWorldCollectionTime.js';

type DataRecord = Record<string, unknown>;

export interface OneWorldBookingTestDraft {
  quoteIdentity: string;
  customerRef: string;
  carrierServiceId: string;
  carrierName: string;
  serviceName: string;
  pickup: {
    company: string;
    address: string;
    suburb: string;
    state: string;
    postcode: string;
    depot: string;
    contact: string;
    phone: string;
    instructions: string;
    addressType: string;
    equipment: string;
  };
  delivery: {
    company: string;
    address: string;
    suburb: string;
    state: string;
    postcode: string;
    depot: string;
    contact: string;
    phone: string;
    instructions: string;
    addressType: string;
    equipment: string;
  };
  collectionFromTime: string;
  collectionTimeWindow: string;
  description: string;
  commercialInvoice: string;
  bookingPackageType: string;
  dangerousGoods: boolean | null;
  dangerousGoodsDetails: string;
  warranty: number | null;
  currency: string;
  declaredValue: number | null;
  allDuties: boolean | null;
  items: Array<{
    quantity: number;
    weight: number;
    length: number;
    width: number;
    height: number;
    type: string;
  }>;
  packageOptions: DataRecord | null;
  stackable: boolean | null;
  accessorials: string[];
  carbonNeutral: boolean | null;
  signature: boolean | null;
  notifications: boolean | null;
  deliveryDate: string;
  incoterms: string;
  paperless: boolean | null;
  declaredQuoteAmount: number | null;
  quotedPriceCurrency?: string;
}

function firstValue(record: DataRecord, ...keys: string[]): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== null && value !== undefined && value !== '') return value;
  }
  return null;
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function warrantyAmountOrNull(value: unknown): number | null {
  if (
    (typeof value !== 'number' && typeof value !== 'string') ||
    (typeof value === 'string' && !value.trim())
  ) {
    return null;
  }
  return numberOrNull(value);
}

function booleanOrNull(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value === 1 ? true : value === 0 ? false : null;
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (['yes', 'true', '1'].includes(normalized)) return true;
  if (['no', 'false', '0'].includes(normalized)) return false;
  return null;
}

function recordOrNull(value: unknown): DataRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as DataRecord
    : null;
}

function quoteCarrierServiceId(quote: DataRecord): string {
  const directId = text(firstValue(quote, 'CarrierServiceId', 'carrierServiceId', 'carrier_service_id'));
  if (directId) return directId;

  let evidence = recordOrNull(quote.evidence);
  if (!evidence && typeof quote.evidence === 'string') {
    try {
      evidence = recordOrNull(JSON.parse(quote.evidence));
    } catch {
      return '';
    }
  }

  const carrierService = recordOrNull(
    firstValue(quote, 'CarrierService', 'carrierService') ??
    firstValue(evidence || {}, 'CarrierService', 'carrierService')
  );
  return text(firstValue(carrierService || {}, 'CarrierServiceId', 'carrierServiceId'));
}

function textArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(text).filter(Boolean);
}

function location(shipment: DataRecord, prefix: 'origin' | 'dest') {
  const pickup = prefix === 'origin';
  return {
    company: text(firstValue(shipment, `${prefix}Company`, pickup ? 'PickupCompany' : 'DeliveryCompany')),
    address: text(firstValue(shipment, `${prefix}Address`, pickup ? 'PickupAddress' : 'DeliveryAddress')),
    suburb: text(firstValue(shipment, `${prefix}Suburb`, pickup ? 'Pickup_Suburb' : 'Delivery_Suburb')),
    state: text(firstValue(shipment, `${prefix}State`, pickup ? 'Pickup_State' : 'Delivery_State')),
    postcode: text(firstValue(shipment, `${prefix}Postcode`, pickup ? 'Pickup_Postcode' : 'Delivery_Postcode')),
    depot: text(firstValue(shipment, `${prefix}Depot`, pickup ? 'PickupDepot' : 'DeliveryDepot')),
    contact: text(firstValue(shipment, `${prefix}Contact`, pickup ? 'PickupContact' : 'DeliveryContact')),
    phone: text(firstValue(shipment, `${prefix}Phone`, pickup ? 'PickupPhone' : 'DeliveryPhone')),
    instructions: text(firstValue(shipment, `${prefix}Instructions`, pickup ? 'PickupInstructions' : 'DeliveryInstructions')),
    addressType: text(firstValue(shipment, `${prefix}Type`, pickup ? 'Pickup_Address_Type' : 'Delivery_Address_Type')),
    equipment: text(firstValue(shipment, `${prefix}Equipment`, pickup ? 'Pickup_Loading' : 'Delivery_Unloading'))
  };
}

export function buildOneWorldBookingTestDraft(
  quote: DataRecord,
  shipment: DataRecord,
  sourceItems: DataRecord[],
  quoteIdentity: string,
  now = new Date()
): OneWorldBookingTestDraft {
  const pickup = location(shipment, 'origin');
  const delivery = location(shipment, 'dest');
  const items = sourceItems.map((item) => ({
    quantity: numberOrNull(firstValue(item, 'qty', 'Qty')) ?? 0,
    weight: numberOrNull(firstValue(item, 'weight', 'Weight')) ?? 0,
    length: numberOrNull(firstValue(item, 'length', 'Length')) ?? 0,
    width: numberOrNull(firstValue(item, 'width', 'Width')) ?? 0,
    height: numberOrNull(firstValue(item, 'height', 'Height')) ?? 0,
    type: text(firstValue(item, 'type', 'Type'))
  }));
  const description = text(firstValue(shipment, 'description', 'Description')) ||
    items.map((item) => `${item.quantity} x ${item.type || 'package'}`).join(', ');
  const packageOptions = recordOrNull(firstValue(shipment, 'packageOptions', 'PackageOptions'));
  return {
    quoteIdentity,
    customerRef: text(firstValue(shipment, 'reference', 'CustomerRef')),
    carrierServiceId: quoteCarrierServiceId(quote),
    carrierName: text(firstValue(quote, 'provider', 'carrier', 'portal')) || 'One World Courier',
    serviceName: text(firstValue(quote, 'serviceName', 'service', 'carrierServiceName')),
    pickup,
    delivery,
    collectionFromTime: getNextOneWorldCollectionTime(
      { state: pickup.state, postcode: pickup.postcode },
      now
    ),
    collectionTimeWindow: text(firstValue(shipment, 'collectionTimeWindow', 'pickupTimeWindow')),
    description,
    commercialInvoice: text(firstValue(shipment, 'commercialInvoice', 'CommercialInvoice')),
    bookingPackageType: text(firstValue(shipment, 'bookingPackageType', 'BookingPackageType')),
    dangerousGoods: booleanOrNull(firstValue(shipment, 'dangerousGoods', 'Dangerous_Goods')),
    dangerousGoodsDetails: text(firstValue(shipment, 'dangerousGoodsDetails', 'DangerousGoodsDetails')),
    warranty: warrantyAmountOrNull(firstValue(shipment, 'warranty', 'Warranty')),
    currency: text(firstValue(shipment, 'currency', 'Currency')),
    declaredValue: numberOrNull(firstValue(shipment, 'declaredValue', 'goodsValue', 'DeclaredValue')),
    allDuties: booleanOrNull(firstValue(shipment, 'allDuties', 'AllDuties')),
    items,
    packageOptions,
    stackable: booleanOrNull(firstValue(shipment, 'stackable', 'Stackable')),
    accessorials: textArray(firstValue(shipment, 'accessorials', 'Accessorials')),
    carbonNeutral: booleanOrNull(firstValue(shipment, 'carbonNeutral', 'CarbonNeutral')),
    signature: booleanOrNull(firstValue(shipment, 'signature', 'Signature')),
    notifications: booleanOrNull(firstValue(shipment, 'notifications', 'Notifications')),
    deliveryDate: text(firstValue(quote, 'deliveryDate', 'delivery_date', 'eta', 'DeliveryDate')),
    incoterms: text(firstValue(shipment, 'incoterms', 'Incoterms')),
    paperless: booleanOrNull(firstValue(shipment, 'paperless', 'Paperless')),
    declaredQuoteAmount: numberOrNull(firstValue(quote, 'priceInc', 'price_inc', 'priceEx', 'price_ex', 'cost')),
    quotedPriceCurrency: text(firstValue(quote, 'currency', 'Currency', 'currencyCode', 'CurrencyCode', 'priceCurrency', 'price_currency')) || 'AUD'
  };
}

export function validateOneWorldBookingTestDraft(draft: OneWorldBookingTestDraft): string[] {
  const errors: string[] = [];
  if (!draft.pickup.state || !draft.pickup.postcode) errors.push('Pickup state and postcode are required.');
  if (!draft.delivery.state || !draft.delivery.postcode) errors.push('Delivery state and postcode are required.');
  if (!draft.items.length) errors.push('At least one package item is required.');
  draft.items.forEach((item, index) => {
    if (item.quantity <= 0) errors.push(`Package ${index + 1} quantity must be greater than zero.`);
    if (item.weight <= 0) errors.push(`Package ${index + 1} weight must be greater than zero.`);
    if (item.length <= 0 || item.width <= 0 || item.height <= 0) {
      errors.push(`Package ${index + 1} dimensions must be greater than zero.`);
    }
  });
  if (draft.dangerousGoods === true && !draft.dangerousGoodsDetails) {
    errors.push('Dangerous goods details are missing.');
  }
  return errors;
}

function computeBookingFingerprintHash(
  userId: string,
  draft: OneWorldBookingTestDraft
): string {
  const fingerprint = JSON.stringify({
    userId,
    quoteIdentity: draft.quoteIdentity,
    customerRef: draft.customerRef,
    route: [
      draft.pickup.suburb,
      draft.pickup.state,
      draft.pickup.postcode,
      draft.delivery.suburb,
      draft.delivery.state,
      draft.delivery.postcode
    ],
    items: draft.items
  });
  let hash = 14695981039346656037n;
  for (const byte of new TextEncoder().encode(fingerprint)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 1099511628211n);
  }
  return hash.toString(16).padStart(16, '0');
}

export function getOneWorldTestBookingDocumentId(
  userId: string,
  draft: OneWorldBookingTestDraft
): string {
  return `test-owc-${computeBookingFingerprintHash(userId, draft)}`;
}

export function getOneWorldRealBookingDocumentId(
  userId: string,
  draft: OneWorldBookingTestDraft
): string {
  return `owc-real-${computeBookingFingerprintHash(userId, draft)}`;
}

export interface OneWorldMockBookingResponse {
  Created: boolean;
  BookingReference?: string | null;
  TrackingNumber?: string | null;
  CarrierTrackingNumber?: string | null;
  OwcNumber?: string | null;
  TrackingUrl?: string | null;
  ValidationErrors?: unknown;
  Errors?: unknown;
  [key: string]: unknown;
}

export interface OneWorldBookingMeta {
  simulation: boolean;
  bookingStatus: 'simulated' | 'booking_failed';
  QuotedPrice?: number;
  Currency?: string;
  PriceLabel?: string;
  warnings?: Array<{ field: string; message: string }>;
  unmappedSourceFields?: string[];
}

export interface OneWorldMockDocument {
  fileName: string;
  ContentType: string;
  Base64?: string;
  url?: string;
}

export interface OneWorldMockDocumentsResponse {
  simulation?: boolean;
  OwcNumber: string;
  documents: OneWorldMockDocument[];
}

export interface OneWorldRealBookingResult {
  simulation: false;
  booking: OneWorldMockBookingResponse;
  job: DataRecord;
  documents: OneWorldMockDocument[];
  documentsUnavailable: boolean;
}

export interface OneWorldBookingModeStatus {
  mode: 'mock' | 'real';
  credentialsConfigured: boolean;
  isProduction: boolean;
}

export function getOneWorldResponseError(response: OneWorldMockBookingResponse): string {
  const messages: string[] = [];
  for (const value of [response.ValidationErrors, response.Errors]) {
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (typeof entry === 'string') messages.push(entry);
        else if (entry && typeof entry === 'object') {
          const record = entry as DataRecord;
          messages.push(text(firstValue(record, 'Message', 'message', 'Error', 'error')) || JSON.stringify(entry));
        } else if (entry !== null && entry !== undefined) {
          messages.push(String(entry));
        }
      }
    } else if (typeof value === 'string' && value.trim()) {
      messages.push(value.trim());
    } else if (value && typeof value === 'object') {
      for (const [field, entries] of Object.entries(value as DataRecord)) {
        const fieldMessages = Array.isArray(entries) ? entries : [entries];
        messages.push(...fieldMessages.map((entry) =>
          `${field}: ${typeof entry === 'string' ? entry : JSON.stringify(entry)}`
        ));
      }
    }
  }
  if (messages.length) return messages.join(' ');
  if (response.Created !== true) return 'One World did not confirm booking creation.';
  if (!text(response.BookingReference)) return 'One World did not return a BookingReference.';
  return '';
}

async function readJsonResponse<T>(response: Response): Promise<T> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    const record = body && typeof body === 'object' && !Array.isArray(body)
      ? body as DataRecord & OneWorldMockBookingResponse
      : null;
    const bookingRecord = record && record.booking && typeof record.booking === 'object'
      ? record.booking as OneWorldMockBookingResponse
      : record;
    const message = bookingRecord && 'Created' in bookingRecord
      ? getOneWorldResponseError(bookingRecord)
      : text(record ? record['error'] : '') || 'One World local test request failed.';
    throw new Error(`${message || 'One World local test request failed.'} (HTTP ${response.status}).`);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('One World local test request returned an invalid response.');
  }
  return body as T;
}

export async function postOneWorldMockBooking(
  request: (input: string, init: RequestInit) => Promise<Response>,
  input: {
    confirmed: boolean;
    scenario: 'success' | 'validation-error' | 'api-error';
    documentId: string;
    userName: string;
    draft: OneWorldBookingTestDraft;
  }
): Promise<{
  booking: OneWorldMockBookingResponse;
  meta: OneWorldBookingMeta;
  owcRequest: DataRecord;
  job: DataRecord;
}> {
  const response = await request('/api/v3/booking', {
    method: 'POST',
    body: JSON.stringify({ mode: 'mock-test', ...input })
  });
  const result = await readJsonResponse<{
    booking: OneWorldMockBookingResponse;
    meta: OneWorldBookingMeta;
    owcRequest: DataRecord;
    job: DataRecord;
  }>(response);
  const booking = result.booking;
  const bookingError = booking ? getOneWorldResponseError(booking) : '';
  if (result.meta?.simulation !== true || !booking || booking.Created !== true || bookingError) {
    throw new Error(bookingError || 'One World test booking was not successful.');
  }
  return result;
}

export interface OneWorldBookingPayloadPreview {
  simulation: true;
  payload: DataRecord;
  warnings?: Array<{ field: string; message: string }>;
  validation: {
    valid: boolean;
    errors: Array<Record<string, unknown>>;
    warnings: Array<Record<string, unknown>>;
  };
}

export async function getOneWorldBookingPayloadPreview(
  request: (input: string, init: RequestInit) => Promise<Response>,
  draft: OneWorldBookingTestDraft
): Promise<OneWorldBookingPayloadPreview> {
  const response = await request('/api/v3/booking/preview', {
    method: 'POST',
    body: JSON.stringify({ draft })
  });
  const result = await readJsonResponse<OneWorldBookingPayloadPreview>(response);
  if (result.simulation !== true || !result.payload || typeof result.payload !== 'object') {
    throw new Error('One World returned an invalid payload preview.');
  }
  return result;
}

export async function getOneWorldMockDocuments(
  request: (input: string, init?: RequestInit) => Promise<Response>,
  owcNumber: string
): Promise<OneWorldMockDocumentsResponse> {
  const response = await request(
    `/api/v3/booking/AllDocuments?OwcNumber=${encodeURIComponent(owcNumber)}`
  );
  return readJsonResponse(response);
}

export async function postOneWorldRealBooking(
  request: (input: string, init: RequestInit) => Promise<Response>,
  input: {
    confirmed: true;
    documentId: string;
    userName: string;
    draft: OneWorldBookingTestDraft;
  }
): Promise<OneWorldRealBookingResult> {
  const response = await request('/api/v3/booking/real', {
    method: 'POST',
    body: JSON.stringify(input)
  });
  return readJsonResponse(response);
}

export async function getOneWorldRealDocuments(
  request: (input: string, init?: RequestInit) => Promise<Response>,
  owcNumber: string,
  documentId: string
): Promise<OneWorldMockDocumentsResponse> {
  const response = await request('/api/v3/booking/real/documents', {
    method: 'POST',
    body: JSON.stringify({ OwcNumber: owcNumber, documentId })
  });
  return readJsonResponse(response);
}

export async function getOneWorldBookingMode(
  request: (input: string, init?: RequestInit) => Promise<Response>
): Promise<OneWorldBookingModeStatus> {
  const response = await request('/api/v3/booking/mode');
  return readJsonResponse(response);
}

