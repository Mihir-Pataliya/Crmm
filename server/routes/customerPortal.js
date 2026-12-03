import crypto from 'crypto';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { FieldValue } from 'firebase-admin/firestore';
import { admin, initialized } from '../firebaseAdmin.js';
import { getDocument, upsertDocument } from '../firebaseRest.js';
import freightQuoteRouter from '../freightQuoting.js';
import {
  customerMarginSummaries,
  isCustomerQuotePath,
  priceCustomerQuote,
  safeQuoteResponse,
  serviceIdentity,
} from '../customerPricing.js';
import { isAllowlistedAdmin } from '../security.js';
import { normalizeBookingParty, normalizeReferenceNumber } from '../customerBooking.js';
import { customerQuoteRateLimiter } from '../customerQuoteRateLimit.js';

const router = express.Router();
const accountRouter = express.Router();
const requestRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many quote requests. Please try again later.' },
});

function decodeFirestoreValue(value) {
  if (!value || typeof value !== 'object') return value;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('nullValue' in value) return null;
  if ('timestampValue' in value) return value.timestampValue;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decodeFirestoreValue);
  if ('mapValue' in value) return decodeFirestoreFields(value.mapValue.fields || {});
  return value;
}

function decodeFirestoreFields(fields) {
  return Object.fromEntries(Object.entries(fields || {}).map(([key, value]) => [
    key,
    decodeFirestoreValue(value),
  ]));
}

async function getRecord(collectionName, documentId) {
  try {
    if (initialized) {
      const snapshot = await admin.firestore().collection(collectionName).doc(documentId).get();
      return snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null;
    }
  } catch (error) {
    console.warn(`[Customer Portal] Admin Firestore read fallback for ${collectionName}:`, error.message);
  }

  const fields = await getDocument(collectionName, documentId);
  return fields ? { id: documentId, ...decodeFirestoreFields(fields) } : null;
}

async function saveRecord(collectionName, documentId, data, merge = false) {
  if (initialized) {
    await admin.firestore().collection(collectionName).doc(documentId).set(data, { merge });
    return;
  }
  await upsertDocument(collectionName, documentId, data);
}

function sendError(res, status, message) {
  return res.status(status).json({ error: message });
}

export async function requireCustomerManager(req, res, next) {
  try {
    if (!req.uid) return sendError(res, 401, 'Authentication required.');
    const user = await getRecord('users', req.uid);
    const role = user?.role;
    if (role !== 'admin' && role !== 'it_admin' && !isAllowlistedAdmin(req.user?.email)) {
      return sendError(res, 403, 'Admin or IT Admin access required.');
    }
    req.customerManager = { user, role };
    return next();
  } catch (error) {
    console.error('[Customer Portal] Unable to verify customer manager role:', error);
    return sendError(res, 503, 'Customer administration is temporarily unavailable.');
  }
}

function accountError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

function customerFields(body, includePassword = false) {
  const source = toRecord(body);
  const customer = {
    customerName: text(source.customerName),
    email: text(source.email).toLowerCase(),
    phone: text(source.phone),
    companyName: text(source.companyName),
    status: source.status === undefined ? 'active' : source.status,
  };
  if (
    !customer.customerName ||
    customer.customerName.length > 150 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email) ||
    customer.email.length > 254 ||
    !customer.phone ||
    customer.phone.length > 50 ||
    customer.companyName.length > 150 ||
    !['active', 'inactive'].includes(customer.status)
  ) throw accountError(400, 'Enter a valid customer name, email, phone number, and account status.');

  if (!includePassword) return customer;
  const password = typeof source.password === 'string' ? source.password : '';
  if (password.length < 6 || password.length > 128) {
    throw accountError(400, 'Customer password must be between 6 and 128 characters.');
  }
  return { ...customer, password };
}

function accountFailure(res, error, message) {
  if (error?.statusCode) return sendError(res, error.statusCode, error.message);
  const code = String(error?.code || '');
  if (code === 'auth/email-already-exists' || code === 'auth/uid-already-exists' || code === '6') {
    return sendError(res, 409, 'An account already exists for this email address.');
  }
  if (code === 'auth/invalid-email' || code === 'auth/invalid-password') {
    return sendError(res, 400, 'Firebase rejected the customer email or password. Check the values and try again.');
  }
  if (code === 'auth/operation-not-allowed') {
    return sendError(res, 503, 'Email and password sign-in is disabled in Firebase Authentication.');
  }
  if (code === 'auth/invalid-credential' || code === 'auth/insufficient-permission') {
    return sendError(res, 503, 'Firebase Admin Authentication is unavailable. Check the server credentials and Auth emulator configuration.');
  }
  if (['unavailable', 'deadline-exceeded', '14', '4'].includes(code)) {
    return sendError(res, 503, 'Firebase Firestore is temporarily unavailable. The customer account was not completed.');
  }
  if (code === 'permission-denied' || code === '7') {
    return sendError(res, 503, 'Firebase Admin cannot write customer records. Check the server Firestore permissions.');
  }
  console.error(`[Customer Portal] ${message}`, code || error?.message || 'Unknown error');
  return sendError(res, 500, `${message} Check the CRM API logs for details.`);
}

function firestoreForCustomerAccounts() {
  if (!initialized) {
    throw accountError(503, 'Customer account management is unavailable until Firebase Admin is configured.');
  }
  return admin.firestore();
}

function customerEmailIndexId(email) {
  return crypto.createHash('sha256').update(email).digest('hex');
}

async function findLinkedCustomerAuthUser(customer, firestore) {
  const auth = admin.auth();
  let authUser = null;
  if (customer.authUid) {
    try {
      authUser = await auth.getUser(customer.authUid);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
  }
  if (!authUser && customer.email) {
    try {
      authUser = await auth.getUserByEmail(String(customer.email).trim().toLowerCase());
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
  }
  if (!authUser) return null;

  const profileSnapshot = await firestore.collection('users').doc(authUser.uid).get();
  const profile = profileSnapshot.exists ? profileSnapshot.data() : null;
  if (
    profile?.role !== 'customer' ||
    profile.customerId !== customer.customerId ||
    profile.customerDocId !== customer.id
  ) throw accountError(409, 'The linked login account does not match this customer record.');
  return authUser;
}

accountRouter.post('/', async (req, res) => {
  let authUser;
  try {
    const firestore = firestoreForCustomerAccounts();
    const { password, ...inputFields } = customerFields(req.body, true);
    const fields = { ...inputFields, status: 'active' };
    const auth = admin.auth();
    const emailIndexRef = firestore.collection('customer_email_index').doc(customerEmailIndexId(fields.email));
    const existingIndex = await emailIndexRef.get();
    const existingCustomer = await firestore.collection('customers')
      .where('email', '==', fields.email).limit(1).get();
    if (existingIndex.exists || !existingCustomer.empty) {
      return sendError(res, 409, 'A customer record already exists for this email address.');
    }

    authUser = await auth.createUser({
      email: fields.email,
      password,
      emailVerified: false,
      disabled: fields.status !== 'active',
      displayName: fields.customerName,
    });
    const customers = firestore.collection('customers');
    const customerRef = customers.doc();
    const profileRef = firestore.collection('users').doc(authUser.uid);
    const customerId = `CUST-${customerRef.id.toUpperCase()}`;
    const now = new Date().toISOString();
    const serverTimestamp = FieldValue.serverTimestamp();
    const customer = {
      ...fields,
      customerId,
      authUid: authUser.uid,
      createdAt: serverTimestamp,
      updatedAt: serverTimestamp,
    };

    await auth.setCustomUserClaims(authUser.uid, { role: 'customer', customerId });
    await firestore.runTransaction(async (transaction) => {
      const currentIndex = await transaction.get(emailIndexRef);
      if (currentIndex.exists) {
        throw accountError(409, 'A customer record already exists for this email address.');
      }
      const matchingCustomers = await transaction.get(
        customers.where('email', '==', fields.email).limit(1),
      );
      if (!matchingCustomers.empty) {
        throw accountError(409, 'A customer record already exists for this email address.');
      }

      transaction.create(emailIndexRef, { customerDocId: customerRef.id, email: fields.email });
      transaction.create(customerRef, customer);
      transaction.create(profileRef, {
        uid: authUser.uid,
        name: fields.customerName,
        email: fields.email,
        role: 'customer',
        customerId,
        customerDocId: customerRef.id,
        status: fields.status,
        createdAt: now,
        updatedAt: now,
      });
    });

    return res.status(201).json({
      success: true,
      customer: { id: customerRef.id, ...fields, customerId, authUid: authUser.uid },
    });
  } catch (error) {
    if (authUser) {
      try {
        await admin.auth().deleteUser(authUser.uid);
      } catch (cleanupError) {
        console.error('[Customer Portal] Failed to roll back a new customer login:', cleanupError?.code || 'Unknown error');
      }
    }
    return accountFailure(res, error, 'Unable to create the customer account.');
  }
});

accountRouter.put('/:customerDocId', async (req, res) => {
  let authUser;
  let oldAuthDetails;
  try {
    const firestore = firestoreForCustomerAccounts();
    const customerRef = firestore.collection('customers').doc(String(req.params.customerDocId || ''));
    const customerSnapshot = await customerRef.get();
    if (!customerSnapshot.exists) return sendError(res, 404, 'Customer account not found.');
    const previous = { id: customerSnapshot.id, ...customerSnapshot.data() };
    const fields = customerFields(req.body);
    authUser = await findLinkedCustomerAuthUser(previous, firestore);

    if (authUser) {
      oldAuthDetails = {
        email: authUser.email,
        displayName: authUser.displayName,
        disabled: authUser.disabled,
      };
      if (fields.email !== String(authUser.email || '').toLowerCase()) {
        try {
          const existingAuthUser = await admin.auth().getUserByEmail(fields.email);
          if (existingAuthUser.uid !== authUser.uid) {
            return sendError(res, 409, 'An account already exists for this email address.');
          }
        } catch (error) {
          if (error.code !== 'auth/user-not-found') throw error;
        }
      }
      if (
        fields.email !== String(authUser.email || '').toLowerCase() ||
        fields.customerName !== authUser.displayName ||
        authUser.disabled !== (fields.status !== 'active')
      ) {
        await admin.auth().updateUser(authUser.uid, {
          email: fields.email,
          displayName: fields.customerName,
          disabled: fields.status !== 'active',
        });
      }
    }

    const indexCollection = firestore.collection('customer_email_index');
    const newIndexRef = indexCollection.doc(customerEmailIndexId(fields.email));
    const oldIndexRef = indexCollection.doc(customerEmailIndexId(String(previous.email || '').toLowerCase()));
    const profileRef = authUser ? firestore.collection('users').doc(authUser.uid) : null;
    const now = new Date().toISOString();
    const serverTimestamp = FieldValue.serverTimestamp();
    await firestore.runTransaction(async (transaction) => {
      const [current, newIndex, matchingCustomers, oldIndex, profile] = await Promise.all([
        transaction.get(customerRef),
        transaction.get(newIndexRef),
        transaction.get(firestore.collection('customers').where('email', '==', fields.email).limit(2)),
        transaction.get(oldIndexRef),
        profileRef ? transaction.get(profileRef) : Promise.resolve(null),
      ]);
      if (!current.exists) throw accountError(404, 'Customer account not found.');
      if (
        newIndex.exists &&
        newIndex.data()?.customerDocId !== customerRef.id
      ) throw accountError(409, 'A customer record already exists for this email address.');
      if (matchingCustomers.docs.some((document) => document.id !== customerRef.id)) {
        throw accountError(409, 'A customer record already exists for this email address.');
      }

      transaction.set(customerRef, {
        ...fields,
        customerId: previous.customerId,
        ...(authUser ? { authUid: authUser.uid } : {}),
        createdAt: previous.createdAt,
        updatedAt: serverTimestamp,
      });
      transaction.set(newIndexRef, { customerDocId: customerRef.id, email: fields.email });
      if (
        fields.email !== String(previous.email || '').toLowerCase() &&
        oldIndex.exists &&
        oldIndex.data()?.customerDocId === customerRef.id
      ) transaction.delete(oldIndexRef);
      if (profileRef && profile?.exists) {
        transaction.update(profileRef, {
          name: fields.customerName,
          email: fields.email,
          status: fields.status,
          updatedAt: now,
        });
      }
    });

    return res.json({ success: true });
  } catch (error) {
    if (authUser && oldAuthDetails) {
      try {
        await admin.auth().updateUser(authUser.uid, oldAuthDetails);
      } catch (rollbackError) {
        console.error('[Customer Portal] Failed to roll back customer login details:', rollbackError?.code || 'Unknown error');
      }
    }
    return accountFailure(res, error, 'Unable to update the customer account.');
  }
});

accountRouter.patch('/:customerDocId/status', async (req, res) => {
  try {
    const firestore = firestoreForCustomerAccounts();
    const customerRef = firestore.collection('customers').doc(String(req.params.customerDocId || ''));
    const customerSnapshot = await customerRef.get();
    if (!customerSnapshot.exists) return sendError(res, 404, 'Customer account not found.');
    const customer = { id: customerSnapshot.id, ...customerSnapshot.data() };
    const status = req.body?.status;
    if (!['active', 'inactive'].includes(status)) {
      return sendError(res, 400, 'Customer status must be active or inactive.');
    }

    const authUser = await findLinkedCustomerAuthUser(customer, firestore);
    if (authUser) await admin.auth().updateUser(authUser.uid, { disabled: status !== 'active' });
    const now = new Date().toISOString();
    try {
      await firestore.runTransaction(async (transaction) => {
        transaction.update(customerRef, {
          status,
          updatedAt: FieldValue.serverTimestamp(),
        });
        if (authUser) {
          transaction.update(firestore.collection('users').doc(authUser.uid), { status, updatedAt: now });
        }
      });
    } catch (error) {
      if (authUser) {
        try {
          await admin.auth().updateUser(authUser.uid, { disabled: authUser.disabled });
        } catch (rollbackError) {
          console.error('[Customer Portal] Failed to roll back customer login status:', rollbackError?.code || 'Unknown error');
        }
      }
      throw error;
    }
    return res.json({ success: true, status });
  } catch (error) {
    return accountFailure(res, error, 'Unable to update the customer account status.');
  }
});

accountRouter.post('/:customerDocId/reset-password', async (req, res) => {
  try {
    const firestore = firestoreForCustomerAccounts();
    const customerSnapshot = await firestore.collection('customers')
      .doc(String(req.params.customerDocId || '')).get();
    if (!customerSnapshot.exists) return sendError(res, 404, 'Customer account not found.');
    const customer = { id: customerSnapshot.id, ...customerSnapshot.data() };
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      return sendError(res, 400, 'Customer password must be between 6 and 128 characters.');
    }
    const authUser = await findLinkedCustomerAuthUser(customer, firestore);
    if (!authUser) return sendError(res, 409, 'This customer does not have a login account.');

    await admin.auth().updateUser(authUser.uid, { password });
    return res.json({ success: true });
  } catch (error) {
    return accountFailure(res, error, 'Unable to reset the customer password.');
  }
});

accountRouter.delete('/:customerDocId', async (req, res) => {
  try {
    const firestore = firestoreForCustomerAccounts();
    const customerRef = firestore.collection('customers').doc(String(req.params.customerDocId || ''));
    const customerSnapshot = await customerRef.get();
    if (!customerSnapshot.exists) return sendError(res, 404, 'Customer account not found.');
    const customer = { id: customerSnapshot.id, ...customerSnapshot.data() };
    const authUser = await findLinkedCustomerAuthUser(customer, firestore);
    if (authUser) await admin.auth().deleteUser(authUser.uid);
    const profileUid = authUser?.uid || customer.authUid;

    const indexRef = firestore.collection('customer_email_index')
      .doc(customerEmailIndexId(String(customer.email || '').toLowerCase()));
    await firestore.runTransaction(async (transaction) => {
      const index = await transaction.get(indexRef);
      const profileRef = profileUid ? firestore.collection('users').doc(profileUid) : null;
      const profile = profileRef ? await transaction.get(profileRef) : null;
      transaction.delete(customerRef);
      if (
        profileRef &&
        profile?.exists &&
        profile.data()?.customerDocId === customerRef.id &&
        profile.data()?.customerId === customer.customerId
      ) transaction.delete(profileRef);
      if (index.exists && index.data()?.customerDocId === customerRef.id) transaction.delete(indexRef);
    });
    return res.json({ success: true });
  } catch (error) {
    return accountFailure(res, error, 'Unable to delete the customer account.');
  }
});

async function requireActiveCustomer(req, res, next) {
  try {
    if (!req.uid) return sendError(res, 401, 'Authentication required.');
    const profile = await getRecord('users', req.uid);
    if (profile?.role !== 'customer' || !profile.customerId || !profile.customerDocId) {
      return sendError(res, 403, 'An active customer portal account is required.');
    }

    const customer = await getRecord('customers', profile.customerDocId);
    const tokenEmail = String(req.user?.email || '').trim().toLowerCase();
    if (
      !customer ||
      customer.customerId !== profile.customerId ||
      (customer.authUid && customer.authUid !== req.uid) ||
      customer.status !== 'active' ||
      !tokenEmail ||
      String(customer.email || '').trim().toLowerCase() !== tokenEmail
    ) {
      return sendError(res, 403, 'This customer portal account is unavailable.');
    }

    req.customerPortal = { uid: req.uid, profile, customer };
    return next();
  } catch (error) {
    console.error('[Customer Portal] Unable to verify customer account:', error);
    return sendError(res, 503, 'Customer portal access is temporarily unavailable.');
  }
}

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

function safeText(value, maxLength = 200) {
  return text(value).slice(0, maxLength);
}

function safeNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.min(parsed, 1_000_000) : fallback;
}

function safeDetailValue(value, depth = 0) {
  if (depth > 4) return undefined;
  if (typeof value === 'string') return value.slice(0, 500);
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'boolean' || value === null) return value;
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((entry) => safeDetailValue(entry, depth + 1))
      .filter((entry) => entry !== undefined);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).flatMap(([key, entry]) => {
      if (
        !/(address|suburb|state|postcode|city|contact|company|phone|email|name|pallet|carton|weight|dimension|length|width|height|qty|quantity|freight|type|pickup|delivery|date|time|ready|close|loading|unloading|equipment|danger|tailgate|forklift|lift|comment|instruction|special|note|service)/i.test(key) ||
        /(price|cost|margin|carrier|provider|token|auth|secret|password|credential|api|quote|booking)/i.test(key)
      ) return [];
      const safe = safeDetailValue(entry, depth + 1);
      return safe === undefined ? [] : [[key.slice(0, 80), safe]];
    }));
  }
  return undefined;
}

function safeShipment(payload) {
  const shipment = toRecord(payload.shipment);
  const from = toRecord(payload.FromAddress || payload.pickup || shipment.pickup);
  const to = toRecord(payload.ToAddress || payload.delivery || shipment.delivery);
  const location = (source, suburbKeys, stateKeys, postcodeKeys, typeKeys, equipmentKeys) => ({
    address: safeText(source.address || source.Address || source.streetAddress || source.StreetAddress ||
      source.addressLine1 || source.AddressLine1 || source.Address1, 250),
    companyName: safeText(source.companyName || source.CompanyName || source.company || source.Company, 150),
    contactName: safeText(source.contactName || source.ContactName || source.name || source.Name, 120),
    phone: safeText(source.phone || source.Phone || source.phoneNumber || source.PhoneNumber, 50),
    email: safeText(source.email || source.Email, 254),
    specialInstructions: safeText(source.specialInstructions || source.instructions || source.Instructions, 1000),
    suburb: safeText(firstText(payload, suburbKeys) || firstText(shipment, suburbKeys) || firstText(source, ['suburb', 'City']), 100),
    state: safeText(firstText(payload, stateKeys) || firstText(shipment, stateKeys) || firstText(source, ['state', 'Province']), 40),
    postcode: safeText(firstText(payload, postcodeKeys) || firstText(shipment, postcodeKeys) || firstText(source, ['postcode', 'Postcode']), 20),
    addressType: safeText(firstText(payload, typeKeys) || firstText(shipment, typeKeys) || firstText(source, ['addressType', 'AddressType']), 80),
    equipment: safeText(firstText(payload, equipmentKeys) || firstText(shipment, equipmentKeys), 80),
  });
  const pickup = location(from,
    ['originSuburb', 'Pickup_Suburb', 'pickupSuburb'],
    ['originState', 'Pickup_State', 'pickupState'],
    ['originPostcode', 'Pickup_Postcode', 'pickupPostcode'],
    ['originType', 'Pickup_Address_Type'],
    ['originEquipment', 'Pickup_Loading']);
  const delivery = location(to,
    ['destSuburb', 'Delivery_Suburb', 'deliverySuburb'],
    ['destState', 'Delivery_State', 'deliveryState'],
    ['destPostcode', 'Delivery_Postcode', 'deliveryPostcode'],
    ['destType', 'Delivery_Address_Type'],
    ['destEquipment', 'Delivery_Unloading']);
  const rawItems = Array.isArray(payload.items)
    ? payload.items
    : Array.isArray(payload._items)
      ? payload._items
      : Array.isArray(payload.Items) ? payload.Items : [];
  const items = rawItems.slice(0, 100).map((value) => {
    const item = toRecord(value);
    return {
      quantity: Math.min(100_000, safeNumber(item.qty ?? item.Qty ?? item.quantity ?? item.Quantity, 1)),
      type: safeText(item.type || item.Type || item.packageType || item.PackageType || 'Carton', 80),
      weight: safeNumber(item.weight ?? item.Weight ?? item.deadWeight),
      length: safeNumber(item.length ?? item.Length),
      width: safeNumber(item.width ?? item.Width),
      height: safeNumber(item.height ?? item.Height),
    };
  });
  return {
    pickup,
    delivery,
    referenceNumber: normalizeReferenceNumber(payload.referenceNumber || shipment.referenceNumber),
    freightType: safeText(payload.freightType || payload.packageType || shipment.freightType || 'General Freight', 100),
    items,
    additionalDetails: toRecord(safeDetailValue(payload)),
  };
}

function quoteCandidates(response) {
  if (Array.isArray(response)) return { key: null, quotes: response, fallbackProvider: '' };
  const root = toRecord(response);
  const fallbackProvider = firstText(root, ['portal', 'carrier', 'provider']);
  for (const key of ['quotes', 'results', 'rates']) {
    if (Array.isArray(root[key])) return { key, quotes: root[key], fallbackProvider };
  }
  if (Array.isArray(root.data)) return { key: 'data', quotes: root.data, fallbackProvider };
  if (
    root.provider || root.carrier || root.priceInc !== undefined ||
    root.priceEx !== undefined || root.price_inc !== undefined || root.price_ex !== undefined ||
    root.exGst !== undefined || root.incGst !== undefined || root.totalExGst !== undefined ||
    root.totalIncGst !== undefined || root.TotalPrice !== undefined || root.cost !== undefined
  ) return { key: null, quotes: [root], fallbackProvider };
  return { key: null, quotes: [], fallbackProvider };
}

function responseWithSafeQuotes(response, key, quotes) {
  return safeQuoteResponse(response, key, quotes);
}

async function customerQuoteResponse(req, res, next) {
  const send = res.send.bind(res);
  let sent = false;
  const failSafely = (status) => {
    if (sent) return res;
    sent = true;
    res.status(status).type('application/json');
    return send(JSON.stringify({ error: 'Unable to retrieve customer selling prices.' }));
  };

  const sendSanitized = async (payload) => {
    if (sent) return res;
    sent = true;
    try {
      if (res.statusCode >= 400) {
        res.type('application/json');
        return send(JSON.stringify({ error: 'Live customer quote search failed. Please try again.' }));
      }
      const { key, quotes, fallbackProvider } = quoteCandidates(payload);
      if (!quotes.length) {
        res.type('application/json');
        return send(JSON.stringify({ success: true, quotes: [] }));
      }

      const customerId = req.customerPortal.customer.customerId;
      const marginDoc = await getRecord('customer_margin_settings', customerId);
      const services = toRecord(marginDoc?.services);
      const safeQuotes = [];
      const preparedQuotes = quotes.slice(0, 100).map((candidate) => {
        const quote = { ...toRecord(candidate) };
        if (!quote.portal && fallbackProvider) quote.portal = fallbackProvider;
        if (!quote.carrier && fallbackProvider) quote.carrier = fallbackProvider;
        return { quote, identity: serviceIdentity(quote) };
      });
      const catalog = preparedQuotes.flatMap((entry) => entry.identity ? [entry.identity] : []);

      for (const { quote, identity } of preparedQuotes) {
        const pricedQuote = priceCustomerQuote(quote, services, catalog, identity);
        if (!pricedQuote) continue;
        const {
          originalPriceEx: originalEx,
          originalPriceInc: originalInc,
          marginPercentage,
          finalPriceEx,
          finalPriceInc,
          priceAvailable,
        } = pricedQuote;
        let quoteToken = null;
        if (priceAvailable && identity && marginPercentage !== null) {
          quoteToken = crypto.randomBytes(32).toString('hex');
          const expiresAt = Date.now() + 30 * 60 * 1000;
          await saveRecord('customer_quote_tokens', quoteToken, {
            uid: req.customerPortal.uid,
            customerId,
            customerDocId: req.customerPortal.customer.id,
            shipment: safeShipment(req.body),
            service: identity,
            originalCarrierPriceEx: originalEx,
            originalCarrierPriceInc: originalInc,
            marginPercentage,
            finalPriceEx,
            finalPriceInc,
            transit: safeText(quote.transit || quote.transitTime || quote.eta || quote.EstimatedDelivery, 120),
            expiresAt,
            createdAt: new Date().toISOString(),
          });
        }

        const source = { ...quote, ...toRecord(quote.raw) };
        const carrierName = safeText(identity?.carrierName ||
          firstText(source, ['actualCarrierName', 'carrierName', 'CarrierName', 'provider', 'providerName', 'carrier']) ||
          fallbackProvider || 'Carrier');
        const serviceName = safeText(identity?.serviceName ||
          firstText(source, ['serviceName', 'service', 'carrierServiceName', 'ServiceName']) || 'Service');
        safeQuotes.push({
          carrier: carrierName,
          portal: safeText(identity?.providerName || fallbackProvider || carrierName),
          service: serviceName,
          serviceName,
          priceEx: priceAvailable ? finalPriceEx : null,
          priceInc: priceAvailable ? finalPriceInc : null,
          priceAvailable,
          transit: text(quote.transit || quote.transitTime || quote.eta || quote.EstimatedDelivery),
          quoteToken,
        });
      }

      res.type('application/json');
      return send(JSON.stringify(responseWithSafeQuotes(payload, key, safeQuotes)));
    } catch (error) {
      console.error('[Customer Portal] Failed to sanitize freight quote results:', error);
      sent = false;
      return failSafely(503);
    }
  };

  res.json = (payload) => {
    void sendSanitized(payload);
    return res;
  };
  res.send = (payload) => {
    if (typeof payload === 'string') {
      try {
        return sendSanitized(JSON.parse(payload));
      } catch {
        return failSafely(res.statusCode >= 400 ? res.statusCode : 502);
      }
    }
    return sendSanitized(payload);
  };

  return next();
}

async function ensureQuoteRequestStore(req, res, next) {
  try {
    if (!req.customerPortal) return sendError(res, 403, 'An active customer portal account is required.');
    return next();
  } catch (error) {
    console.error('[Customer Portal] Request validation failed:', error);
    return sendError(res, 500, 'Unable to process this quote request.');
  }
}

router.use('/freight', requireActiveCustomer, (req, res, next) => {
  if (req.method !== 'POST' || !isCustomerQuotePath(req.path)) {
    return sendError(res, 404, 'Customer freight endpoint not found.');
  }
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return sendError(res, 400, 'Shipment details are required.');
  }
  if (!normalizeReferenceNumber(req.body.referenceNumber || toRecord(req.body.shipment).referenceNumber)) {
    return sendError(res, 400, 'A shipment reference number is required.');
  }
  return next();
}, customerQuoteRateLimiter, customerQuoteResponse, freightQuoteRouter);

router.get('/profile', requireActiveCustomer, async (req, res) => {
  const { customer } = req.customerPortal;
  try {
    const marginSettings = await getRecord('customer_margin_settings', customer.customerId);
    return res.json({
      customerName: customer.customerName,
      companyName: customer.companyName || '',
      email: customer.email,
      carrierMargins: customerMarginSummaries(marginSettings?.services),
    });
  } catch (error) {
    console.error('[Customer Portal] Unable to load customer carrier margins:', error);
    return sendError(res, 503, 'Customer carrier margins are temporarily unavailable.');
  }
});

router.post('/quote-requests', requireActiveCustomer, requestRateLimiter, ensureQuoteRequestStore, async (req, res) => {
  try {
    const { customer, uid } = req.customerPortal;
    if (req.body?.action === 'save') {
      const quoteToken = typeof req.body.quoteToken === 'string' ? req.body.quoteToken : '';
      if (!/^[a-f0-9]{64}$/.test(quoteToken)) {
        return sendError(res, 400, 'Select a valid customer quote before saving it.');
      }

      const quote = await getRecord('customer_quote_tokens', quoteToken);
      if (
        !quote ||
        quote.uid !== uid ||
        quote.customerId !== customer.customerId ||
        quote.customerDocId !== customer.id ||
        !Number.isFinite(quote.expiresAt) ||
        quote.expiresAt < Date.now()
      ) return sendError(res, 400, 'This quote has expired. Run a fresh quote search.');

      const existing = await getRecord('customer_quote_requests', quoteToken);
      if (existing) {
        if (existing.userId === uid && existing.status === 'saved') {
          return res.json({ success: true, quoteId: quoteToken });
        }
        return sendError(res, 409, 'This quote has already been saved or submitted.');
      }

      const referenceNumber = safeText(toRecord(quote.shipment).referenceNumber, 100);
      if (!referenceNumber) {
        return sendError(res, 400, 'This quote has no shipment reference number. Run a new quote search.');
      }

      const now = new Date().toISOString();
      await saveRecord('customer_quote_requests', quoteToken, {
        userId: uid,
        customerId: customer.customerId,
        customerDocId: customer.id,
        customerName: customer.customerName,
        customerEmail: req.user.email,
        customerCompanyName: customer.companyName || '',
        customerPhone: customer.phone || '',
        referenceNumber,
        quoteToken,
        shipment: quote.shipment,
        selectedQuote: {
          carrier: quote.service.carrierName,
          service: quote.service.serviceName,
          priceEx: quote.finalPriceEx,
          priceInc: quote.finalPriceInc,
          transit: quote.transit || '',
        },
        sender: {},
        receiver: {},
        status: 'saved',
        adminNotes: '',
        createdAt: now,
        updatedAt: now,
      });
      await saveRecord('customer_quote_tokens', quoteToken, {
        savedAt: now,
        quoteRequestId: quoteToken,
      }, true);
      return res.status(201).json({ success: true, quoteId: quoteToken });
    }

    const quoteRequestId = typeof req.body?.quoteRequestId === 'string' ? req.body.quoteRequestId : '';
    if (!/^[a-f0-9]{64}$/.test(quoteRequestId)) {
      return sendError(res, 400, 'Open Book Now from one of your saved quotes.');
    }
    const sender = normalizeBookingParty(req.body?.bookingDetails?.sender);
    const receiver = normalizeBookingParty(req.body?.bookingDetails?.receiver);
    if (!sender || !receiver) {
      return sendError(res, 400, 'Enter complete and valid sender and receiver contact details.');
    }

    const savedQuote = await getRecord('customer_quote_requests', quoteRequestId);
    if (
      !savedQuote ||
      savedQuote.userId !== uid ||
      savedQuote.customerId !== customer.customerId ||
      savedQuote.customerDocId !== customer.id ||
      savedQuote.status !== 'saved' ||
      savedQuote.quoteToken !== quoteRequestId
    ) return sendError(res, 400, 'This saved quote is unavailable or has already been submitted.');

    const now = new Date().toISOString();
    await saveRecord('customer_quote_requests', quoteRequestId, {
      sender,
      receiver,
      status: 'pending',
      submittedAt: now,
      updatedAt: now,
    }, true);
    await saveRecord('customer_quote_tokens', quoteRequestId, { requestedAt: now }, true);

    return res.status(201).json({ success: true, requestId: quoteRequestId });
  } catch (error) {
    console.error('[Customer Portal] Failed to submit quote request:', error);
    return sendError(res, 503, 'Unable to submit your quote request. Please try again.');
  }
});

export { accountRouter as customerAccountRouter };
export default router;
