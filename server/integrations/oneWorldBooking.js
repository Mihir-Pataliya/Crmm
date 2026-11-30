import {
  getOneWorldMockPrice,
  ONE_WORLD_MOCK_PRICE_LABEL
} from './oneWorldMockPricing.js';

export class OneWorldBookingError extends Error {
  constructor(message, statusCode, code) {
    super(message);
    this.name = 'OneWorldBookingError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function hasErrors(value) {
  if (value === null || value === undefined || value === false) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return Boolean(value);
}

export function isSuccessfulOneWorldBookingResponse(response) {
  return interpretOwcResponse(response).ok;
}

function responseMessage(entry) {
  if (typeof entry === 'string') return entry.trim();
  if (entry && typeof entry === 'object') {
    return safeText(entry.Message || entry.message || entry.Error || entry.error) ||
      JSON.stringify(entry);
  }
  return entry === null || entry === undefined ? '' : String(entry);
}

function addResponseErrors(target, value, defaultField) {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const field = safeText(entry?.field || entry?.Field || entry?.property || entry?.Property);
      const message = responseMessage(entry);
      if (!message) continue;
      if (field) target.fieldErrors.push({ field, message });
      else if (defaultField) target.fieldErrors.push({ field: defaultField, message });
      else target.generalErrors.push(message);
    }
    return;
  }

  if (value && typeof value === 'object') {
    for (const [field, entries] of Object.entries(value)) {
      const messages = Array.isArray(entries) ? entries : [entries];
      for (const entry of messages) {
        const message = responseMessage(entry);
        if (message) target.fieldErrors.push({ field, message });
      }
    }
    return;
  }

  const message = responseMessage(value);
  if (message) {
    if (defaultField) target.fieldErrors.push({ field: defaultField, message });
    else target.generalErrors.push(message);
  }
}

export function interpretOwcResponse(response) {
  const result = { ok: false, fieldErrors: [], generalErrors: [] };
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    result.generalErrors.push('One World returned an invalid booking response.');
    return result;
  }

  addResponseErrors(result, response.ValidationErrors, 'Validation');
  addResponseErrors(result, response.Errors);

  if (response.Created !== true && result.fieldErrors.length === 0 && result.generalErrors.length === 0) {
    result.generalErrors.push('One World did not confirm booking creation.');
  }
  if (!safeText(response.BookingReference)) {
    result.generalErrors.push('One World did not return a BookingReference.');
  }

  result.ok = response.Created === true &&
    !hasErrors(response.ValidationErrors) &&
    !hasErrors(response.Errors) &&
    Boolean(safeText(response.BookingReference));
  return result;
}

export function createMockOneWorldBookingResponse(freightJobId) {
  return {
    Created: true,
    BookingReference: `SIMULATED-${freightJobId}`,
    OwcNumber: null,
    CarrierTrackingNumber: null,
    ValidationErrors: [],
    Errors: []
  };
}

export function createMockQuoteBookingResponse(scenario = 'success') {
  if (scenario === 'validation-error') {
    return {
      Created: false,
      BookingReference: null,
      CarrierTrackingNumber: null,
      OwcNumber: null,
      ValidationErrors: { TestMode: ['TEST MODE: simulated booking validation failure.'] },
      Errors: []
    };
  }

  if (scenario === 'api-error') {
    return {
      Created: false,
      BookingReference: null,
      CarrierTrackingNumber: null,
      OwcNumber: null,
      ValidationErrors: [],
      Errors: ['TEST MODE: simulated One World API error.']
    };
  }

  if (scenario !== 'success') {
    throw new OneWorldBookingError('Unknown One World test scenario.', 400, 'INVALID_TEST_SCENARIO');
  }

  return {
    Created: true,
    BookingReference: 'TEST-OWC-001',
    CarrierTrackingNumber: 'TEST-OWC-TRACK-001',
    OwcNumber: 'TEST-OWC-OWC-001',
    ValidationErrors: {},
    Errors: []
  };
}

export function getOneWorldMockResponseError(response) {
  const result = interpretOwcResponse(response);
  return [
    ...result.fieldErrors.map(({ field, message }) => `${field}: ${message}`),
    ...result.generalErrors
  ].join(' ');
}

function safeText(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function safeNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function address(location = {}) {
  return [location.address, location.suburb, location.state, location.postcode]
    .map(safeText)
    .filter(Boolean)
    .join(', ');
}

export function buildMockQuoteBookingRecord({
  documentId,
  userId,
  userName,
  draft: sourceDraft,
  response,
  meta = {},
  owcRequest,
  now = new Date()
}) {
  if (!isSuccessfulOneWorldBookingResponse(response)) {
    throw new OneWorldBookingError(
      getOneWorldMockResponseError(response) || 'One World test booking was not successful.',
      422,
      'MOCK_BOOKING_REJECTED'
    );
  }

  const mockPrice = getOneWorldMockPrice(sourceDraft);
  if (!mockPrice) {
    throw new OneWorldBookingError(
      'A mock shipping price could not be calculated from the shipment details.',
      422,
      'MOCK_PRICE_UNAVAILABLE'
    );
  }
  const draft = {
    ...sourceDraft,
    declaredQuoteAmount: mockPrice.amount,
    quotedPriceCurrency: mockPrice.currency
  };
  const items = Array.isArray(draft.items) ? draft.items : [];
  const totalWeight = items.reduce(
    (total, item) => total + safeNumber(item.quantity) * safeNumber(item.weight),
    0
  );
  const carrierName = safeText(draft.carrierName) || 'One World Courier';
  const serviceName = safeText(draft.serviceName);
  const jobRef = `TEST-LQ-${String(documentId).slice(-8).toUpperCase()}`;
  const pickupAddress = address(draft.pickup);
  const deliveryAddress = address(draft.delivery);
  const nowIso = now.toISOString();
  const pickupDate = safeText(draft.collectionFromTime).split(/\s+/, 1)[0];
  const shipperContact = [
    safeText(draft.pickup?.firstName),
    safeText(draft.pickup?.lastName)
  ].filter(Boolean).join(' ') || safeText(draft.pickup?.contact);

  return {
    jobRef,
    platform: 'Live Quoting - OWC test',
    shipper: safeText(draft.pickup?.company),
    shipperContact,
    carrier: carrierName,
    carrierContact: '',
    pickupAddress,
    pickupDate,
    deliveryAddress,
    deliveryDate: safeText(draft.deliveryDate),
    etaDate: safeText(draft.deliveryDate),
    bookedDate: nowIso,
    goodsDescription: safeText(draft.description),
    weight: totalWeight > 0 ? `${totalWeight} kg` : '',
    status: 'simulated',
    assignedTo: safeText(userName) || 'Unassigned',
    assignedToId: safeText(userId),
    userId: safeText(userId),
    notes: `Local One World booking simulation only. No carrier booking was placed. ${ONE_WORLD_MOCK_PRICE_LABEL}.`,
    customerPrice: mockPrice.amount,
    carrierCost: mockPrice.amount,
    priceCurrency: mockPrice.currency,
    priceLabel: ONE_WORLD_MOCK_PRICE_LABEL,
    profit: 0,
    bookingReference: safeText(response.BookingReference),
    trackingNumber: safeText(response.CarrierTrackingNumber),
    trackingLink: '',
    portalLink: '',
    owcNumber: safeText(response.OwcNumber),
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
    ...(owcRequest ? { owcRequest } : {}),
    bookingDetails: {
      method: 'mock-test',
      apiBooking: false,
      carrierName,
      serviceName,
      quoteIdentity: safeText(draft.quoteIdentity),
      quotedPrice: mockPrice.amount,
      quotedPriceCurrency: mockPrice.currency,
      priceLabel: ONE_WORLD_MOCK_PRICE_LABEL,
      bookingReference: safeText(response.BookingReference),
      trackingNumber: safeText(response.CarrierTrackingNumber),
      owcNumber: safeText(response.OwcNumber)
    },
    oneWorldBooking: {
      freightJobId: documentId,
      quoteReference: safeText(draft.customerRef),
      freightJobReference: jobRef,
      carrierName,
      carrierServiceName: serviceName || null,
      BookingReference: safeText(response.BookingReference),
      OwcNumber: safeText(response.OwcNumber),
      CarrierTrackingNumber: safeText(response.CarrierTrackingNumber),
      bookingCreatedAt: nowIso,
      responseDetails: response,
      meta: {
        simulation: true,
        bookingStatus: 'simulated',
        QuotedPrice: mockPrice.amount,
        Currency: mockPrice.currency,
        PriceLabel: ONE_WORLD_MOCK_PRICE_LABEL,
        ...(Array.isArray(meta.warnings) && meta.warnings.length ? { warnings: meta.warnings } : {}),
        ...(Array.isArray(meta.unmappedSourceFields) && meta.unmappedSourceFields.length
          ? { unmappedSourceFields: meta.unmappedSourceFields }
          : {})
      },
      bookingDraft: draft,
    },
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

export async function saveMockQuoteBooking(db, bookingInput, response, meta = {}) {
  const record = buildMockQuoteBookingRecord({ ...bookingInput, response, meta });
  const documentId = safeText(bookingInput.documentId);
  if (!/^test-owc-[a-f0-9]{16}$/.test(documentId)) {
    throw new OneWorldBookingError('A valid local test booking ID is required.', 400, 'INVALID_TEST_BOOKING_ID');
  }

  const jobRef = db.collection('freight_jobs').doc(documentId);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(jobRef);
    if (snapshot.exists) {
      throw new OneWorldBookingError(
        'This One World test booking already exists.',
        409,
        'DUPLICATE_BOOKING'
      );
    }
    transaction.set(jobRef, record);
    return record;
  });
}

export function createMockOneWorldDocuments(owcNumber) {
  if (owcNumber !== 'TEST-OWC-OWC-001') {
    throw new OneWorldBookingError(
      'Mock documents are available only for TEST-OWC-OWC-001.',
      404,
      'TEST_DOCUMENTS_NOT_FOUND'
    );
  }

  return {
    simulation: true,
    OwcNumber: owcNumber,
    documents: [{
      fileName: 'TEST-OWC-001-label.txt',
      ContentType: 'text/plain',
      Base64: Buffer.from('TEST ONLY - NO CARRIER LABEL OR SHIPMENT CREATED').toString('base64')
    }]
  };
}

export async function saveMockOneWorldBooking(db, freightJobId) {
  const jobRef = db.collection('freight_jobs').doc(freightJobId);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(jobRef);
    if (!snapshot.exists) {
      throw new OneWorldBookingError('Freight job was not found.', 404, 'JOB_NOT_FOUND');
    }

    const job = snapshot.data();
    if (!/one[\s-]*world/i.test(String(job.carrier || ''))) {
      throw new OneWorldBookingError(
        'Mock booking is only available for jobs explicitly labelled One World.',
        400,
        'NOT_ONEWORLD_JOB'
      );
    }

    if (job.oneWorldBooking) {
      throw new OneWorldBookingError(
        'A One World booking or simulation already exists for this freight job.',
        409,
        'DUPLICATE_BOOKING'
      );
    }

    const response = createMockOneWorldBookingResponse(freightJobId);
    if (!isSuccessfulOneWorldBookingResponse(response)) {
      throw new OneWorldBookingError(
        'The mock booking response did not confirm creation.',
        502,
        'INVALID_BOOKING_RESPONSE'
      );
    }

    const booking = {
      freightJobId,
      quoteReference: null,
      freightJobReference: job.jobRef || null,
      carrierName: job.carrier,
      carrierServiceName: null,
      BookingReference: response.BookingReference,
      OwcNumber: response.OwcNumber,
      CarrierTrackingNumber: response.CarrierTrackingNumber,
      bookingCreatedAt: new Date().toISOString(),
      responseDetails: response,
      meta: { simulation: true, bookingStatus: 'simulated' }
    };

    transaction.update(jobRef, { oneWorldBooking: booking });
    return booking;
  });
}
