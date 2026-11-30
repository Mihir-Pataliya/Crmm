import express from 'express';
import rateLimit from 'express-rate-limit';
import {  requireFirebaseAuth  } from '../security.js';
import {  admin  } from '../firebaseAdmin.js';
import {  sendSlackNotification  } from '../slack.js';
const router = express.Router();

const clientErrorLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  message: { error: 'Too many error reports from this client.' }
});

// ─── Client Error Logging ─────────────────────────────────────────────────
router.post('/error', clientErrorLimiter, (req, res) => {
  const errMsg = typeof req.body?.error === 'string' ? req.body.error.slice(0, 500) : 'Unknown error';
  const compStack = typeof req.body?.componentStack === 'string' ? req.body.componentStack.slice(0, 500) : 'Unknown';
  console.error('[Client Error Logging]', { error: errMsg, component: compStack });
  sendSlackNotification(`*[Frontend Crash]*\nMessage: ${errMsg}\nComponent: ${compStack}`).catch(console.error);
  res.json({ success: true });
});

// ─── Structured Client Logging ────────────────────────────────────────────
router.post('/info', requireFirebaseAuth, async (req, res) => {
  const { levelName, message, context, url, timestamp } = req.body;

  try {
    await admin.firestore().collection('logs').add({
      uid: req.uid,
      level: levelName,
      message,
      context,
      url,
      timestamp: new Date(timestamp),
      createdAt: new Date()
    });

    if (levelName === 'error') {
      sendSlackNotification(`🚨 *[ERROR]* User ${req.uid}\n${message}\nURL: ${url}`).catch(() => {});
    }

    res.json({ success: true });
  } catch (err) {
    console.error('[Logging] Failed to store log:', err.message);
    res.status(500).json({ error: 'Failed to store log' });
  }
});


export default router;
