/**
 * openwaEngine.js - High-Performance Caching Engine v2
 * Bridges CRM server ↔ OpenWA REST container at http://localhost:2785
 * Key improvements:
 *   - Profile pics fetched LAZILY (not on every chat load)
 *   - Persistent chat cache (30s TTL) — no 150 API calls per refresh
 *   - Message cache 4s TTL to absorb rapid polls without 429s
 *   - Background media fetching never blocks UI
 *   - Single owa() call per operation with proper error isolation
 */

import { broadcastToAll, broadcastToUser } from './sse.js';

const OPENWA_URL   = process.env.OPENWA_URL    || (process.env.VERCEL || process.env.NODE_ENV === 'production' ? 'https://presently-excusatory-donna.ngrok-free.dev' : 'http://localhost:2785');
// API key comes from env only — never commit it to source.
const OPENWA_KEY   = process.env.OPENWA_API_KEY || '';

const HDR = { 'X-API-KEY': OPENWA_KEY, 'Content-Type': 'application/json' };

// ─── Per-rep sessions ─────────────────────────────────────────────────────
// Every CRM user gets their OWN OpenWA session (name: rep-<uid>) so each rep
// pairs their own WhatsApp by QR. Calls without a key use the legacy shared
// 'default' session. sessionIds caches name → OpenWA session id; entries are
// always re-validated before use (see getOrCreateSession) so a reset OpenWA
// can never brick pairing with a stale id.
const sessionIds = new Map();
if (process.env.OPENWA_SESSION_ID) sessionIds.set('default', process.env.OPENWA_SESSION_ID);

function sessionNameFor(key) {
  if (!key) return 'default';
  const clean = String(key).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  return clean ? `rep-${clean}` : 'default';
}

// Status/QR events go to the owning rep only — never broadcast to everyone.
function notify(key, type, payload) {
  if (key) broadcastToUser(key, type, payload);
  else broadcastToAll(type, payload);
}

function isBridgeError(err) {
  const m = (err && err.message) || '';
  return /fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|network/i.test(m);
}

function bridgeOffline() {
  return {
    connected: false,
    status: 'BRIDGE_OFFLINE',
    qrCode: null,
    clientInfo: null,
    error: 'WhatsApp bridge (OpenWA) is unreachable. Check that the OpenWA service and its tunnel are running.'
  };
}

// ─── In-Memory Caches ────────────────────────────────────────────────────────
const chatsCacheBySession = new Map();  // sessionName → { data, timestamp } — 30s TTL
const chatMessagesCache = new Map();  // `${sessionName}|${chatId}` → { data, timestamp } — 4s TTL
const mediaCache        = new Map();  // msgId  → { url, mimetype }
const profilePicCache   = new Map();  // chatId → { url, timestamp } — 1 hour TTL
const avatarBufferCache = new Map();  // chatId → { buffer, contentType, timestamp } — 1h TTL

// Tracks which chats are currently having their profile pic fetched
const profilePicFetching = new Set();

/* ─── HTTP helper with 429 Backoff ─────────────────────────────────────────── */
async function owa(path, method = 'GET', body = null, retries = 2) {
  const opts = { method, headers: HDR };
  if (body !== null) opts.body = JSON.stringify(body);

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(`${OPENWA_URL}${path}`, opts);
      if (res.status === 204) return null;

      const text = await res.text();

      if (res.status === 429) {
        if (attempt < retries) {
          await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
          continue;
        }
        // Final attempt still 429 — throw so caller gets empty from cache
        throw new Error(`OpenWA ${method} ${path} → 429: ThrottlerException`);
      }

      if (!res.ok) {
        throw new Error(`OpenWA ${method} ${path} → ${res.status}: ${text.slice(0, 200)}`);
      }

      try { return JSON.parse(text); } catch { return text; }
    } catch (err) {
      if (attempt < retries) {
        await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
}

/* ─── Timestamp normalizer ──────────────────────────────────────────────────── */
function toIso(ts) {
  if (!ts) return new Date().toISOString();
  let n = Number(ts);
  if (isNaN(n)) return new Date().toISOString();
  if (n < 10000000000) n *= 1000;
  return new Date(n).toISOString();
}

/* ─── Session management ────────────────────────────────────────────────────── */
async function getOrCreateSession(key) {
  const name = sessionNameFor(key);

  // A cached id is only trusted after re-validation: an OpenWA restart or a
  // deleted session used to leave this integration stuck on a dead id forever
  // (the old code returned the stale id without checking). On any failure we
  // drop the cached id and fall through to list / create.
  const cachedId = sessionIds.get(name);
  if (cachedId) {
    try {
      const s = await owa(`/api/sessions/${cachedId}`);
      if (s && s.id) return { id: s.id, name };
    } catch (_) { /* fall through to re-resolve */ }
    sessionIds.delete(name);
  }

  const sessions = await owa('/api/sessions');
  if (Array.isArray(sessions)) {
    const match = sessions.find(s => s.name === name);
    if (match) {
      sessionIds.set(name, match.id);
      return match;
    }
  }

  const created = await owa('/api/sessions', 'POST', { name });
  if (created?.id) {
    sessionIds.set(name, created.id);
    return created;
  }
  throw new Error(`OpenWA session '${name}' could not be resolved or created`);
}

// Avatar lookups must never CREATE sessions — use only already-resolved ids.
async function resolveExistingSession(key) {
  const names = key ? [sessionNameFor(key)] : [...sessionIds.keys()];
  for (const name of names) {
    const id = sessionIds.get(name);
    if (id) return { id, name };
  }
  return null;
}

// Status events for a rep go to that rep only.
function statusFor(key) {
  return statusCacheBySession.get(sessionNameFor(key));
}
function setStatusFor(key, data) {
  statusCacheBySession.set(sessionNameFor(key), { data, timestamp: Date.now() });
}

/* ─── Lazy profile pic fetch (background, never blocks) ────────────────────── */
function getProfilePicLazy(sessionId, chatId) {
  const now = Date.now();
  const cached = profilePicCache.get(chatId);
  // Return cached value immediately if present (1h TTL)
  if (cached !== undefined) {
    if (typeof cached === 'string') return cached;
    if (cached && (now - cached.timestamp < 3600000)) return cached.url;
  }

  // If not in cache and not already fetching, kick off background fetch
  if (!profilePicFetching.has(chatId)) {
    profilePicFetching.add(chatId);
    owa(`/api/sessions/${sessionId}/contacts/${encodeURIComponent(chatId)}/profile-picture`)
      .then(res => {
        profilePicCache.set(chatId, { url: res?.url || null, timestamp: Date.now() });
        // Bust chats caches so next poll delivers fresh pic URL
        for (const c of chatsCacheBySession.values()) c.timestamp = 0;
      })
      .catch(() => {
        profilePicCache.set(chatId, { url: null, timestamp: Date.now() });
      })
      .finally(() => profilePicFetching.delete(chatId));
  }

  return null; // Return null now; next poll will have the real value
}

/* ─── Status (cached 3s, per session) ───────────────────────────────────────── */
const statusCacheBySession = new Map();

function disconnected() {
  return { connected: false, status: 'DISCONNECTED', qrCode: null, clientInfo: null };
}

export async function getOpenWAStatusAsync(key) {
  const now = Date.now();
  const cached = statusFor(key);
  if (cached?.data && (cached.data.connected || cached.data.qrCode) && (now - cached.timestamp < 3000)) {
    return cached.data;
  }

  try {
    const session = await getOrCreateSession(key);
    if (!session) return disconnected();

    const fresh = await owa(`/api/sessions/${session.id}`).catch(() => null);
    if (!fresh) {
      if (cached?.data?.connected) return cached.data;
      return disconnected();
    }

    const st = (fresh.status || '').toLowerCase();

    if (['connected', 'ready', 'authenticated', 'islogged', 'working'].includes(st) || fresh.phone) {
      const result = {
        connected:  true,
        status:     'READY',
        qrCode:     null,
        clientInfo: { pushname: fresh.pushName || 'WhatsApp', wid: fresh.phone }
      };
      setStatusFor(key, result);
      return result;
    }

    try {
      const qr = await owa(`/api/sessions/${session.id}/qr`);
      if (qr?.qrCode) {
        const result = { connected: false, status: 'QR_READY', qrCode: qr.qrCode, clientInfo: null };
        setStatusFor(key, result);
        return result;
      }
    } catch { /* QR not ready yet */ }

    const result = disconnected();
    setStatusFor(key, result);
    return result;
  } catch (err) {
    console.error('[OpenWA] getOpenWAStatusAsync:', err.message);
    // A dead bridge must be reported honestly, never masked by stale state.
    if (isBridgeError(err)) return bridgeOffline();
    if (cached?.data?.connected) return cached.data;
    return disconnected();
  }
}

export function getOpenWAStatus(key) {
  return statusFor(key)?.data || disconnected();
}

/* ─── initOpenWA ────────────────────────────────────────────────────────────── */
export async function initOpenWA(key) {
  try {
    notify(key, 'whatsapp_status', { status: 'INITIALIZING' });

    let session = await getOrCreateSession(key);
    const fresh = await owa(`/api/sessions/${session.id}`).catch(() => session);
    const st = (fresh?.status || '').toLowerCase();

    // 1. If session is ALREADY connected/authenticated, return READY immediately!
    if (['connected', 'ready', 'authenticated', 'islogged', 'working'].includes(st) || fresh?.phone) {
      const result = {
        connected: true, status: 'READY', qrCode: null,
        clientInfo: { pushname: fresh.pushName || 'WhatsApp', wid: fresh.phone }
      };
      setStatusFor(key, result);
      notify(key, 'whatsapp_status', { status: 'READY', connected: true });
      return result;
    }

    // 2. Check if a QR code is ALREADY generated & ready
    try {
      const qr = await owa(`/api/sessions/${session.id}/qr`);
      if (qr?.qrCode) {
        notify(key, 'whatsapp_qr', { qrCode: qr.qrCode, status: 'QR_READY' });
        const res = { connected: false, status: 'QR_READY', qrCode: qr.qrCode, clientInfo: null };
        setStatusFor(key, res);
        return res;
      }
    } catch (_) {}

    // 3. Trigger session start in background (non-blocking) if engine not loaded
    if (!fresh?.engineLoaded) {
      owa(`/api/sessions/${session.id}/start`, 'POST').catch(err => {
        console.warn('[OpenWA] async session start message:', err.message);
      });
    }

    // 4. Fast poll (every 300ms, max 10s) for QR code generation
    for (let i = 0; i < 30; i++) {
      try {
        const qr = await owa(`/api/sessions/${session.id}/qr`);
        if (qr?.qrCode) {
          notify(key, 'whatsapp_qr', { qrCode: qr.qrCode, status: 'QR_READY' });
          const res = { connected: false, status: 'QR_READY', qrCode: qr.qrCode, clientInfo: null };
          setStatusFor(key, res);
          return res;
        }
      } catch (e) {
        if (e.message.includes('already authenticated')) {
          const result = { connected: true, status: 'READY', qrCode: null };
          setStatusFor(key, result);
          notify(key, 'whatsapp_status', { status: 'READY', connected: true });
          return result;
        }
      }

      const poll = await owa(`/api/sessions/${session.id}`).catch(() => null);
      const fst  = (poll?.status || '').toLowerCase();

      if (['connected', 'ready', 'authenticated', 'islogged'].includes(fst) || poll?.phone) {
        const result = {
          connected: true, status: 'READY', qrCode: null,
          clientInfo: { pushname: poll.pushName || 'WhatsApp', wid: poll.phone }
        };
        setStatusFor(key, result);
        notify(key, 'whatsapp_status', { status: 'READY', connected: true });
        return result;
      }
    }

    return disconnected();
  } catch (err) {
    console.error('[OpenWA] initOpenWA error:', err.message);
    if (isBridgeError(err)) return bridgeOffline();
    return disconnected();
  }
}

/* ─── Send message ──────────────────────────────────────────────────────────── */
export async function sendOpenWAMessage(to, message, key) {
  const session = await getOrCreateSession(key);
  if (!session) throw new Error('No active session');

  let chatId = to;
  if (!chatId.includes('@')) {
    const cleanDigits = chatId.replace(/[^0-9]/g, '');
    chatId = `${cleanDigits}@c.us`;
  }

  // Invalidate caches so next poll picks up sent message
  const sName = sessionNameFor(key);
  chatMessagesCache.delete(`${sName}|${chatId}`);
  chatMessagesCache.delete(`${sName}|${to}`);
  const ccEntry = chatsCacheBySession.get(sName);
  if (ccEntry) ccEntry.timestamp = 0;

  const result = await owa(`/api/sessions/${session.id}/messages/send-text`, 'POST', { chatId, text: message });

  return {
    success:   true,
    id:        result?.messageId || result?.id || Date.now().toString(),
    to:        chatId,
    body:      message,
    timestamp: new Date().toISOString()
  };
}

/* ─── Get chats (30s cache, lazy profile pics) ──────────────────────────────── */
export async function getOpenWAChats(key) {
  const now = Date.now();
  const sName = sessionNameFor(key);
  const cachedEntry = chatsCacheBySession.get(sName) || { data: [], timestamp: 0 };
  // Serve from cache for 30 seconds — avoids hammering OpenWA
  if (cachedEntry.data.length > 0 && (now - cachedEntry.timestamp < 30000)) {
    return cachedEntry.data;
  }

  try {
    const session = await getOrCreateSession(key);
    if (!session) return cachedEntry.data;

    const chats = await owa(`/api/sessions/${session.id}/chats`);
    if (!Array.isArray(chats)) return cachedEntry.data;

    const formatted = chats.slice(0, 150).map(c => {
      const rawId = c.id || '';
      let displayPhone = c.phone || '';

      if (!displayPhone && rawId.endsWith('@c.us')) {
        displayPhone = rawId.replace('@c.us', '');
      } else if (!displayPhone && c.name && (c.name.startsWith('+') || /^\+?\d{8,}/.test(c.name.replace(/\s+/g, '')))) {
        displayPhone = c.name;
      }

      const lastMsgObj = c.lastMessage;
      let lastMsgBody = '';
      let lastMsgTime = c.timestamp;

      if (lastMsgObj) {
        if (typeof lastMsgObj === 'string') {
          lastMsgBody = lastMsgObj;
        } else {
          lastMsgBody = lastMsgObj.text || lastMsgObj.body || lastMsgObj.caption || '';
          if (lastMsgObj.timestamp) lastMsgTime = lastMsgObj.timestamp;
        }
      }

      // Use cached pic or kick off lazy fetch — NEVER await here
      const picEntry = profilePicCache.get(rawId);
      const profilePic = (picEntry && picEntry.url) ? picEntry.url : null;
      if (!picEntry) getProfilePicLazy(session.id, rawId);

      return {
        id:          rawId,
        name:        c.name || displayPhone || 'Chat',
        phoneNumber: displayPhone || rawId.replace(/@c\.us|@g\.us|@lid/g, ''),
        isGroup:     Boolean(c.isGroup || rawId.endsWith('@g.us')),
        profilePic:  profilePic,
        unreadCount: c.unreadCount || 0,
        timestamp:   toIso(lastMsgTime),
        lastMessage: lastMsgBody ? {
          body:      lastMsgBody,
          timestamp: toIso(lastMsgTime),
          fromMe:    Boolean(lastMsgObj?.fromMe)
        } : null
      };
    });

    chatsCacheBySession.set(sName, { data: formatted, timestamp: now });
    return formatted;
  } catch (err) {
    console.error('[OpenWA] getChats:', err.message);
    return (chatsCacheBySession.get(sName) || { data: [] }).data;
  }
}

/* ─── Get contacts ──────────────────────────────────────────────────────────── */
export async function getOpenWAContacts(key) {
  try {
    const session = await getOrCreateSession(key);
    if (!session) return [];

    const contacts = await owa(`/api/sessions/${session.id}/contacts`);
    if (!Array.isArray(contacts)) return [];

    return contacts.slice(0, 200).map(c => ({
      id:          c.id,
      name:        c.name || c.pushName || c.phone || '',
      phoneNumber: (c.phone || c.id || '').replace(/@c\.us|@g\.us|@lid/g, '')
    }));
  } catch (err) {
    console.error('[OpenWA] getContacts:', err.message);
    return [];
  }
}

/* ─── Get chat messages (4s cache, no blocking media calls) ─────────────────── */
export async function getOpenWAChatMessages(chatId, limit = 30, key) {
  const now = Date.now();
  const cacheKey = `${sessionNameFor(key)}|${chatId}`;
  const cached = chatMessagesCache.get(cacheKey);
  if (cached && (now - cached.timestamp < 4000)) {
    return cached.data;
  }

  try {
    const session = await getOrCreateSession(key);
    if (!session) return cached?.data || [];

    let fmtId = chatId;
    if (!fmtId.includes('@')) {
      fmtId = `${fmtId.replace(/[^0-9]/g, '')}@c.us`;
    }

    // Fast fetch — text only, no includeMedia (keeps it under 500ms)
    const msgs = await owa(`/api/sessions/${session.id}/messages/${encodeURIComponent(fmtId)}/history?limit=${limit}`);
    if (!Array.isArray(msgs)) return cached?.data || [];

    // Background media fetch — only for messages that have media but no cache entry
    const mediaNeeded = msgs.filter(m => {
      const isMedia = ['image', 'video', 'audio', 'sticker', 'document'].includes(m.type);
      return isMedia && !mediaCache.has(m.id);
    });

    if (mediaNeeded.length > 0) {
      // Fire off background fetch for media, don't await
      owa(`/api/sessions/${session.id}/messages/${encodeURIComponent(fmtId)}/history?limit=10&includeMedia=true`)
        .then(fullMsgs => {
          if (!Array.isArray(fullMsgs)) return;
          let updated = false;
          fullMsgs.forEach(fm => {
            if (fm.media?.data && fm.media?.mimetype) {
              mediaCache.set(fm.id, {
                url:      `data:${fm.media.mimetype};base64,${fm.media.data}`,
                mimetype: fm.media.mimetype
              });
              updated = true;
            }
          });
          // Bust message cache so next poll delivers the media URLs
          if (updated) chatMessagesCache.delete(cacheKey);
        })
        .catch(() => {});
    }

    const formatted = msgs.map(m => {
      const rawText  = m.text || m.body || m.caption || '';
      // Strip raw WhatsApp mention IDs like @919824833492
      const cleanText = rawText.replace(/@\d{10,}/g, '@user');

      const cachedMedia = mediaCache.get(m.id);
      let mediaUrl = cachedMedia?.url || null;
      let mimetype = cachedMedia?.mimetype || null;

      // If the API included media inline, cache it immediately
      if (!mediaUrl && m.media?.data && m.media?.mimetype) {
        mediaUrl = `data:${m.media.mimetype};base64,${m.media.data}`;
        mimetype = m.media.mimetype;
        mediaCache.set(m.id, { url: mediaUrl, mimetype });
      }

      const rawAuthor = m.author || m.from || '';
      let senderName = m.contact?.pushName || m.pushName || m.sender?.pushName || m.sender?.name || '';

      // If senderName is a raw phone/ID, clean it up
      if (!senderName || senderName.includes('@') || /^\d{10,}$/.test(senderName.replace(/[^\d]/g, ''))) {
        const cleanDigits = rawAuthor.replace(/@c\.us|@g\.us|@lid/g, '');
        if (cleanDigits.length >= 8 && cleanDigits.length <= 13) {
          senderName = `+${cleanDigits}`;
        } else {
          senderName = '';
        }
      }

      return {
        id:          m.id,
        phoneNumber: (m.from || '').replace(/@c\.us|@g\.us|@lid/g, ''),
        contactName: senderName,
        direction:   m.fromMe ? 'outbound' : 'inbound',
        timestamp:   toIso(m.timestamp),
        text:        cleanText,
        type:        m.type || 'text',
        mediaUrl,
        mimetype,
        status:      m.status || 'delivered'
      };
    });

    chatMessagesCache.set(cacheKey, { data: formatted, timestamp: now });
    return formatted;
  } catch (err) {
    console.error('[OpenWA] getMessages:', err.message);
    return cached?.data || [];
  }
}

/* ─── Logout ────────────────────────────────────────────────────────────────── */
export async function logoutOpenWA(key) {
  const sName = sessionNameFor(key);
  try {
    // Clear only this rep's caches — other reps stay connected.
    chatsCacheBySession.delete(sName);
    for (const k of [...chatMessagesCache.keys()]) {
      if (k.startsWith(`${sName}|`)) chatMessagesCache.delete(k);
    }
    setStatusFor(key, disconnected());

    const session = await resolveExistingSession(key);
    if (session) {
      await owa(`/api/sessions/${session.id}/logout`, 'POST').catch(() => {});
      await owa(`/api/sessions/${session.id}`, 'DELETE').catch(() => {});
      sessionIds.delete(sName);
    }
  } catch {}
  notify(key, 'whatsapp_status', { status: 'DISCONNECTED', connected: false });
  return { success: true };
}

/* ─── Profile Picture Buffer Proxy (Lazy, 1h cache) ────────────────────────── */
export async function getOpenWAProfilePicBuffer(chatId, key) {
  const cached = avatarBufferCache.get(chatId);
  if (cached && (Date.now() - cached.timestamp < 3600000)) {
    return cached;
  }

  try {
    const session = await resolveExistingSession(key);
    if (!session) return null;

    const res = await owa(`/api/sessions/${session.id}/contacts/${encodeURIComponent(chatId)}/profile-picture`);
    const imgUrl = res?.url;
    if (!imgUrl) return null;

    const imgRes = await fetch(imgUrl);
    if (!imgRes.ok) return null;

    const buffer = Buffer.from(await imgRes.arrayBuffer());
    const contentType = imgRes.headers.get('content-type') || 'image/jpeg';

    // Also update the URL cache so getChats picks it up
    profilePicCache.set(chatId, { url: imgUrl, timestamp: Date.now() });

    const item = { buffer, contentType, timestamp: Date.now() };
    avatarBufferCache.set(chatId, item);
    return item;
  } catch {
    return null;
  }
}
