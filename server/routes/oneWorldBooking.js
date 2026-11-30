import express from 'express';
import { admin, hasFirestore } from '../firebaseAdmin.js';
import firebaseEnvironment from '../firebaseEnvironment.cjs';
import { isAllowlistedAdmin, requireFirebaseAuth } from '../security.js';
import {
  createMockOneWorldDocuments,
  createMockQuoteBookingResponse,
  OneWorldBookingError,
  saveMockOneWorldBooking,
  saveMockQuoteBooking,
  isSuccessfulOneWorldBookingResponse,
  getOneWorldMockResponseError,
  interpretOwcResponse
} from '../integrations/oneWorldBooking.js';
import {
  buildRealBookingFirestoreRecord,
  buildOwcBooking,
  buildOneWorldDocumentReferences,
  callOneWorldBookingApi,
  callOneWorldDocumentsApi,
  checkDuplicateRealBooking,
  getOneWorldApiConfig,
  getOneWorldBookingModeStatus,
  requireOneWorldApiMode,
  saveRealBookingToFirestore
} from '../integrations/oneWorldRealBooking.js';
import {
  groupOneWorldValidationErrors,
  validateOneWorldBookingPayload
} from '../integrations/owcBookingValidator.js';
import { getNextOneWorldCollectionTime } from '../integrations/oneWorldCollectionTime.js';
import {
  getOneWorldMockPrice,
  ONE_WORLD_MOCK_PRICE_LABEL
} from '../integrations/oneWorldMockPricing.js';

const router = express.Router();

function requireLocalFirebaseEmulators(req, res, next) {
  const emulatorMode =
    !firebaseEnvironment.isProduction &&
    firebaseEnvironment.projectId === 'demo-growthcrm-local' &&
    process.env.FIRESTORE_EMULATOR_HOST === firebaseEnvironment.firestoreEmulatorHost &&
    process.env.FIREBASE_AUTH_EMULATOR_HOST === firebaseEnvironment.authEmulatorHost;

  if (!emulatorMode) {
    return res.status(503).json({
      error: 'One World booking is disabled unless Firebase Auth and Firestore Emulators are active.',
      code: 'FIREBASE_EMULATOR_REQUIRED'
    });
  }

  return next();
}

function requireEmulatorForLocalRequests(req, res, next) {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  const isLocalOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
  if (!isLocalOrigin) return next();

  const emulatorMode =
    !firebaseEnvironment.isProduction &&
    firebaseEnvironment.projectId === 'demo-growthcrm-local' &&
    process.env.FIRESTORE_EMULATOR_HOST === firebaseEnvironment.firestoreEmulatorHost &&
    process.env.FIREBASE_AUTH_EMULATOR_HOST === firebaseEnvironment.authEmulatorHost;

  if (!emulatorMode) {
    return res.status(503).json({
      error: 'Local One World bookings require Firebase Auth and Firestore Emulators. Production Firebase writes are blocked from localhost.',
      code: 'FIREBASE_EMULATOR_REQUIRED'
    });
  }
  return next();
}

function rejectMockBookingInRealMode(req, res, next) {
  if (getOneWorldBookingModeStatus(firebaseEnvironment.isProduction).mode === 'real') {
    return res.status(409).json({
      error: 'Mock One World booking and test-document routes are disabled while ONEWORLD_BOOKING_MODE=real is active.',
      code: 'MOCK_DISABLED_IN_REAL_MODE'
    });
  }

  return next();
}

router.get('/mode', requireFirebaseAuth, (req, res) => {
  return res.json(getOneWorldBookingModeStatus(firebaseEnvironment.isProduction));
});

router.get('/AllDocuments', requireLocalFirebaseEmulators, requireFirebaseAuth, rejectMockBookingInRealMode, (req, res) => {
  const owcNumber = typeof req.query?.OwcNumber === 'string' ? req.query.OwcNumber.trim() : '';
  if (!owcNumber) {
    return res.status(400).json({
      error: 'OwcNumber is required for the local test document lookup.',
      code: 'OWC_NUMBER_REQUIRED'
    });
  }

  try {
    return res.json(createMockOneWorldDocuments(owcNumber));
  } catch (error) {
    if (error instanceof OneWorldBookingError) {
      return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }
    console.error('[OneWorld Booking Simulation] Failed to create mock documents:', error.message);
    return res.status(500).json({
      error: 'Failed to create mock One World documents.',
      code: 'TEST_DOCUMENTS_FAILED'
    });
  }
});

router.post('/preview', requireLocalFirebaseEmulators, requireFirebaseAuth, rejectMockBookingInRealMode, (req, res) => {
  const draft = req.body?.draft;
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
    return res.status(400).json({
      error: 'A booking draft is required to preview the OWC payload.',
      code: 'INVALID_PREVIEW_DRAFT'
    });
  }

  try {
    const pickupState = String(draft.pickup?.state || '').trim();
    const pickupPostcode = String(draft.pickup?.postcode || '').trim();
    const normalizedDraft = {
      ...draft,
      collectionFromTime: String(draft.collectionFromTime || '').trim() ||
        (pickupState && pickupPostcode
          ? getNextOneWorldCollectionTime({ state: pickupState, postcode: pickupPostcode })
          : '')
    };
    const { payload, warnings } = buildOwcBooking(normalizedDraft);
    return res.json({
      simulation: true,
      payload,
      warnings,
      validation: validateOneWorldBookingPayload(payload)
    });
  } catch (error) {
    return res.status(422).json({
      error: error instanceof Error ? error.message : 'Could not build the OWC payload preview.',
      code: 'OWC_PAYLOAD_PREVIEW_FAILED'
    });
  }
});

router.post('/', requireLocalFirebaseEmulators, requireFirebaseAuth, rejectMockBookingInRealMode, async (req, res) => {
  if (req.body?.mode === 'mock-test') {
    if (req.body?.confirmed !== true) {
      return res.status(400).json({
        error: 'Explicit confirmation is required for the local One World test booking.',
        code: 'CONFIRMATION_REQUIRED'
      });
    }

    if (!hasFirestore) {
      return res.status(503).json({
        error: 'Firebase Admin Firestore is unavailable.',
        code: 'FIRESTORE_UNAVAILABLE'
      });
    }

    const documentId = typeof req.body?.documentId === 'string' ? req.body.documentId.trim() : '';
    const draft = req.body?.draft;
    if (!/^test-owc-[a-f0-9]{16}$/.test(documentId) || !draft || typeof draft !== 'object') {
      return res.status(400).json({
        error: 'A valid local test booking draft and document ID are required.',
        code: 'INVALID_TEST_BOOKING'
      });
    }

    if (!['success', 'validation-error', 'api-error'].includes(req.body?.scenario)) {
      return res.status(400).json({
        error: 'Select a supported local mock response scenario.',
        code: 'INVALID_TEST_SCENARIO'
      });
    }

    let response;
    let normalizedDraft;
    let owcRequest = null;
    let payloadWarnings = [];
    let unmappedSourceFields = [];
    let responseMeta = {
      simulation: true,
      bookingStatus: 'booking_failed'
    };
    try {
      const pickupState = String(draft.pickup?.state || '').trim();
      const pickupPostcode = String(draft.pickup?.postcode || '').trim();
      normalizedDraft = {
        ...draft,
        collectionFromTime: String(draft.collectionFromTime || '').trim() ||
          (pickupState && pickupPostcode
            ? getNextOneWorldCollectionTime({ state: pickupState, postcode: pickupPostcode })
            : '')
      };
      try {
        const built = buildOwcBooking(normalizedDraft);
        owcRequest = built.payload;
        payloadWarnings = built.warnings;
        unmappedSourceFields = built.unmappedSourceFields;
        responseMeta = {
          ...responseMeta,
          warnings: payloadWarnings,
          unmappedSourceFields
        };
      } catch {
        const error = 'The final OWC payload could not be built from the booking draft.';
        return res.status(422).json({
          booking: {
            Created: false,
            BookingReference: null,
            CarrierTrackingNumber: null,
            OwcNumber: null,
            ValidationErrors: { Payload: [error] },
            Errors: []
          },
          meta: responseMeta,
          owcRequest,
          error,
          fieldErrors: [{ field: 'Payload', message: error }],
          generalErrors: []
        });
      }

      const validation = validateOneWorldBookingPayload(owcRequest);
      if (!validation.valid) {
        response = {
          Created: false,
          BookingReference: null,
          CarrierTrackingNumber: null,
          OwcNumber: null,
          ValidationErrors: groupOneWorldValidationErrors(validation.errors),
          Errors: []
        };
        const error = getOneWorldMockResponseError(response);
        const interpreted = interpretOwcResponse(response);
        return res.status(422).json({
          booking: response,
          meta: { ...responseMeta, warnings: payloadWarnings },
          owcRequest,
          error,
          ...interpreted
        });
      }

      const mockPrice = getOneWorldMockPrice(draft);
      if (!mockPrice) {
        return res.status(422).json({
          error: 'A mock shipping price could not be calculated from the shipment details.',
          code: 'MOCK_PRICE_UNAVAILABLE'
        });
      }
      normalizedDraft = {
        ...normalizedDraft,
        declaredQuoteAmount: mockPrice.amount,
        quotedPriceCurrency: mockPrice.currency
      };
      response = {
        ...createMockQuoteBookingResponse(req.body.scenario)
      };
      responseMeta = {
        simulation: true,
        bookingStatus: req.body.scenario === 'success' ? 'simulated' : 'booking_failed',
        QuotedPrice: mockPrice.amount,
        Currency: mockPrice.currency,
        PriceLabel: ONE_WORLD_MOCK_PRICE_LABEL,
        warnings: payloadWarnings,
        unmappedSourceFields
      };
    } catch (error) {
      if (error instanceof OneWorldBookingError) {
        return res.status(error.statusCode).json({ error: error.message, code: error.code });
      }
      return res.status(422).json({
        error: error instanceof Error ? error.message : 'Could not prepare the local booking test.',
        code: 'TEST_DRAFT_INVALID'
      });
    }

    if (!isSuccessfulOneWorldBookingResponse(response)) {
      const error = getOneWorldMockResponseError(response);
      return res.status(response.ValidationErrors?.length || Object.keys(response.ValidationErrors || {}).length ? 422 : 502).json({
        booking: response,
        meta: { ...responseMeta, bookingStatus: 'booking_failed' },
        owcRequest,
        error,
        ...interpretOwcResponse(response)
      });
    }

    try {
      const job = await saveMockQuoteBooking(admin.firestore(), {
        documentId,
        userId: req.uid,
        userName: typeof req.body?.userName === 'string' ? req.body.userName.trim() : '',
        draft: normalizedDraft,
        owcRequest
      }, response, responseMeta);
      return res.status(201).json({ booking: response, meta: responseMeta, owcRequest, job });
    } catch (error) {
      if (error instanceof OneWorldBookingError) {
        return res.status(error.statusCode).json({ error: error.message, code: error.code });
      }
      console.error('[OneWorld Booking Simulation] Failed to save local quote booking:', error.message);
      return res.status(500).json({
        error: 'Failed to save the local test booking in the Firebase Emulator.',
        code: 'TEST_BOOKING_SAVE_FAILED'
      });
    }
  }

  if (req.body?.simulation !== true) {
    return res.status(501).json({
      error: 'Real One World booking is disabled. Only local mock-test mode is available.',
      code: 'BOOKING_API_CONTRACT_UNVERIFIED'
    });
  }

  if (req.body?.confirmed !== true) {
    return res.status(400).json({
      error: 'Explicit confirmation is required for a booking simulation.',
      code: 'CONFIRMATION_REQUIRED'
    });
  }

  const freightJobId = typeof req.body?.freightJobId === 'string'
    ? req.body.freightJobId.trim()
    : '';
  if (!freightJobId || freightJobId.includes('/') || freightJobId.length > 128) {
    return res.status(400).json({
      error: 'A valid freightJobId is required.',
      code: 'INVALID_FREIGHT_JOB_ID'
    });
  }

  if (!hasFirestore) {
    return res.status(503).json({
      error: 'Firebase Admin Firestore is unavailable.',
      code: 'FIRESTORE_UNAVAILABLE'
    });
  }

  try {
    const booking = await saveMockOneWorldBooking(admin.firestore(), freightJobId);
    return res.status(201).json({
      meta: { simulation: true, bookingStatus: 'simulated' },
      booking
    });
  } catch (error) {
    if (error instanceof OneWorldBookingError) {
      return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }

    console.error('[OneWorld Booking Simulation] Failed to save local booking:', error.message);
    return res.status(500).json({
      error: 'Failed to save the mock booking in the Firebase Emulator.',
      code: 'BOOKING_SIMULATION_SAVE_FAILED'
    });
  }
});

router.post('/real/documents', requireFirebaseAuth, requireOneWorldApiMode, requireEmulatorForLocalRequests, async (req, res) => {
  const owcNumber = typeof req.body?.OwcNumber === 'string' ? req.body.OwcNumber.trim() : '';
  const documentId = typeof req.body?.documentId === 'string' ? req.body.documentId.trim() : '';
  if (!owcNumber || !/^owc-real-[a-f0-9]{16}$/.test(documentId)) {
    return res.status(400).json({
      error: 'A valid OWC number and CRM booking ID are required.',
      code: 'BOOKING_DOCUMENTS_INPUT_INVALID'
    });
  }

  if (!hasFirestore) {
    return res.status(503).json({
      error: 'Firebase Admin Firestore is unavailable.',
      code: 'FIRESTORE_UNAVAILABLE'
    });
  }

  try {
    const db = admin.firestore();
    const jobRef = db.collection('freight_jobs').doc(documentId);
    const jobSnapshot = await jobRef.get();
    if (!jobSnapshot.exists || jobSnapshot.data()?.oneWorldBooking?.OwcNumber !== owcNumber) {
      return res.status(404).json({ error: 'One World booking not found.', code: 'BOOKING_NOT_FOUND' });
    }

    const job = jobSnapshot.data();
    let authorized = job.assignedToId === req.uid || job.userId === req.uid;
    if (!authorized && isAllowlistedAdmin(req.user?.email)) authorized = true;
    if (!authorized) {
      const userSnapshot = await db.collection('users').doc(req.uid).get();
      const role = userSnapshot.exists ? userSnapshot.data().role : '';
      authorized = role === 'admin' || role === 'it_admin';
    }
    if (!authorized) {
      return res.status(403).json({ error: 'You do not have access to these booking documents.', code: 'BOOKING_DOCUMENTS_FORBIDDEN' });
    }

    const config = getOneWorldApiConfig();
    const result = await callOneWorldDocumentsApi(owcNumber, config);
    const documentReferences = buildOneWorldDocumentReferences(result.documents);
    const documentsUpdatedAt = new Date().toISOString();
    await jobRef.update({
      documentReferences,
      'oneWorldBooking.documentReferences': documentReferences,
      documentsUpdatedAt,
      updatedAt: documentsUpdatedAt
    });
    return res.json({ ...result, documentReferences });
  } catch (error) {
    if (error instanceof OneWorldBookingError) {
      return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }
    console.error('[OneWorld Real Booking] Failed to refresh documents:', error.message);
    return res.status(500).json({
      error: 'Failed to retrieve and save One World booking documents.',
      code: 'REAL_DOCUMENTS_FAILED'
    });
  }
});

router.post('/real', requireFirebaseAuth, requireOneWorldApiMode, requireEmulatorForLocalRequests, async (req, res) => {
  if (req.body?.confirmed !== true) {
    return res.status(400).json({
      error: 'Explicit confirmation is required before placing a real One World booking.',
      code: 'CONFIRMATION_REQUIRED'
    });
  }

  if (!hasFirestore) {
    return res.status(503).json({
      error: 'Firebase Admin Firestore is unavailable.',
      code: 'FIRESTORE_UNAVAILABLE'
    });
  }

  const documentId = typeof req.body?.documentId === 'string' ? req.body.documentId.trim() : '';
  const draft = req.body?.draft;
  if (!/^owc-real-[a-f0-9]{16}$/.test(documentId) || !draft || typeof draft !== 'object') {
    return res.status(400).json({
      error: 'A valid booking draft and document ID are required.',
      code: 'INVALID_REAL_BOOKING'
    });
  }

  const carrierServiceId = String(draft.carrierServiceId || '').trim();
  const customerRef = String(draft.customerRef || '').trim();
  const description = String(draft.description || '').trim();
  const pickupState = String(draft.pickup?.state || '').trim();
  const pickupPostcode = String(draft.pickup?.postcode || '').trim();
  const pickupAddress = String(draft.pickup?.address || '').trim();
  const pickupCity = String(draft.pickup?.suburb || '').trim();
  const pickupPhone = String(draft.pickup?.phone || '').trim();
  const deliveryState = String(draft.delivery?.state || '').trim();
  const deliveryPostcode = String(draft.delivery?.postcode || '').trim();
  const deliveryAddress = String(draft.delivery?.address || '').trim();
  const deliveryCity = String(draft.delivery?.suburb || '').trim();
  const deliveryPhone = String(draft.delivery?.phone || '').trim();

  if (
    !carrierServiceId ||
    !customerRef ||
    !description ||
    !pickupState ||
    !pickupPostcode ||
    !pickupAddress ||
    !pickupCity ||
    !pickupPhone ||
    !deliveryState ||
    !deliveryPostcode ||
    !deliveryAddress ||
    !deliveryCity ||
    !deliveryPhone ||
    !Array.isArray(draft.items) ||
    draft.items.length === 0
  ) {
    return res.status(422).json({
      error: 'Carrier service ID, customer reference, goods description, full pickup & delivery addresses/phones, and at least one package item are required.',
      code: 'REAL_DRAFT_INCOMPLETE'
    });
  }

  try {
    const db = admin.firestore();
    await checkDuplicateRealBooking(db, documentId);

    const config = getOneWorldApiConfig();
    const normalizedDraft = {
      ...draft,
      collectionFromTime: String(draft.collectionFromTime || '').trim() || getNextOneWorldCollectionTime({
        state: pickupState,
        postcode: pickupPostcode
      })
    };

    const { payload, warnings } = buildOwcBooking(normalizedDraft);
    for (const warning of warnings) {
      console.warn('[OneWorld Booking] Payload warning:', warning.message);
    }
    const apiResult = await callOneWorldBookingApi(payload, config);

    const interpretation = interpretOwcResponse(apiResult.data);
    if (!interpretation.ok) {
      const errorMsg = getOneWorldMockResponseError(apiResult.data);
      return res.status(interpretation.fieldErrors.length ? 422 : 502).json({
        simulation: false,
        ...apiResult.data,
        fieldErrors: interpretation.fieldErrors,
        generalErrors: interpretation.generalErrors,
        error: errorMsg
      });
    }

    let documents = [];
    let documentsUnavailable = true;
    if (apiResult.data?.OwcNumber) {
      try {
        const documentResult = await callOneWorldDocumentsApi(apiResult.data.OwcNumber, config);
        documents = documentResult.documents;
        documentsUnavailable = documents.length === 0;
      } catch (documentError) {
        console.warn('[OneWorld Real Booking] Booking succeeded, but documents are not yet available:', documentError.message);
      }
    }

    const record = buildRealBookingFirestoreRecord({
      documentId,
      userId: req.uid,
      userName: typeof req.body?.userName === 'string' ? req.body.userName.trim() : '',
      draft: normalizedDraft,
      response: apiResult.data,
      documents
    });

    const job = await saveRealBookingToFirestore(db, documentId, record);
    return res.status(201).json({
      simulation: false,
      booking: apiResult.data,
      job,
      documents,
      documentsUnavailable
    });
  } catch (error) {
    if (error instanceof OneWorldBookingError) {
      return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }
    console.error('[OneWorld Real Booking] Booking failed:', error.message);
    return res.status(500).json({
      error: 'Failed to complete the One World booking.',
      code: 'REAL_BOOKING_FAILED'
    });
  }
});

export default router;
