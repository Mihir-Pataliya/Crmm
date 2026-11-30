import express from 'express';
import { requireFirebaseAuth } from '../security.js';
import { broadcastToUser } from '../sse.js';
import { sendSlackNotification } from '../slack.js';
import { admin, hasFirestore } from '../firebaseAdmin.js';
import {
  getTwilioClient,
  findPhoneByUid,
  resolveContactByPhone,
  findOwner,
  persistTwilioRecord,
  formatToE164,
  twilioWebhookMiddleware,
  refreshAttributionMap
} from './twilio.js';

import {
  initOpenWA,
  getOpenWAStatusAsync,
  sendOpenWAMessage,
  logoutOpenWA,
  getOpenWAChats,
  getOpenWAContacts,
  getOpenWAChatMessages,
  getOpenWAProfilePicBuffer
} from '../openwaEngine.js';

const router = express.Router();

const TWILIO_WHATSAPP_NUMBER = process.env.TWILIO_WHATSAPP_NUMBER || process.env.TWILIO_PHONE_NUMBER || '+61468086400';
const WEBHOOK_BASE_URL = (process.env.WEBHOOK_BASE_URL || 'https://www.uwegrow.com.au').replace(/\/$/, '');

// Scoped broadcast: the message owner plus all admins. broadcastToAll is never
// used here — WhatsApp threads are private to the owning line.
async function broadcastToOwnerAndAdmins(ownerUid, payload) {
  const targets = [];
  if (ownerUid && ownerUid !== 'unassigned') targets.push(ownerUid);
  try {
    const map = await refreshAttributionMap();
    for (const entry of map.values()) {
      if (entry && entry.role === 'admin' && entry.uid && !targets.includes(entry.uid)) {
        targets.push(entry.uid);
      }
    }
  } catch (e) {
    console.warn('[WhatsApp Route] Admin broadcast lookup failed:', e.message);
  }
  const seen = new Set();
  for (const uid of targets) {
    if (seen.has(uid)) continue;
    seen.add(uid);
    broadcastToUser(uid, 'whatsapp_message', payload);
  }
}

// ─── Helper: Fetch WhatsApp messages from Firestore ─────────────────────────
async function getFirestoreWhatsAppMessages(chatId = null) {
  if (!hasFirestore) return [];
  try {
    const db = admin.firestore();
    const q = db.collection('messages').where('source', 'in', ['WhatsApp Hub', 'WhatsApp Webhook', 'Twilio WhatsApp']);
    const snap = await q.get();
    let msgs = snap.docs.map(d => ({ id: d.id, ...d.data() }));

    if (chatId) {
      const cleanTarget = chatId.replace(/[^\d]/g, '');
      msgs = msgs.filter(m => {
        const cleanMsgPhone = (m.phoneNumber || '').replace(/[^\d]/g, '');
        return cleanMsgPhone === cleanTarget || (cleanTarget.length >= 8 && cleanMsgPhone.endsWith(cleanTarget.slice(-8)));
      });
    }

    msgs.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    return msgs;
  } catch (err) {
    console.warn('[WhatsApp Route] Firestore read error:', err.message);
    return [];
  }
}

// ─── Status Endpoint ────────────────────────────────────────────────────────
router.get('/status', requireFirebaseAuth, async (req, res) => {
  try {
    // Report the caller's OWN OpenWA session honestly. This endpoint used to
    // fabricate connected:true ('ACTIVE_WEB'), which made the frontend hide
    // the QR pairing screen forever — reps could never pair their WhatsApp.
    let openWaState = { connected: false, status: 'DISCONNECTED' };
    try {
      openWaState = await getOpenWAStatusAsync(req.uid);
    } catch (_) {}

    const isConnected = Boolean(openWaState.connected);

    res.json({
      connected: isConnected,
      status: openWaState.status || (isConnected ? 'READY' : 'DISCONNECTED'),
      provider: isConnected ? 'openwa' : 'none',
      senderNumber: TWILIO_WHATSAPP_NUMBER,
      qrCode: openWaState.qrCode || null,
      clientInfo: isConnected ? openWaState.clientInfo : null,
      error: openWaState.error || null
    });
  } catch (err) {
    console.error('[WhatsApp Route] /status error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── Connect / Launch Endpoint ─────────────────────────────────────────────
router.post('/connect', requireFirebaseAuth, async (req, res) => {
  try {
    const result = await initOpenWA(req.uid);
    res.json({
      success: true,
      connected: Boolean(result.connected),
      status: result.status || 'INITIALIZING',
      qrCode: result.qrCode || null,
      clientInfo: result.clientInfo || null,
      error: result.error || null
    });
  } catch (err) {
    console.error('[WhatsApp Route] /connect error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── Send Message Endpoint (Proper WhatsApp: OpenWA + Twilio WhatsApp + Direct Web Bridge) ─
router.post('/send', requireFirebaseAuth, async (req, res) => {
  const { chatId, phone, message } = req.body;
  const target = chatId || phone;

  if (!target || !message) {
    return res.status(400).json({ error: 'Missing target phone/chatId or message content.' });
  }

  const cleanPhone = target.replace(/[^\d]/g, '');
  const targetPhone = formatToE164(target);
  const msgId = `wa_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const { name: contactName } = await resolveContactByPhone(targetPhone);

  const baseRecord = {
    id: msgId,
    phoneNumber: targetPhone,
    contactName: contactName || targetPhone,
    direction: 'outbound',
    timestamp: new Date().toISOString(),
    text: message.trim(),
    type: 'text',
    channel: 'whatsapp',
    status: 'sent',
    userId: req.uid || 'unassigned',
    source: 'WhatsApp Hub',
    error: null
  };

  // 1. If OpenWA session is connected, attempt headless send
  try {
    const openWaStatus = await getOpenWAStatusAsync(req.uid).catch(() => null);
    if (openWaStatus?.connected) {
      const owaRes = await sendOpenWAMessage(target, message, req.uid);
      if (owaRes?.success || owaRes?.id) {
        const finalId = owaRes.id || msgId;
        const record = { ...baseRecord, id: finalId, channel: 'openwa' };
        await persistTwilioRecord('messages', finalId, record);
        await broadcastToOwnerAndAdmins(req.uid, { chatId: targetPhone, message: record });
        return res.json({ success: true, id: finalId, channel: 'openwa', record });
      }
    }
  } catch (owaErr) {
    console.warn('[WhatsApp Route] OpenWA send attempt note:', owaErr.message);
  }

  // 2. If Twilio has an active WhatsApp channel configured, attempt send
  const twilioClient = getTwilioClient(true);
  if (twilioClient) {
    const senderPhone = (await findPhoneByUid(req.uid)) || TWILIO_WHATSAPP_NUMBER;
    const formattedSender = formatToE164(senderPhone);
    const twilioTo = `whatsapp:${targetPhone}`;
    const twilioFrom = `whatsapp:${formattedSender}`;

    try {
      const msgResult = await twilioClient.messages.create({
        from: twilioFrom,
        to: twilioTo,
        body: message.trim(),
        // Delivery receipts update messages/{sid}.status via the shared handler.
        statusCallback: `${WEBHOOK_BASE_URL}/api/twilio/sms-webhook`
      });
      console.log(`[Twilio WhatsApp] Sent message from ${twilioFrom} to ${twilioTo}, SID: ${msgResult.sid}`);
      const record = { ...baseRecord, id: msgResult.sid, channel: 'twilio_whatsapp' };
      await persistTwilioRecord('messages', msgResult.sid, record);
      await broadcastToOwnerAndAdmins(req.uid, { chatId: targetPhone, message: record });
      return res.json({ success: true, id: msgResult.sid, channel: 'whatsapp', record });
    } catch (twErr) {
      console.warn(`[Twilio WhatsApp] Direct send note (${twErr.code}): ${twErr.message}`);
      // NOTE: Never fall back to SMS — the user requested proper WhatsApp delivery.
    }
  }

  // 3. Official WhatsApp Web Universal Direct Bridge
  // Saves record to CRM Firestore and opens WhatsApp Web directly with recipient & message pre-filled
  const whatsappUrl = `https://web.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(message.trim())}`;
  const record = {
    ...baseRecord,
    channel: 'whatsapp_web',
    source: 'WhatsApp Web'
  };

  await persistTwilioRecord('messages', msgId, record);
  await broadcastToOwnerAndAdmins(req.uid, { chatId: targetPhone, message: record });

  return res.json({
    success: true,
    action: 'open_whatsapp_web',
    url: whatsappUrl,
    id: msgId,
    channel: 'whatsapp_web',
    timestamp: record.timestamp,
    record
  });
});

// ─── Twilio Inbound WhatsApp Webhook Endpoint ──────────────────────────────
router.post('/webhook', twilioWebhookMiddleware, async (req, res) => {
  const {
    MessageSid,
    SmsSid,
    From,
    To,
    Body,
    SmsStatus,
    MediaUrl0,
    MediaContentType0
  } = req.body || {};

  const sid = MessageSid || SmsSid || `wa_in_${Date.now()}`;
  const senderNumber = (From || '').replace('whatsapp:', '');
  const receiverNumber = (To || '').replace('whatsapp:', '');

  console.log(`[Twilio WhatsApp Webhook] Inbound from ${senderNumber} to ${receiverNumber}: "${Body || ''}"`);

  try {
    const ownerUid = (await findOwner(receiverNumber)) || 'unassigned';
    const { name: contactName } = await resolveContactByPhone(senderNumber);

    const record = {
      id: sid,
      phoneNumber: senderNumber,
      contactName: contactName || senderNumber,
      direction: 'inbound',
      timestamp: new Date().toISOString(),
      text: Body || '',
      type: MediaUrl0 ? (MediaContentType0?.startsWith('image/') ? 'image' : 'video') : 'text',
      mediaUrl: MediaUrl0 || null,
      mimetype: MediaContentType0 || null,
      status: SmsStatus || 'received',
      userId: ownerUid,
      source: 'WhatsApp Webhook'
    };

    await persistTwilioRecord('messages', sid, record);

    // Scoped: line owner + admins only (no broadcastToAll).
    await broadcastToOwnerAndAdmins(ownerUid, {
      chatId: senderNumber,
      message: record
    });

    sendSlackNotification(`💬 *[WhatsApp Received]* From: ${contactName ? `${contactName} (${senderNumber})` : senderNumber}\n"${Body || (MediaUrl0 ? '📷 [Media Attachment]' : '')}"`).catch(console.error);

  } catch (err) {
    console.error('[Twilio WhatsApp Webhook] Error processing message:', err.message);
  }

  res.set('Content-Type', 'text/xml');
  res.send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
});

// ─── Fetch Recent Chats Endpoint ───────────────────────────────────────────
router.get('/chats', requireFirebaseAuth, async (req, res) => {
  try {
    let openWaChats = [];
    try {
      openWaChats = await getOpenWAChats(req.uid);
    } catch (_) {}

    const dbMessages = await getFirestoreWhatsAppMessages();
    const chatMap = new Map();

    if (Array.isArray(openWaChats)) {
      openWaChats.forEach(c => {
        const id = c.phoneNumber || c.id;
        chatMap.set(id, c);
      });
    }

    for (const msg of dbMessages) {
      const phone = msg.phoneNumber;
      if (!phone) continue;
      const cleanPhone = phone.replace(/[^\d]/g, '');
      const existing = chatMap.get(cleanPhone) || chatMap.get(phone);

      const itemDate = msg.timestamp || new Date().toISOString();
      if (!existing || new Date(itemDate) > new Date(existing.timestamp || 0)) {
        chatMap.set(cleanPhone, {
          id: cleanPhone,
          phoneNumber: cleanPhone,
          name: msg.contactName || `+${cleanPhone}`,
          lastMessage: {
            body: msg.text || (msg.mediaUrl ? '📷 Media' : 'Message'),
            timestamp: itemDate,
            fromMe: msg.direction === 'outbound'
          },
          timestamp: itemDate,
          isGroup: false,
          profilePic: null,
          unreadCount: msg.direction === 'inbound' ? 1 : 0
        });
      }
    }

    const chats = Array.from(chatMap.values()).sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );

    res.json({ chats });
  } catch (err) {
    console.error('[WhatsApp Route] /chats error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── Fetch Contacts Endpoint ───────────────────────────────────────────────
router.get('/contacts', requireFirebaseAuth, async (req, res) => {
  try {
    let contacts = [];
    try {
      contacts = await getOpenWAContacts(req.uid);
    } catch (_) {}
    res.json({ contacts });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Fetch Chat Messages Endpoint ──────────────────────────────────────────
router.get('/messages/:chatId', requireFirebaseAuth, async (req, res) => {
  try {
    const { chatId } = req.params;

    let engineMsgs = [];
    try {
      engineMsgs = await getOpenWAChatMessages(chatId, 50, req.uid);
    } catch (_) {}

    const dbMsgs = await getFirestoreWhatsAppMessages(chatId);
    const combined = [...(Array.isArray(engineMsgs) ? engineMsgs : []), ...dbMsgs];
    const seen = new Set();
    const unique = [];

    for (const m of combined) {
      const key = m.id || `${m.text}_${m.timestamp}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(m);
      }
    }

    unique.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    res.json({ messages: unique });
  } catch (err) {
    console.error('[WhatsApp Route] /messages error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── Logout / Disconnect Endpoint ──────────────────────────────────────────
router.post('/logout', requireFirebaseAuth, async (req, res) => {
  try {
    let result = { success: true };
    try {
      result = await logoutOpenWA(req.uid);
    } catch (_) {}
    res.json(result);
  } catch (err) {
    console.error('[WhatsApp Route] /logout error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── Profile Picture Proxy Endpoint ──────────────────────────────────────────
router.get('/avatar/:chatId', async (req, res) => {
  try {
    const { chatId } = req.params;
    const item = await getOpenWAProfilePicBuffer(chatId);
    if (!item) {
      return res.status(404).send('Avatar not found');
    }
    res.setHeader('Content-Type', item.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(item.buffer);
  } catch (err) {
    res.status(404).send('Avatar error');
  }
});

export default router;
