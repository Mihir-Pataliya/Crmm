import express from 'express';
const router = express.Router();
import { admin, initialized } from './firebaseAdmin.js';
import { requireFirebaseAuth, requireAdmin } from './security.js';
import { sendSlackNotification } from './slack.js';
import firebaseEnvironment from './firebaseEnvironment.cjs';

const ALLOWED_ROLES = new Set(['admin', 'team_lead', 'sales_rep', 'support_agent', 'viewer', 'it_admin']);

const { isProduction, authApiBaseUrl } = firebaseEnvironment;
const FIREBASE_API_KEY = process.env.VITE_FIREBASE_API_KEY || process.env.FIREBASE_API_KEY || (isProduction ? '' : 'demo-key');

// ─── Firebase Auth REST: create user ────────────────────────────────────────
async function createFirebaseUserREST({ email, password, displayName }) {
  const url = `${authApiBaseUrl}/v1/accounts:signUp?key=${FIREBASE_API_KEY}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, displayName, returnSecureToken: false })
  });
  const data = await res.json();
  if (!res.ok) {
    const msg = data?.error?.message || 'Firebase user creation failed';
    throw new Error(msg);
  }
  // localId is the Firebase UID
  return data.localId;
}

// ─── Firestore REST: write user document ────────────────────────────────────
function toFSValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean')       return { booleanValue: v };
  if (typeof v === 'number')        return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v))             return { arrayValue: { values: v.map(toFSValue) } };
  if (typeof v === 'object')        return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, val]) => [k, toFSValue(val)])) } };
  return { stringValue: String(v) };
}

async function writeFirestoreDocREST(collection, docId, data) {
  // Use API key based Firestore REST — public write guarded by security rules
  // This requires the users/{uid} doc to be writable by admins via rules.
  // Alternatively we use the Admin SDK if available.
  if (initialized) {
    await admin.firestore().collection(collection).doc(docId).set(data, { merge: true });
    return;
  }
  // Fallback: Firestore REST unauthenticated (will be blocked by rules in production)
  // In this case we skip the Firestore write — the Firebase Auth user is still created.
  // The user profile will be created on first login via the client SDK.
  console.warn('[Admin] Firebase Admin SDK not initialized — Firestore user profile write skipped. Profile will be created on first login.');
}

// ─── Create employee user route (Admin only) ─────────────────────────────────
router.post('/create-user', requireFirebaseAuth, requireAdmin, async (req, res) => {
  const { name, email, password, role, phoneExtension, assignedNumber } = req.body;
  const safeEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const safeName  = typeof name  === 'string' ? name.trim()              : '';

  if (!safeName || !safeEmail || !role) {
    return res.status(400).json({ error: 'Missing required fields: name, email, role' });
  }
  if (!safeEmail.includes('@')) {
    return res.status(400).json({ error: 'Invalid email address' });
  }
  if (!ALLOWED_ROLES.has(role)) {
    return res.status(400).json({ error: 'Invalid role' });
  }
  if (!FIREBASE_API_KEY) {
    return res.status(500).json({ error: 'Firebase API key not configured on server. Contact IT admin.' });
  }

  // Generate a secure temporary password if not provided
  const tempPwd = password && password.length >= 8
    ? password
    : Array.from(crypto.getRandomValues(new Uint8Array(16)))
        .map(b => '0123456789ABCDEFGHIJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz!@#$'[b % 64])
        .join('');

  try {
    // 1. Create user in Firebase Auth via REST (no Admin SDK needed)
    const uid = await createFirebaseUserREST({
      email: safeEmail,
      password: tempPwd,
      displayName: safeName
    });

    // 2. Write Firestore profile (Admin SDK if available, silent skip otherwise)
    const profileData = {
      uid,
      name: safeName,
      email: safeEmail,
      role,
      status: 'active',
      createdAt: new Date().toISOString(),
      invitedBy: req.uid || 'admin',
      phoneExtension: phoneExtension ? String(phoneExtension).trim() : null,
      assignedNumber: assignedNumber ? String(assignedNumber).trim() : null
    };
    await writeFirestoreDocREST('users', uid, profileData);

    res.json({ success: true, user: { uid, name: safeName, email: safeEmail, role } });

    // Async Slack notification
    sendSlackNotification(
      `🎉 *New User Invited*\nName: ${safeName}\nEmail: ${safeEmail}\nRole: ${role}`
    ).catch(() => {});

  } catch (err) {
    console.error('[Admin API] Failed to create user:', err.message);
    // Translate Firebase Auth REST error codes to friendly messages
    const msg = err.message === 'EMAIL_EXISTS'
      ? 'An account with this email already exists.'
      : err.message === 'WEAK_PASSWORD : Password should be at least 6 characters'
      ? 'Password is too weak. Please use a stronger password.'
      : err.message || 'Failed to create user';
    res.status(500).json({ error: msg });
  }
});

// ─── Configure Slack Webhook (Admin only) ────────────────────────────────────
router.post('/integrations/slack', requireFirebaseAuth, requireAdmin, async (req, res) => {
  const { webhookUrl } = req.body;
  if (!webhookUrl || !webhookUrl.startsWith('https://hooks.slack.com/')) {
    return res.status(400).json({ error: 'Invalid Slack Webhook URL' });
  }
  try {
    if (!initialized) return res.status(500).json({ error: 'Firebase Admin SDK not configured on this server.' });
    await admin.firestore().collection('settings').doc('integrations').set({
      slackWebhookUrl: webhookUrl,
      updatedAt: new Date().toISOString(),
      updatedBy: req.uid
    }, { merge: true });
    res.json({ success: true });
  } catch (err) {
    console.error('[Admin API] Failed to save Slack webhook:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── Configure WhatsApp Green-API credentials (Admin only) ───────────────────
router.post('/integrations/whatsapp', requireFirebaseAuth, requireAdmin, async (req, res) => {
  const { idInstance, apiTokenInstance } = req.body;
  if (!idInstance || !apiTokenInstance) {
    return res.status(400).json({ error: 'Missing idInstance or apiTokenInstance' });
  }
  try {
    const cleanId    = idInstance.trim();
    const cleanToken = apiTokenInstance.trim();

    if (initialized) {
      await admin.firestore().collection('settings').doc('integrations').set({
        whatsapp: { idInstance: cleanId, apiTokenInstance: cleanToken, updatedAt: new Date().toISOString(), updatedBy: req.uid }
      }, { merge: true });
    }

    // Auto-configure Green-API webhook
    const protocol   = req.secure || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    const webhookUrl = `${protocol}://${req.headers.host}/api/whatsapp/webhook`;
    try {
      const setRes = await fetch(`https://api.green-api.com/waInstance${cleanId}/setSettings/${cleanToken}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ webhookUrl, incomingWebhook: 'yes', stateWebhook: 'yes', outgoingWebhook: 'yes' })
      });
      if (!setRes.ok) console.warn(`[Admin API] Green-API setSettings failed: ${setRes.status}`);
    } catch (webhookErr) {
      console.error('[Admin API] Green-API webhook config failed:', webhookErr.message);
    }

    res.json({ success: true });
  } catch (err) {
    console.error('[Admin API] Failed to save WhatsApp credentials:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── Disconnect WhatsApp (Admin only) ────────────────────────────────────────
router.delete('/integrations/whatsapp', requireFirebaseAuth, requireAdmin, async (req, res) => {
  try {
    if (!initialized) return res.status(500).json({ error: 'Firebase Admin SDK not configured.' });
    await admin.firestore().collection('settings').doc('integrations').set({ whatsapp: null }, { merge: true });
    res.json({ success: true });
  } catch (err) {
    console.error('[Admin API] Failed to delete WhatsApp credentials:', err.message);
    res.status(500).json({ error: err.message });
  }
});

export default router;
