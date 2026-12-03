// IMPORTANT: this side-effect import MUST remain the first import in this file.
// ES module imports are hoisted — every other import below (routes, security,
// firebaseAdmin, …) is fully evaluated before this module's body runs. Loading
// the .env files from a module that is itself imported first guarantees
// process.env is populated before any route module reads it at load time
// (e.g. the Twilio config snapshot in server/routes/twilio.js). Inlining the
// loader in this module's body instead silently breaks all env-based config.
import './env.js';

import { installOneWorldFetchGuard } from './integrations/oneWorldRealBooking.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import Stripe from 'stripe';
import crypto from 'crypto';
import twilio from 'twilio';
import {  requireFirebaseAuth, requireAdmin  } from './security.js';
import adminRouter from './admin.js';
import {  sendSlackNotification  } from './slack.js';
import {  createProxyMiddleware  } from 'http-proxy-middleware';
import {  admin, hasFirestore  } from './firebaseAdmin.js';
import {  broadcastToAll, addClient, removeClient  } from './sse.js';
import {  upsertDocument  } from './firebaseRest.js';
import freightQuoteRouter from './freightQuoting.js';
import logsRouter from './routes/logs.js';
import microsoftRouter from './routes/microsoft.js';
import stripeRouter from './routes/stripe.js';
import twilioRouter, { startTwilioRecordingSyncWorker } from './routes/twilio.js';
import whatsappRouter from './routes/whatsapp.js';
import proxiesRouter from './routes/proxies.js';
import emailRouter from './routes/email.js';
import leadsRouter from './routes/leads.js';
import contactsRouter from './routes/contacts.js';
import oneWorldBookingRouter from './routes/oneWorldBooking.js';
import employeeTasksRouter from './routes/employeeTasks.js';
import customerPortalRouter, {
  customerAccountRouter,
  requireCustomerManager
} from './routes/customerPortal.js';

installOneWorldFetchGuard();

// ─── ENVIRONMENT VARIABLE VALIDATION ────────────────────────────────────
const REQUIRED_ENV_VARS = [
  'STRIPE_SECRET_KEY',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'FRONTEND_URL'
];

const missingVars = REQUIRED_ENV_VARS.filter(v => !process.env[v]);
if (missingVars.length > 0 && process.env.NODE_ENV === 'production') {
  console.error('❌ CRITICAL: Missing required environment variables:', missingVars.join(', '));
  console.error('Server is missing configuration but will attempt to start. Some routes may fail.');
}
if (missingVars.length > 0) {
  console.warn('⚠️ Missing env vars (dev mode allows this):', missingVars.join(', '));
}
console.log('✅ Environment validation complete');

const app = express();
app.set('trust proxy', 1);
const configuredOrigins = [
  ...(process.env.FRONTEND_URL || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
  ...(process.env.FRONTEND_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
];

const allowedOrigins = new Set([
  ...configuredOrigins,
  'https://uwegrow.com.au',
  'https://www.uwegrow.com.au',
  'http://uwegrow.com.au',
  'http://www.uwegrow.com.au',
  'capacitor://localhost',
  'ionic://localhost',
  'http://localhost',
  'https://localhost'
]);
if (process.env.VERCEL_URL) allowedOrigins.add(`https://${process.env.VERCEL_URL}`);
if (process.env.NODE_ENV !== 'production') {
  allowedOrigins.add('http://localhost:5173');
  allowedOrigins.add('http://127.0.0.1:5173');
}

function isAllowedOrigin(origin) {
  if (!origin) return true;
  // Always permit mobile app origins (Capacitor Android / iOS)
  if (
    origin === 'capacitor://localhost' ||
    origin === 'ionic://localhost' ||
    origin === 'http://localhost' ||
    origin === 'https://localhost' ||
    origin.startsWith('capacitor://') ||
    origin.startsWith('ionic://')
  ) {
    return true;
  }
  if (process.env.NODE_ENV !== 'production' || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return true;
  }
  if (allowedOrigins.has(origin)) return true;

  try {
    const parsed = new URL(origin);
    const host = parsed.hostname;

    // Strict domain check: exact uwegrow.com.au or proper subdomain
    if (host === 'uwegrow.com.au' || host.endsWith('.uwegrow.com.au')) {
      return true;
    }

    // Only allow designated project-crm deployments on vercel.app, never arbitrary third-party vercel apps
    if (host === 'project-crm-main.vercel.app' || /^project-crm-[a-z0-9-]+\.vercel\.app$/.test(host)) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

// ─── SECURITY HEADERS & CORS ────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

const corsMiddleware = cors({
  origin(origin, callback) {
    if (isAllowedOrigin(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin']
});

app.use(corsMiddleware);
app.options(/.*/, corsMiddleware);


// General API rate limiter for defense-in-depth
const apiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1500,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  message: { error: 'Too many requests from this IP address, please try again later.' }
});
app.use('/api', apiRateLimiter);

// Save the exact raw request bytes on every request (as req.rawBody) BEFORE
// parsing, so Twilio webhook signatures can be verified against the exact
// payload Twilio signed. Parsing itself is unchanged.
const saveRawBody = (req, res, buf) => {
  if (buf && buf.length) {
    req.rawBody = buf.toString('utf8');
  }
};
app.use(express.json({ verify: saveRawBody }));
app.use(express.urlencoded({ extended: true, verify: saveRawBody }));

// Proxies for third-party APIs (replaces Vite proxy in production).
// Mounted once at /api — routes/proxies.js defines /oneworld and /bigpost.
// (The old inline /api/oneworld/*any and /api/bigpost/*any handlers were
// removed: registered after this mount, they were shadowed and never ran.)
app.use('/api', proxiesRouter);

app.use('/api/admin', adminRouter);
app.use('/api/customer', requireFirebaseAuth, customerPortalRouter);
app.use('/api/customer-accounts', requireFirebaseAuth, requireCustomerManager, customerAccountRouter);
app.use('/api/v3/booking', requireFirebaseAuth, oneWorldBookingRouter);
app.use('/api/employee-tasks', employeeTasksRouter);
app.use('/api/freight', requireFirebaseAuth, freightQuoteRouter);

const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY;
const STRIPE_CLIENT_ID  = process.env.STRIPE_CLIENT_ID;
const FRONTEND_URL      = process.env.FRONTEND_URL || 'http://localhost:5173';
const PORT              = process.env.PORT || 3001;
const BACKEND_URL       = process.env.BACKEND_URL || `http://localhost:${PORT}`;
const SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'User.Read',
  'User.ReadBasic.All',
  'Contacts.Read',
  'Mail.Read',
  'Mail.ReadWrite',
  'Mail.Send',
  'Calendars.ReadWrite',
  'OnlineMeetings.ReadWrite',
  'Chat.Read',
  'Chat.ReadWrite',
  'Presence.Read',
  'Presence.Read.All'
];

// In-memory OAuth sessions (for Connect flow)
const sessions = new Map();

function safeJsonForHtml(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (char) => ({
    '<': '\\u003c',
    '>': '\\u003e',
    '&': '\\u0026',
    '\u2028': '\\u2028',
    '\u2029': '\\u2029'
  }[char]));
}

// Hardcoded TELEPHONY_MAP and TELEPHONY_UID_MAP removed. 
// Numbers are now dynamically resolved via Firestore 'users' collection using 'assignedNumber'.


// ─── Health check ──────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    mode: STRIPE_CLIENT_ID ? 'oauth' : 'direct',
    stripeConfigured: !!STRIPE_SECRET_KEY,
    time: new Date().toISOString(),
  });
});

app.use('/api/logs', logsRouter);
app.use('/api/microsoft', microsoftRouter);
app.use('/api/stripe', stripeRouter);
app.use('/api/twilio', twilioRouter);
app.use('/api/email', emailRouter);
app.use('/api/leads', leadsRouter);
app.use('/api/contacts', contactsRouter);

// ─── Slack Notification Events ──────────────────────────────────────────────
app.post('/api/slack/notify-event', requireFirebaseAuth, async (req, res) => {
  const { eventType, data, webhookUrl } = req.body;
  try {
    if (eventType === 'deal_won') {
      const { dealName, amount, owner } = data;
      await sendSlackNotification(webhookUrl, `🎉 *Deal Won!* 🚀\n*${dealName}* was just closed for *$${Number(amount).toLocaleString()}* by ${owner || 'a team member'}!`);
    } else if (eventType === 'task_overdue') {
      const { taskTitle, assignedTo } = data;
      await sendSlackNotification(webhookUrl, `⚠️ *Task Overdue:*\n*${taskTitle}* (Assigned to: ${assignedTo || 'Unassigned'})`);
    } else if (eventType === 'new_contact') {
      const { contactName, company } = data;
      await sendSlackNotification(webhookUrl, `👤 *New Contact Created:*\n*${contactName}* from *${company || 'Unknown Company'}* was added to the CRM.`);
    } else if (eventType === 'new_job') {
      const { jobRef, shipper, carrier, origin, destination, assignedTo } = data;
      const originStr = origin ? origin : 'Unknown Origin';
      const destStr = destination ? destination : 'Unknown Destination';
      await sendSlackNotification(webhookUrl, `🚚 *New Load Booked!* 🚀\nJob *${jobRef}* from *${originStr}* to *${destStr}* (Shipper: ${shipper || 'Unknown'}) was just created by *${assignedTo || 'a team member'}*.`);
    }
    res.json({ success: true });
  } catch (err) {
    console.error('[Slack Notify Error]', err);
    res.status(500).json({ error: 'Failed to send Slack notification' });
  }
});

app.use('/api/whatsapp', whatsappRouter);

// ─── SSE: realtime events for browsers ─────────────────────────────────────
// EventSource cannot send Authorization headers, so clients pass the Firebase
// ID token as ?idToken= (allowlisted for this path in security.js). The
// registry in server/sse.js delivers whatsapp_qr / whatsapp_status /
// whatsapp_message and telephony events to the right user's open tabs.
app.get('/api/sse', requireFirebaseAuth, (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(`data: ${JSON.stringify({ type: 'connected', uid: req.uid })}\n\n`);
  const client = { res, uid: req.uid };
  addClient(client);
  const heartbeat = setInterval(() => {
    try { res.write(': heartbeat\n\n'); } catch (_) {}
  }, 25000);
  req.on('close', () => {
    clearInterval(heartbeat);
    removeClient(client);
  });
});

// Global express error handler for structured error responses
app.use((err, req, res, next) => {
  console.error('[API Uncaught Error]:', err);
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({
    error: err.message || 'Internal Server Error',
    status: err.status || 500
  });
});

// ─── Start ─────────────────────────────────────────────────────────────────
const port = process.env.PORT || 3001;
let serverInstance = null;
if (!process.env.VERCEL || process.env.VERCEL !== '1') {
  serverInstance = app.listen(port, () => {
    console.log(`\n🚀 GrowthCRM Backend → http://localhost:${port}`);
    console.log(`   Mode: ${process.env.STRIPE_CLIENT_ID ? '🔗 OAuth (multi-account)' : '🔑 Direct (single account)'}`);
    console.log(`   Stripe: ${process.env.STRIPE_SECRET_KEY ? '✅ Configured' : '❌ Missing STRIPE_SECRET_KEY'}\n`);
    startTwilioRecordingSyncWorker();
  });

  serverInstance.on('error', (err) => {
    console.error('❌ SERVER EXPRESS LISTEN ERROR:', err);
  });
}

// ─── PROCESS SAFETY NET ────────────────────────────────────────────────────
// A single failed async operation must never kill the whole backend. (Example:
// the Twilio SDK's list() discards an internal promise, so a first-page
// failure surfaces as an unhandled rejection that route-level try/catch
// cannot intercept.) Log it with its stack and keep serving.
// uncaughtException is intentionally left unhandled — fail fast on
// truly synchronous bugs.
process.on('unhandledRejection', (reason) => {
  console.error('[Process] Unhandled promise rejection — server kept alive:', reason);
});

export default app;
