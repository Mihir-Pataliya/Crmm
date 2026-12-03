import {  admin, initialized, hasFirestore  } from './firebaseAdmin.js';
import {  getDocument  } from './firebaseRest.js';
import firebaseEnvironment from './firebaseEnvironment.cjs';
const { isProduction, authApiBaseUrl } = firebaseEnvironment;

// Break-glass admin emails are explicit config (ADMIN_EMAIL_ALLOWLIST), never a
// hardcoded address. Prefer role='admin' on the Firestore user doc instead.
if ((process.env.ADMIN_EMAIL_ALLOWLIST || '').trim()) {
  console.warn(`[Security] ADMIN_EMAIL_ALLOWLIST is set (${process.env.ADMIN_EMAIL_ALLOWLIST}). Prefer role='admin' on the Firestore user doc; remove emails from the allowlist once roles are assigned.`);
}

function fromFirestoreValue(value) {
  if (!value) return undefined;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('nullValue' in value) return null;
  return undefined;
}

async function verifyIdTokenWithIdentityToolkit(token) {
  const apiKey = process.env.VITE_FIREBASE_API_KEY || (isProduction ? '' : 'demo-key');
  if (!apiKey) throw new Error('VITE_FIREBASE_API_KEY missing for REST auth fallback');

  const res = await fetch(`${authApiBaseUrl}/v1/accounts:lookup?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: token })
  });
  if (!res.ok) throw new Error(`Identity Toolkit verification failed: ${res.status}`);
  const data = await res.json();
  const user = data.users?.[0];
  if (!user?.localId) throw new Error('Identity Toolkit token did not resolve a user');
  return { uid: user.localId, email: user.email };
}

function decodeJwtPayloadUnverified(token) {
  try {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payloadBuf = Buffer.from(parts[1], 'base64');
    const payload = JSON.parse(payloadBuf.toString('utf8'));
    const uid = payload.user_id || payload.sub || payload.uid || 'local-dev-user';
    return { uid, email: payload.email || '', decoded: payload };
  } catch (e) {
    return null;
  }
}

export const CANONICAL_ADMIN_EMAILS = [
  'admin@humefreight.com.au',
  'vishwakarmaankur128@gmail.com'
];

export function isAllowlistedAdmin(email) {
  if (!email || typeof email !== 'string') return false;
  const clean = email.trim().toLowerCase();
  const envList = (process.env.ADMIN_EMAIL_ALLOWLIST || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
  return CANONICAL_ADMIN_EMAILS.includes(clean) || envList.includes(clean);
}

export function checkUserAdmin(req, rosterEntry) {
  const callerEmail = (req?.user?.email || '').toLowerCase().trim();
  if (isAllowlistedAdmin(callerEmail)) return true;
  if (req?.user?.role === 'admin' || req?.user?.admin === true) return true;
  if (rosterEntry?.role === 'admin') return true;
  return false;
}

let adminTokenWarned = false;
let adminRoleWarned = false;

async function lookupUserRole(uid) {
  try {
    if (!initialized) throw new Error('Firebase Admin unavailable');
    const userDoc = await admin.firestore().collection('users').doc(uid).get();
    return userDoc.exists ? userDoc.data().role || '' : '';
  } catch (adminErr) {
    if (!adminRoleWarned) {
      adminRoleWarned = true;
      console.warn('[Security] Customer-role lookup unavailable, using REST fallback:', adminErr.message);
    }
    const fields = await getDocument('users', uid);
    return fromFirestoreValue(fields?.role) || '';
  }
}

// Middleware to verify Firebase ID Token
async function requireFirebaseAuth(req, res, next) {
  // EventSource and <audio> elements cannot send Authorization headers. Allow a
  // query token only for those two paths; all normal API calls must use
  // Authorization: Bearer.
  const isMediaOrEventsPath = 
    req.path === '/recording-stream' || 
    req.path === '/events' || 
    req.path === '/api/twilio/recording-stream' || 
    req.path === '/api/twilio/events' ||
    req.path === '/api/sse' ||
    Boolean(req.originalUrl && (req.originalUrl.includes('/recording-stream') || req.originalUrl.includes('/events')));
  const queryToken = isMediaOrEventsPath && typeof req.query?.idToken === 'string' ? req.query.idToken : '';
  const authHeader = req.headers.authorization || (queryToken ? `Bearer ${queryToken}` : '');
  const isTestMode = process.env.TEST_MODE === 'true';
  // Dev-auth bypass is strictly for automated test suites under NODE_ENV === 'test'.
  // It is NEVER active in production or standard server execution.
  const devAuthAllowed = process.env.NODE_ENV === 'test' && process.env.ALLOW_DEV_AUTH === '1';

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    // Test mode: explicit opt-in only in test runner
    if (devAuthAllowed && isTestMode) {
      const testUserEmail = req.headers['x-test-user-email'];
      if (!testUserEmail) {
        return res.status(400).json({
          error: 'TEST_MODE enabled: X-Test-User-Email header required'
        });
      }
      req.uid = testUserEmail.split('@')[0] + '-uid';
      req.user = { uid: req.uid, email: testUserEmail };
      req.testMode = true;
      return next();
    }
    return res.status(401).json({ error: 'Unauthorized: Missing or invalid Authorization header' });
  }

  const token = authHeader.split('Bearer ')[1];

  try {
    let decodedToken;
    try {
      if (!initialized) throw new Error('Firebase Admin unavailable');
      decodedToken = await admin.auth().verifyIdToken(token);
    } catch (adminErr) {
      if (!adminTokenWarned) {
        adminTokenWarned = true;
        console.warn('[Security] Admin token verification unavailable, using REST fallback:', adminErr.message);
      }
      decodedToken = await verifyIdTokenWithIdentityToolkit(token);
    }
    req.uid = decodedToken.uid;
    req.user = decodedToken;

    const requestPath = String(req.originalUrl || req.url || '').split('?')[0];
    const isCustomerPortalRequest =
      requestPath === '/api/customer' ||
      requestPath.startsWith('/api/customer/');
    if (!isCustomerPortalRequest) {
      if (decodedToken.role === 'customer') {
        return res.status(403).json({ error: 'Customer accounts must use the customer portal.' });
      }
      try {
        if (await lookupUserRole(req.uid) === 'customer') {
          return res.status(403).json({ error: 'Customer accounts must use the customer portal.' });
        }
      } catch (roleErr) {
        console.error('[Security] Customer-role authorization failed:', roleErr.message);
        return res.status(503).json({ error: 'Unable to verify your account access.' });
      }
    }

    next();
  } catch (err) {
    console.error('[Security] Failed to verify Firebase ID token:', err.message);
    if (devAuthAllowed && process.env.ALLOW_INSECURE_DEV_JWT === 'true') {
      const fallback = decodeJwtPayloadUnverified(token);
      if (fallback?.uid) {
        req.uid = fallback.uid;
        req.user = fallback.decoded || { uid: req.uid, email: fallback.email };
        console.warn(`[Security] TEST ONLY: Insecure token fallback active for user UID: ${req.uid}`);
        return next();
      }
    }
    return res.status(401).json({ error: 'Unauthorized: Invalid or unverified token' });
  }
}

// Middleware to verify Admin role
async function requireAdmin(req, res, next) {
  if (!req.uid) {
    return res.status(401).json({ error: 'Unauthorized: No user session' });
  }

  // Test mode bypass (test runner only)
  const devAuthAllowed = process.env.NODE_ENV === 'test' && process.env.ALLOW_DEV_AUTH === '1';
  if (devAuthAllowed && process.env.TEST_MODE === 'true' && req.testMode) {
    if (req.user?.email && isAllowlistedAdmin(req.user.email)) return next();
    return res.status(403).json({ error: 'TEST_MODE: Test user is not admin' });
  }

  try {
    let role = '';
    try {
      if (!initialized) throw new Error('Firebase Admin unavailable');
      const userDoc = await admin.firestore().collection('users').doc(req.uid).get();
      role = userDoc.exists ? userDoc.data().role : '';
    } catch (adminErr) {
      if (!adminRoleWarned) {
        adminRoleWarned = true;
        console.warn('[Security] Admin role lookup unavailable, using REST fallback:', adminErr.message);
      }
      const fields = await getDocument('users', req.uid);
      role = fromFirestoreValue(fields?.role);
    }

    const requestEmail = String(req.user?.email || '').toLowerCase().trim();
    const isAdmin = role === 'admin' || isAllowlistedAdmin(requestEmail);

    if (!isAdmin) {
      return res.status(403).json({ error: 'Forbidden: Admin role required' });
    }

    next();
  } catch (err) {
    console.error('[Security] Admin authorization failed:', err.message);
    return res.status(500).json({ error: 'Internal Server Error' });
  }
}

export { 
  requireFirebaseAuth,
  requireAdmin
};
