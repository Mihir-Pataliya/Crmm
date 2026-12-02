import express from 'express';
import crypto from 'crypto';
import { Readable } from 'stream';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import twilio from 'twilio';
import rateLimit from 'express-rate-limit';
import { FieldValue } from 'firebase-admin/firestore';
import {  requireFirebaseAuth, requireAdmin, checkUserAdmin, isAllowlistedAdmin  } from '../security.js';
import {  admin, hasFirestore  } from '../firebaseAdmin.js';
import {  upsertDocument, upsertDocuments, isFirestoreWriteCooldown, resetFirestoreCircuitBreaker  } from '../firebaseRest.js';
import {  sendSlackNotification  } from '../slack.js';
import {  
  telephonyRegistry, 
  registerUserTelephony, 
  broadcastToUser, 
  broadcastToAll,
  addClient,
  removeClient
 } from '../sse.js';

const router = express.Router();
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:3001';

export function voiceLimiterKeyGenerator(req) {
  // Key by authenticated caller identity (e.g. client:uid) if available
  if (req.body?.From && typeof req.body.From === 'string' && req.body.From.startsWith('client:')) {
    return req.body.From;
  }
  return req.ip || 'anonymous';
}

export function voiceLimiterSkip(req) {
  // Only rate limit outbound browser client calls. Inbound PSTN calls hitting /voice bypass this limiter.
  const fromIsClient = Boolean(req.body?.From && typeof req.body.From === 'string' && req.body.From.startsWith('client:'));
  return !fromIsClient;
}

export const outboundVoiceLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  keyGenerator: voiceLimiterKeyGenerator,
  skip: voiceLimiterSkip,
  handler: (req, res) => {
    console.warn(`[Twilio Voice URL] Outbound voice rate limit exceeded for ${req.body?.From || req.ip}`);
    const VoiceResponse = twilio.twiml.VoiceResponse;
    const response = new VoiceResponse();
    response.say('You have placed too many calls. Please wait a minute and try again.');
    res.set('Content-Type', 'text/xml');
    res.status(200).send(response.toString());
  }
});

export const outboundSmsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  keyGenerator: (req) => req.uid || req.ip || 'anonymous',
  message: { error: 'Too many outbound SMS requests. Please wait a minute and try again.' }
});

export const rejectCallLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  keyGenerator: (req) => req.uid || req.ip || 'anonymous',
  message: { error: 'Too many call rejection requests. Please wait a minute and try again.' }
});

// Real-time clients list for SSE (single-process). Keyed by user uid.

// 3. SSE Endpoint for real-time CRM updates (called by frontend client)
// Auth required (Firebase) to prevent leaking events across users.
router.get('/events', requireFirebaseAuth, (req, res) => {
  // Events are broadcast to the authenticated user only. The legacy ?phone=
  // registry seeding was removed: identity comes from the Firebase ID token.


  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*'
  });

  const client = { uid: req.uid, res };
  addClient(client);
  console.log(`[Twilio SSE] SSE connected. uid: ${req.uid}. Active clients: ${(telephonyRegistry.size)}`);


  // Send setup confirmation and keep-alive ping immediately
  res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);

  const pingInterval = setInterval(() => {
    res.write(`data: ${JSON.stringify({ type: 'ping' })}\n\n`);
  }, 25000);

  req.on('close', () => {
    clearInterval(pingInterval);
  removeClient(client);
    console.log(`[Twilio SSE] SSE disconnected. Active clients: ${(telephonyRegistry.size)}`);
  });
});



function getPublicBackendUrl(req) {
  if (req) {
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const host = req.headers['x-forwarded-host'] || req.get('host');
    if (host && !host.includes('localhost') && !host.includes('127.0.0.1')) {
      return `${proto}://${host}`;
    }
  }
  if (process.env.BACKEND_URL && !process.env.BACKEND_URL.includes('localhost')) {
    return process.env.BACKEND_URL.replace(/\/$/, '');
  }
  return 'https://www.uwegrow.com.au';
}

function formatDuration(seconds) {
  const safeSeconds = Math.max(0, parseInt(seconds || '0', 10) || 0);
  return new Date(safeSeconds * 1000).toISOString().substring(11, 19);
}

// ─── 24/7 RESILIENT STORAGE FOR RECORDINGS & MESSAGES (MEMORY + DISK + /TMP) ─
let memoryCachedMessages = [];
let memoryCachedRecordings = [];

const RECORDINGS_DATA_DIR = path.join(process.cwd(), 'server', 'data');
const TMP_DATA_DIR = path.join(os.tmpdir(), 'crm_twilio');
const RECORDINGS_FILE_PATH = path.join(RECORDINGS_DATA_DIR, 'twilio_recordings.json');
const MESSAGES_FILE_PATH = path.join(RECORDINGS_DATA_DIR, 'twilio_messages.json');
const TMP_RECORDINGS_FILE_PATH = path.join(TMP_DATA_DIR, 'twilio_recordings.json');
const TMP_MESSAGES_FILE_PATH = path.join(TMP_DATA_DIR, 'twilio_messages.json');

try {
  if (!fs.existsSync(RECORDINGS_DATA_DIR)) {
    fs.mkdirSync(RECORDINGS_DATA_DIR, { recursive: true });
  }
} catch (e) {
  // Silent fallback to /tmp
}

try {
  if (!fs.existsSync(TMP_DATA_DIR)) {
    fs.mkdirSync(TMP_DATA_DIR, { recursive: true });
  }
} catch (e) {
  // Ignore
}

const MASTER_CALL_LOG_CSV_PATH = path.join(RECORDINGS_DATA_DIR, 'twilio_call_log_master.csv');

// ─── CANONICAL TEAM ROSTER & DYNAMIC USER REGISTRY ─────────────────────────
export const KNOWN_TEAM_ROSTER = [
  { uid: 'heoZG83yAsbVzcS7MQoe4CciHE32', email: 'natasha@humefreight.com.au', name: 'Natasha', phone: '+61468086400', role: 'sales_rep' },
  { uid: '6jIHGmNddCWpkmI8Nhxw9PT4DIE3', email: 'sales@humefreight.com.au', name: 'Carwyn', phone: '+61482086541', role: 'sales_rep' },
  { uid: 'dh9SiuW5kAh1XFrObhMCbxeRkmA3', email: 'bookings@humefreight.com.au', name: 'Bookings', phone: '+61468008308', role: 'team_lead' },
  { uid: 'i9s07c19SwWmybKsU31kAWMOXkw2', email: 'operations@humefreight.com.au', name: 'Sam', phone: '+61468008008', role: 'support_agent' },
  { uid: 'gy9cThP0Y3O4lENZjY45fdM2KG32', email: 'foram@humefreight.com.au', name: 'Foram', phone: '+61485078008', role: 'sales_rep' },
  { uid: 'mEshWa7yAsbVzcS7MQoe4CciHE32', email: 'meshwa@humefreight.com.au', name: 'Meshwa', phone: '+61495108008', role: 'sales_rep' },
  { uid: 'i3FO2AOzUgZwtCgiCvlbaJA6QbF3', email: 'admin@humefreight.com.au', name: 'Admin', phone: '+61361635013', role: 'admin' },
  { uid: 'LIELG2TLUpSbLHDoaCMlb1wi7ec2', email: 'vishwakarmaankur128@gmail.com', name: 'Admin', phone: '+61361635013', role: 'admin' }
];

export function cleanDigits(raw) {
  if (!raw) return '';
  let str = String(raw);
  if (str.includes('@')) str = str.split('@')[0];
  str = str.replace('sip:', '').replace('client:', '');
  // Phase B5: last-9 fuzzy width, aligned with normalizePhone.js / client.
  return str.replace(/[^\d]/g, '').slice(-9);
}

export function resolveRepForRecord(rec) {
  if (!rec) return null;
  const uid = rec.userId;
  const email = (rec.userEmail || '').toLowerCase();
  let found = KNOWN_TEAM_ROSTER.find(m => m.uid === uid || (email && m.email.toLowerCase() === email));
  if (!found && rec.assignedNumber) {
    const cleanAssigned = cleanDigits(rec.assignedNumber);
    found = KNOWN_TEAM_ROSTER.find(m => cleanDigits(m.phone) === cleanAssigned);
  }
  return found || null;
}

export const inMemoryTeamRegistry = new Map();
// Seed initial roster with unique phone mapping
for (const member of KNOWN_TEAM_ROSTER) {
  inMemoryTeamRegistry.set(member.uid, member);
  inMemoryTeamRegistry.set(member.email.toLowerCase(), member);
  const cleanPhone = cleanDigits(member.phone);
  if (cleanPhone && !inMemoryTeamRegistry.has(cleanPhone)) {
    inMemoryTeamRegistry.set(cleanPhone, member);
  }
}

export function parseAestDate(str) {
  if (!str) return null;
  const m = String(str).match(/(\d{2}):(\d{2}):(\d{2})\s+AEST\s+(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const [_, hh, mm, ss, yr, mo, da] = m;
    return new Date(`${yr}-${mo}-${da}T${hh}:${mm}:${ss}+10:00`);
  }
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

export function consolidateDualLegs(records) {
  if (!Array.isArray(records) || records.length <= 1) return records || [];

  const result = [];
  const processed = new Set();
  const sidMap = new Map();
  const timeBuckets = new Map();

  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    const key = r.callSid || r.id;
    if (!key) continue;
    sidMap.set(key, i);

    const t = new Date(r.timestamp || r.dateCreated || 0).getTime();
    if (!isNaN(t) && t > 0) {
      const minBucket = Math.floor(t / 60000);
      const f = cleanDigits(r.from);
      const to = cleanDigits(r.to);
      const pairKey = [f, to].filter(Boolean).sort().join('_');
      if (pairKey) {
        const bKey = minBucket + '_' + pairKey;
        if (!timeBuckets.has(bKey)) timeBuckets.set(bKey, []);
        timeBuckets.get(bKey).push(i);
      }
    }
  }

  for (let i = 0; i < records.length; i++) {
    const a = records[i];
    const aKey = a.callSid || a.id;
    if (!aKey || processed.has(aKey)) continue;

    let canonical = { ...a };
    let candidateIndex = -1;

    if (a.childCallSid && sidMap.has(a.childCallSid)) {
      const idx = sidMap.get(a.childCallSid);
      if (idx !== i && !processed.has(records[idx].callSid || records[idx].id)) candidateIndex = idx;
    }
    if (candidateIndex === -1 && a.parentCallSid && sidMap.has(a.parentCallSid)) {
      const idx = sidMap.get(a.parentCallSid);
      if (idx !== i && !processed.has(records[idx].callSid || records[idx].id)) candidateIndex = idx;
    }

    if (candidateIndex === -1) {
      const t = new Date(a.timestamp || a.dateCreated || 0).getTime();
      if (!isNaN(t) && t > 0) {
        const minBucket = Math.floor(t / 60000);
        const f = cleanDigits(a.from);
        const to = cleanDigits(a.to);
        const pairKey = [f, to].filter(Boolean).sort().join('_');
        if (pairKey) {
          const buckets = [minBucket, minBucket - 1, minBucket + 1];
          for (const mb of buckets) {
            const list = timeBuckets.get(mb + '_' + pairKey) || [];
            for (const idx of list) {
              if (idx === i) continue;
              const b = records[idx];
              const bKey = b.callSid || b.id;
              if (processed.has(bKey)) continue;
              const tB = new Date(b.timestamp || b.dateCreated || 0).getTime();
              if (Math.abs(t - tB) <= 60000) {
                candidateIndex = idx;
                break;
              }
            }
            if (candidateIndex !== -1) break;
          }
        }
      }
    }

    if (candidateIndex !== -1) {
      const b = records[candidateIndex];
      const bKey = b.callSid || b.id;
      processed.add(bKey);

      canonical.childCallSid = canonical.childCallSid || b.childCallSid || bKey;
      canonical.parentCallSid = canonical.parentCallSid || b.parentCallSid;

      const repA = resolveRepForRecord(canonical);
      const repB = resolveRepForRecord(b);
      const repRecord = repA || repB;
      const repDigits = cleanDigits(repRecord?.phone);

      if (canonical.direction === 'outbound' || b.direction === 'outbound' || canonical.type === 'outbound' || b.type === 'outbound') {
        canonical.direction = 'outbound';
        canonical.type = 'outbound';
      }

      const durA = typeof canonical.duration === 'number' ? canonical.duration : (parseInt(canonical.duration, 10) || 0);
      const durB = typeof b.duration === 'number' ? b.duration : (parseInt(b.duration, 10) || 0);
      if (durB > durA) {
        canonical.duration = b.duration;
        canonical.durationFormatted = b.durationFormatted || b.duration;
      }

      const recDurA = canonical.recordingDuration || 0;
      const recDurB = b.recordingDuration || 0;
      if (recDurB > recDurA || (!canonical.recordingUrl && (b.recordingUrl || b.audioUrl))) {
        canonical.audioUrl = b.audioUrl || canonical.audioUrl;
        canonical.recordingUrl = b.recordingUrl || canonical.recordingUrl;
        canonical.directMp3Url = b.directMp3Url || canonical.directMp3Url;
        canonical.recordingSid = b.recordingSid || canonical.recordingSid;
        canonical.recordingDuration = b.recordingDuration || canonical.recordingDuration;
      }

      const phoneA = cleanDigits(canonical.phoneNumber);
      const phoneB = cleanDigits(b.phoneNumber);
      if (repDigits) {
        if (phoneA === repDigits && phoneB && phoneB !== repDigits) {
          canonical.phoneNumber = b.phoneNumber;
        } else if (!canonical.phoneNumber || canonical.phoneNumber === 'Unknown' || phoneA === repDigits) {
          const altA = cleanDigits(canonical.to) !== repDigits ? canonical.to : canonical.from;
          const altB = cleanDigits(b.to) !== repDigits ? b.to : b.from;
          const candidateContact = (altB && cleanDigits(altB) !== repDigits) ? altB : altA;
          if (candidateContact && cleanDigits(candidateContact) !== repDigits) {
            canonical.phoneNumber = candidateContact.includes('sip:') ? candidateContact.split('@')[0].replace('sip:', '') : candidateContact;
          }
        }
      } else if ((!canonical.phoneNumber || canonical.phoneNumber === 'Unknown') && b.phoneNumber && b.phoneNumber !== 'Unknown') {
        canonical.phoneNumber = b.phoneNumber;
      }

      if (repRecord) {
        canonical.assignedNumber = repRecord.phone;
        canonical.userId = repRecord.uid;
        canonical.userName = repRecord.name;
        canonical.userEmail = repRecord.email;
      }
    }

    const repRecord = resolveRepForRecord(canonical);
    const repDigits = cleanDigits(repRecord?.phone);
    if (repDigits && cleanDigits(canonical.phoneNumber) === repDigits) {
      const alt = cleanDigits(canonical.to) !== repDigits ? canonical.to : canonical.from;
      if (alt && cleanDigits(alt) !== repDigits) {
        canonical.phoneNumber = alt.includes('sip:') ? alt.split('@')[0].replace('sip:', '') : alt;
      }
    }
    if (canonical.phoneNumber && canonical.phoneNumber.includes('sip:')) {
      canonical.phoneNumber = canonical.phoneNumber.split('@')[0].replace('sip:', '');
    }

    processed.add(aKey);
    result.push(canonical);
  }

  return result;
}

export function importMasterCallLogCsv(existingRecords = []) {
  try {
    if (!fs.existsSync(MASTER_CALL_LOG_CSV_PATH)) return existingRecords;
    const content = fs.readFileSync(MASTER_CALL_LOG_CSV_PATH, 'utf8');
    const lines = content.trim().split('\n');
    if (lines.length < 2) return existingRecords;
    const headers = lines[0].split(',').map(h => h.replace(/\"/g, '').trim());

    const map = new Map();
    (existingRecords || []).forEach(r => {
      const key = r.callSid || r.id;
      if (key) map.set(key, r);
    });

    for (let i = 1; i < lines.length; i++) {
      const row = [];
      let inQuote = false;
      let entry = '';
      for (const c of lines[i]) {
        if (c === '\"') inQuote = !inQuote;
        else if (c === ',' && !inQuote) {
          row.push(entry.trim());
          entry = '';
        } else {
          entry += c;
        }
      }
      row.push(entry.trim());
      if (row.length < headers.length) continue;

      const r = {};
      headers.forEach((h, idx) => {
        r[h] = row[idx] ? row[idx].replace(/^\"|\"$/g, '') : '';
      });

      const sid = r['Call Sid'];
      if (!sid) continue;

      const durSec = parseInt(r['Duration'] || '0', 10);
      const m = Math.floor(durSec / 60);
      const s = durSec % 60;
      const durFormatted = '00:' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
      const rawFrom = r['From'] || '';
      const rawTo = r['To'] || '';
      const rawDirection = String(r['Direction'] || '').toLowerCase();

      let cleanFrom = rawFrom.includes('sip:') ? rawFrom.split('@')[0].replace('sip:', '') : rawFrom;
      let cleanTo = rawTo.includes('sip:') ? rawTo.split('@')[0].replace('sip:', '') : rawTo;

      const resolved = resolveCallUser({
        from: cleanFrom,
        to: cleanTo,
        call: { from: cleanFrom, to: cleanTo, direction: r['Direction'] }
      });

      const repDigits = cleanDigits(resolved?.phone);
      const fromDigits = cleanDigits(cleanFrom);
      const toDigits = cleanDigits(cleanTo);

      let isOutbound = false;
      if (rawFrom.startsWith('client:') || (repDigits && fromDigits === repDigits)) {
        isOutbound = true;
      } else if (repDigits && toDigits === repDigits) {
        isOutbound = false;
      } else if (rawDirection.includes('terminating') || (rawDirection.includes('outbound') && !rawDirection.includes('inbound'))) {
        isOutbound = true;
      } else if (rawDirection.includes('originating') || rawDirection.includes('inbound')) {
        isOutbound = false;
      } else {
        isOutbound = false;
      }

      let externalNumber = isOutbound ? cleanTo : cleanFrom;
      let internalNumber = isOutbound ? cleanFrom : cleanTo;
      if (!internalNumber || internalNumber === externalNumber) {
        internalNumber = resolved?.phone || '';
      }

      // Safeguard: Never let external contact number be the sales rep's own number
      if (repDigits && cleanDigits(externalNumber) === repDigits) {
        externalNumber = cleanDigits(cleanFrom) !== repDigits ? cleanFrom : cleanTo;
      }

      let isoTimestamp = '';
      if (r['Date Created'] && r['Date Created'] !== 'null') {
        const d = new Date(r['Date Created']);
        if (!isNaN(d.getTime())) isoTimestamp = d.toISOString();
      }
      if (!isoTimestamp && r['Start Time']) {
        const parsed = parseAestDate(r['Start Time']);
        if (parsed) isoTimestamp = parsed.toISOString();
      }
      if (!isoTimestamp) {
        isoTimestamp = new Date().toISOString();
      }

      const existing = map.get(sid);
      const recordObj = {
        id: sid,
        callSid: sid,
        parentCallSid: r['Parent Call Sid'] && r['Parent Call Sid'] !== 'null' ? r['Parent Call Sid'] : (existing?.parentCallSid || null),
        childCallSid: existing?.childCallSid || null,
        phoneNumber: externalNumber || 'Unknown',
        contactName: existing?.contactName && existing.contactName !== 'Twilio Contact' ? existing.contactName : 'Twilio Contact',
        company: existing?.company || '',
        type: isOutbound ? 'outbound' : 'inbound',
        direction: isOutbound ? 'outbound' : 'inbound',
        from: isOutbound ? internalNumber : externalNumber,
        to: isOutbound ? externalNumber : internalNumber,
        assignedNumber: internalNumber || resolved.phone || '',
        timestamp: isoTimestamp,
        dateCreated: isoTimestamp,
        duration: durSec,
        durationFormatted: durFormatted,
        status: (r['Status'] || existing?.status || 'completed').toLowerCase(),
        audioUrl: existing?.audioUrl || null,
        recordingUrl: existing?.recordingUrl || null,
        directMp3Url: existing?.directMp3Url || null,
        recordingSid: existing?.recordingSid || null,
        recordingDuration: existing?.recordingDuration || 0,
        userId: resolved.uid || 'unassigned',
        userName: resolved.name || 'Unassigned',
        userEmail: resolved.email || '',
        notes: 'Call Status: ' + (r['Status'] || 'completed'),
        source: 'Twilio Call Log Master'
      };

      map.set(sid, { ...(existing || {}), ...recordObj });
    }

    const merged = Array.from(map.values());
    merged.sort((a, b) => {
      const getMs = (item) => new Date(item.timestamp || item.dateCreated || 0).getTime();
      return getMs(b) - getMs(a);
    });
    return consolidateDualLegs(merged);
  } catch (err) {
    console.warn('[Twilio Master CSV Loader Note]:', err.message);
    return existingRecords;
  }
}

// Baseline cutoff: September 22, 2026 00:00 AEST (Phase B cut).
// Records prior to September 22, 2026 00:00 AEST are excluded to prevent re-fetching abandoned backlog.
export const SYNC_CUTOFF = '2026-09-22T00:00:00+10:00';
export const SYNC_CUTOFF_MS = new Date(SYNC_CUTOFF).getTime();
export const CALL_HISTORY_BASELINE_DATE = SYNC_CUTOFF;
export const CALL_HISTORY_BASELINE_MS = SYNC_CUTOFF_MS;
export const CALL_RETENTION_DAYS = 35;

export function filterRecordsToRetention(records) {
  if (!Array.isArray(records)) return [];
  return records.filter(item => {
    if (!item) return false;
    const ts = item.timestamp || item.dateCreated || item.date_created || item.startTime;
    if (!ts) return false;
    const t = new Date(ts).getTime();
    return !isNaN(t) && t >= CALL_HISTORY_BASELINE_MS;
  });
}

export function loadPersistedRecordings() {
  if (memoryCachedRecordings && Array.isArray(memoryCachedRecordings) && memoryCachedRecordings.length > 0) {
    return memoryCachedRecordings;
  }
  let records = [];
  const candidatePaths = [
    RECORDINGS_FILE_PATH,
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/twilio_recordings.json'),
    path.join(process.cwd(), 'data', 'twilio_recordings.json'),
    TMP_RECORDINGS_FILE_PATH
  ];
  for (const p of candidatePaths) {
    if (records.length > 0) break;
    try {
      if (fs.existsSync(p)) {
        const data = fs.readFileSync(p, 'utf8');
        const parsed = JSON.parse(data);
        if (Array.isArray(parsed) && parsed.length > 0) records = parsed;
      }
    } catch (err) {}
  }

  // Strictly enforce retention baseline (from August 20, 2026 onwards)
  records = filterRecordsToRetention(records);
  records = consolidateDualLegs(records);

  memoryCachedRecordings = records;
  return records;
}

export function savePersistedRecordings(records) {
  if (!Array.isArray(records)) return;
  // Always enforce retention filter before saving so ancient records are never persisted
  const filtered = filterRecordsToRetention(records);
  memoryCachedRecordings = filtered;
  let saved = false;
  try {
    if (!fs.existsSync(RECORDINGS_DATA_DIR)) {
      fs.mkdirSync(RECORDINGS_DATA_DIR, { recursive: true });
    }
    const tempPath = `${RECORDINGS_FILE_PATH}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(filtered, null, 2), 'utf8');
    fs.renameSync(tempPath, RECORDINGS_FILE_PATH);
    saved = true;
  } catch (err) {
    // fallback to tmp
  }
  if (!saved) {
    try {
      if (!fs.existsSync(TMP_DATA_DIR)) {
        fs.mkdirSync(TMP_DATA_DIR, { recursive: true });
      }
      const tempPath = `${TMP_RECORDINGS_FILE_PATH}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(filtered, null, 2), 'utf8');
      fs.renameSync(tempPath, TMP_RECORDINGS_FILE_PATH);
    } catch (tmpErr) {
      console.warn('[Twilio Store] Memory-only persistence for recordings:', tmpErr.message);
    }
  }
}

export function loadPersistedMessages() {
  if (memoryCachedMessages && memoryCachedMessages.length > 0) {
    return memoryCachedMessages;
  }
  const candidatePaths = [
    MESSAGES_FILE_PATH,
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/twilio_messages.json'),
    path.join(process.cwd(), 'data', 'twilio_messages.json'),
    TMP_MESSAGES_FILE_PATH
  ];
  for (const p of candidatePaths) {
    try {
      if (fs.existsSync(p)) {
        const data = fs.readFileSync(p, 'utf8');
        const parsed = JSON.parse(data);
        if (Array.isArray(parsed) && parsed.length > 0) {
          memoryCachedMessages = parsed;
          return parsed;
        }
      }
    } catch (err) {}
  }
  return memoryCachedMessages || [];
}

export function savePersistedMessages(records) {
  if (!Array.isArray(records)) return;
  memoryCachedMessages = records;
  let saved = false;
  try {
    if (!fs.existsSync(RECORDINGS_DATA_DIR)) {
      fs.mkdirSync(RECORDINGS_DATA_DIR, { recursive: true });
    }
    const tempPath = `${MESSAGES_FILE_PATH}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(records, null, 2), 'utf8');
    fs.renameSync(tempPath, MESSAGES_FILE_PATH);
    saved = true;
  } catch (err) {
    // fallback to tmp
  }
  if (!saved) {
    try {
      if (!fs.existsSync(TMP_DATA_DIR)) {
        fs.mkdirSync(TMP_DATA_DIR, { recursive: true });
      }
      const tempPath = `${TMP_MESSAGES_FILE_PATH}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(records, null, 2), 'utf8');
      fs.renameSync(tempPath, TMP_MESSAGES_FILE_PATH);
    } catch (tmpErr) {
      console.warn('[Twilio Store] Memory-only persistence for messages:', tmpErr.message);
    }
  }
}

async function persistTwilioRecords(collectionName, records) {
  const written = [];
  const failed = [];
  if (!records?.length) return { written, failed };

  // Resilient disk mirror for messages
  if (collectionName === 'messages') {
    try {
      const current = loadPersistedMessages();
      const map = new Map();
      current.forEach(m => { if (m.id) map.set(m.id, m); });
      records.forEach(r => { if (r.id) map.set(r.id, r); });
      const merged = Array.from(map.values()).sort(
        (a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()
      );
      savePersistedMessages(merged);
    } catch (dErr) {
      console.warn('[Twilio Store] Message disk persistence note:', dErr.message);
    }
  }

  // Per-chunk accounting: Firestore writes must report exactly which documents
  // landed, so the sync watermark only advances past successfully written
  // records and never silently skips failures.
  // NOTE: upsertDocuments only warns on HTTP failure (see server/firebaseRest.js)
  // and never throws, so REST-fallback "success" is best-effort.
  const markChunkWritten = (chunk) => {
    for (const r of chunk) {
      if (r?.id) written.push(r);
      else failed.push(r);
    }
  };

  // Attribution never downgrades: strip unassigned/missing rep fields
  // so merge-writes in Firestore never clobber existing correct attribution.
  const safeRecords = records.map(r => {
    if (!r) return r;
    const clean = { ...r };
    if (collectionName === 'call_logs' || collectionName === 'messages') {
      if (!clean.userId || clean.userId === 'unassigned') {
        delete clean.userId;
        delete clean.userName;
        delete clean.userEmail;
      }
    }
    return clean;
  });

  if (hasFirestore) {
    try {
      const db = admin.firestore();
      const chunkSize = 450;
      for (let i = 0; i < safeRecords.length; i += chunkSize) {
        const chunk = safeRecords.slice(i, i + chunkSize);
        try {
          const batch = db.batch();
          chunk.forEach((record) => {
            if (!record.id) return;
            batch.set(db.collection(collectionName).doc(record.id), record, { merge: true });
          });
          await batch.commit();
          markChunkWritten(chunk);
        } catch (chunkErr) {
          console.error(
            `[Firestore] Admin batch chunk failed for ${collectionName} (chunk starting ${(chunk[0] || {}).id || '?'}):`,
            chunkErr.message
          );
          chunk.forEach((r) => console.error(`[Firestore]   failed doc: ${collectionName}/${r?.id || '?'}`));
          // Per-chunk REST fallback so one bad chunk never silently drops records
          try {
            await upsertDocuments(collectionName, chunk);
            markChunkWritten(chunk);
          } catch (restErr) {
            console.error(`[Firestore] REST chunk fallback failed for ${collectionName}:`, restErr.message);
            chunk.forEach((r) => failed.push(r));
          }
        }
      }
      return { written, failed };
    } catch (err) {
      console.warn(`[Firestore] Admin batch write setup failed for ${collectionName}, using REST fallback:`, err.message);
    }
  }

  if (isFirestoreWriteCooldown()) {
    records.forEach((r) => failed.push(r));
    return { written, failed };
  }

  try {
    await upsertDocuments(collectionName, safeRecords);
    markChunkWritten(records);
  } catch (restErr) {
    if (restErr.code !== 'FIRESTORE_QUOTA_COOLDOWN') {
      console.warn(`[Firestore] REST bulk write fallback failed for ${collectionName}:`, restErr.message);
    }
    records.forEach((r) => failed.push(r));
  }
  return { written, failed };
}

export async function persistTwilioRecord(collectionName, docId, data) {
  if (!docId) return false;

  // Resilient disk mirror for individual message
  if (collectionName === 'messages') {
    try {
      const current = loadPersistedMessages();
      const map = new Map();
      current.forEach(m => { if (m.id) map.set(m.id, m); });
      map.set(docId, { ...data, id: docId });
      const merged = Array.from(map.values()).sort(
        (a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()
      );
      savePersistedMessages(merged);
    } catch (dErr) {
      console.warn('[Twilio Store] Message single disk persistence note:', dErr.message);
    }
  }

  if (hasFirestore) {
    try {
      await admin.firestore().collection(collectionName).doc(docId).set(data, { merge: true });
      return true;
    } catch (err) {
      console.warn(`[Firestore] Admin write failed for ${collectionName}/${docId}, using REST fallback:`, err.message);
    }
  }

  try {
    // NOTE: upsertDocument only warns on HTTP failure (see server/firebaseRest.js)
    // and never throws, so REST-fallback "success" is best-effort.
    await upsertDocument(collectionName, docId, data);
    return true;
  } catch (restErr) {
    console.warn(`[Firestore] REST write fallback failed for ${collectionName}/${docId}:`, restErr.message);
  }
  return false;
}


// ─── HELPER: PHONE FUZZY MATCHING ──────────────────────────────────────────
// ─── TWILIO CREDENTIALS (ENV ONLY — never hardcode secrets in source) ──────
// All Twilio secrets come from environment variables. See root .env.example.
// The custom env loader (server/index.js) reads root .env then server/.env.
// IMPORTANT: rotate any credentials that were previously committed to this repo.
function cleanTwilioEnv(v) {
  return String(v || '').trim().replace(/^['"]+|['"]+$/g, '');
}

// Single canonical company fallback line (main office). This is the company
// line — never a specific rep's personal number.

export const COMPANY_FALLBACK_NUMBER = cleanTwilioEnv(process.env.TWILIO_PHONE_NUMBER || process.env.TWILIO_DEFAULT_CALLER_ID) || '+61361635013';

export const TWILIO_CONFIG = {
  accountSid: cleanTwilioEnv(process.env.TWILIO_ACCOUNT_SID),
  authToken: cleanTwilioEnv(process.env.TWILIO_AUTH_TOKEN),
  apiKey: cleanTwilioEnv(process.env.TWILIO_API_KEY),
  apiSecret: cleanTwilioEnv(process.env.TWILIO_API_SECRET),
  twimlAppSid: cleanTwilioEnv(process.env.TWILIO_TWIML_APP_SID),
  callerId: cleanTwilioEnv(process.env.TWILIO_PHONE_NUMBER || process.env.TWILIO_DEFAULT_CALLER_ID) || COMPANY_FALLBACK_NUMBER,
  callbackSecret: cleanTwilioEnv(process.env.TWILIO_CALLBACK_SECRET),
  cronSecret: cleanTwilioEnv(process.env.CRON_SECRET),
  webhookBaseUrl: cleanTwilioEnv(process.env.WEBHOOK_BASE_URL) || 'https://www.uwegrow.com.au'
};

if (!TWILIO_CONFIG.callbackSecret && TWILIO_CONFIG.authToken) {
  // Fall back to the auth token for HMAC callback signing; prefer a dedicated secret.
  TWILIO_CONFIG.callbackSecret = TWILIO_CONFIG.authToken;
  console.warn('[Twilio] TWILIO_CALLBACK_SECRET not set — using auth token for callback signing. Set a dedicated secret in production.');
}

let twilioConfigWarned = false;
export function twilioConfigured() {
  const sidOk = TWILIO_CONFIG.accountSid.startsWith('AC');
  const tokenOk = TWILIO_CONFIG.authToken.length >= 32;
  if ((!sidOk || !tokenOk) && !twilioConfigWarned) {
    twilioConfigWarned = true;
    const problems = [];
    if (!sidOk) problems.push('TWILIO_ACCOUNT_SID is missing or does not start with "AC"');
    if (!tokenOk) problems.push('TWILIO_AUTH_TOKEN is missing or shorter than 32 chars');
    // Never print values — only which variable failed validation.
    console.warn(`[Twilio] Not configured (${problems.join('; ')}). Values are read from root .env / server/.env via server/env.js, which must load before this module.`);
  }
  return sidOk && tokenOk;
}

export function requireTwilioConfigured() {
  if (!twilioConfigured()) {
    const msg = '[Twilio] Missing/invalid TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN env vars. Copy root .env.example to .env and set them, then restart.';
    if (process.env.NODE_ENV === 'production') {
      throw new Error(msg);
    }
    console.warn(msg);
  }
}

requireTwilioConfigured();

// 503 guard for request paths that need a live Twilio client. getTwilioClient()
// never returns null (in dev it warns and builds a client whose first API call
// fails), so callers must check twilioConfigured() explicitly. A doomed client
// is actively dangerous: the Twilio SDK's list() discards an internal promise,
// so a first-page failure surfaces as an unhandled rejection that try/catch
// around the await cannot intercept — it crashes the whole process.
export function twilio503(res) {
  return res.status(503).json({
    error: 'Twilio is not configured on the server (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN). Set them in .env and restart the backend.'
  });
}

// Single env-backed client factory. Throws (prod) or warns (dev) when unconfigured.
export function getTwilioClient() {
  requireTwilioConfigured();
  return twilio(TWILIO_CONFIG.accountSid, TWILIO_CONFIG.authToken);
}

// Lazily-initialized shared client. Prefer getSharedTwilioClient() over a module-eager client.
let twilioClient = null;
export function getSharedTwilioClient() {
  if (!twilioClient) twilioClient = getTwilioClient();
  return twilioClient;
}

export const findPhoneByUid = async (uid, email = '') => {
  const cleanEmail = String(email || '').toLowerCase().trim();
  if (!uid && !cleanEmail) return COMPANY_FALLBACK_NUMBER;

  // 1. Check in-memory fast registry by uid or email
  if (uid && inMemoryTeamRegistry.has(uid)) {
    const mem = inMemoryTeamRegistry.get(uid);
    if (mem && (mem.phone || mem.assignedNumber)) {
      return mem.phone || mem.assignedNumber;
    }
  }
  if (cleanEmail && inMemoryTeamRegistry.has(cleanEmail)) {
    const mem = inMemoryTeamRegistry.get(cleanEmail);
    if (mem && (mem.phone || mem.assignedNumber)) {
      return mem.phone || mem.assignedNumber;
    }
  }

  // 2. Check KNOWN_TEAM_ROSTER by uid, legacyUid, or email
  const rosterMatch = KNOWN_TEAM_ROSTER.find(
    m =>
      (uid && (m.uid === uid || m.legacyUid === uid || (m.email && m.email.toLowerCase() === String(uid).toLowerCase()))) ||
      (cleanEmail && m.email && m.email.toLowerCase() === cleanEmail)
  );
  if (rosterMatch && rosterMatch.phone) {
    if (uid) {
      inMemoryTeamRegistry.set(uid, { ...rosterMatch, uid, phone: rosterMatch.phone, assignedNumber: rosterMatch.phone });
    }
    return rosterMatch.phone;
  }

  // 3. Check Firestore
  if (hasFirestore && uid) {
    try {
      const userDoc = await admin.firestore().collection('users').doc(uid).get();
      if (userDoc.exists) {
        const data = userDoc.data();
        const docEmail = String(data.email || cleanEmail || '').toLowerCase().trim();
        const rosterByDocEmail = docEmail
          ? KNOWN_TEAM_ROSTER.find(m => m.email && m.email.toLowerCase() === docEmail)
          : null;
        const num = data.assignedNumber || data.phone || data.twilioNumber || data.callerId || rosterByDocEmail?.phone;
        if (num) {
          inMemoryTeamRegistry.set(uid, { uid, phone: num, assignedNumber: num, email: data.email || cleanEmail, name: data.name });
          return num;
        }
      }
    } catch (err) {
      console.error('[findPhoneByUid] Firestore error:', err);
    }
  }
  return COMPANY_FALLBACK_NUMBER;
};

// ─── HELPER: RESOLVE CONTACT & COMPANY BY PHONE ────────────────────────────
export const resolveContactByPhone = async (phoneStr) => {
  if (!phoneStr) return { name: null, company: null };
  const cleanPhone = phoneStr.replace(/[^\d]/g, '');
  if (!cleanPhone || cleanPhone.length < 6) return { name: null, company: null };

  if (hasFirestore) {
    try {
      const contactsRef = admin.firestore().collection('contacts');
      const snap = await contactsRef.get();
      for (const d of snap.docs) {
        const data = d.data();
        const contactPhone = (data.phone || '').replace(/[^\d]/g, '');
        if (contactPhone && (contactPhone === cleanPhone || (contactPhone.length >= 8 && cleanPhone.endsWith(contactPhone.slice(-8))))) {
          return {
            name: data.name || null,
            company: data.company || null
          };
        }
      }
    } catch (err) {
      console.error('[resolveContactByPhone] Firestore error:', err);
    }
  }
  return { name: null, company: null };
};


export function registerTeamMembers(membersList) {
  if (!Array.isArray(membersList)) return;
  for (const m of membersList) {
    if (!m) continue;
    const uid = m.uid || m.id;
    const email = (m.email || '').toLowerCase();
    const phone = m.assignedNumber || m.phone || '';
    const cleanPhone = phone.replace(/[^\d]/g, '').slice(-8);
    const entry = {
      uid: uid || '',
      email: email,
      name: m.name || m.displayName || email.split('@')[0] || 'Sales Rep',
      phone: phone,
      role: m.role || 'sales_rep'
    };
    if (uid) inMemoryTeamRegistry.set(uid, entry);
    if (email) inMemoryTeamRegistry.set(email, entry);
    if (cleanPhone) inMemoryTeamRegistry.set(cleanPhone, entry);
  }
}

// ─── ATTRIBUTION: SINGLE E.164 RULE ──────────────────────────────────────
// One canonical user-attribution map: full digit strings -> { uid, name,
// email, phone }. Built server-side from Firestore users.assignedNumber
// (fallback: phone, twilioNumber), refreshed every 5 minutes. The company
// line resolves to the shared company entry. Client-supplied maps are never
// consulted.
let attributionMap = new Map();
let attributionMapLoadedAt = 0;
const ATTRIBUTION_TTL_MS = 5 * 60 * 1000;

const digitsOnly = (v) => String(v || '').replace(/[^\d]/g, '');

export async function refreshAttributionMap(force = false) {
  const now = Date.now();
  if (!force && attributionMap.size && (now - attributionMapLoadedAt) < ATTRIBUTION_TTL_MS) {
    return attributionMap;
  }
  const next = new Map();
  // 1. Canonical team roster FIRST — always available, no Firestore needed.
  // (The Admin SDK is absent in local/REST mode; without this seed the map
  // held only the company fallback and every rep call resolved 'unassigned'.)
  for (const m of KNOWN_TEAM_ROSTER) {
    if (!m || !m.uid) continue;
    const entry = {
      uid: m.uid,
      name: m.name || 'Sales Rep',
      email: String(m.email || '').toLowerCase(),
      phone: m.phone || '',
      role: m.role || 'sales_rep'
    };
    const dg = digitsOnly(m.phone);
    if (dg && !next.has(dg)) next.set(dg, entry);
    if (!next.has(`uid:${m.uid}`)) next.set(`uid:${m.uid}`, entry);
    if (entry.email && !next.has(`email:${entry.email}`)) next.set(`email:${entry.email}`, entry);
  }
  // 2. Company fallback line and shared company lines (e.g. 1800 toll-free, main office)
  // only when it isn't already a rep's own number in the roster.
  const companyNumbers = [
    COMPANY_FALLBACK_NUMBER,
    '+611800497107',
    '+61361635013'
  ];
  for (const cNum of companyNumbers) {
    const cdg = digitsOnly(cNum);
    if (cdg && !next.has(cdg)) {
      next.set(cdg, {
        uid: 'company_line',
        name: 'Hume Freight Team',
        email: 'operations@humefreight.com.au',
        phone: cNum,
        role: 'company'
      });
    }
  }
  if (hasFirestore) {
    try {
      const snap = await admin.firestore().collection('users').get();
      for (const d of snap.docs) {
        const data = d.data();
        const nums = [data.assignedNumber, data.phone, data.twilioNumber].filter(Boolean);
        if (!nums.length) continue;
        const entry = {
          uid: d.id,
          name: data.name || data.displayName || String(data.email || '').split('@')[0] || 'Sales Rep',
          email: String(data.email || '').toLowerCase(),
          phone: nums[0],
          role: data.role || 'sales_rep'
        };
        for (const n of nums) {
          const dg = digitsOnly(n);
          if (dg) next.set(dg, entry);
        }
        next.set(`uid:${d.id}`, entry);
        if (entry.email) next.set(`email:${entry.email}`, entry);
        // Keep the legacy in-memory registry warm for helpers that read it.
        inMemoryTeamRegistry.set(d.id, {
          uid: d.id,
          phone: nums[0],
          assignedNumber: data.assignedNumber || nums[0],
          email: entry.email,
          name: entry.name,
          role: entry.role
        });
      }
    } catch (err) {
      console.error('[attribution] Firestore refresh error:', err.message);
    }
  }
  attributionMap = next;
  attributionMapLoadedAt = now;
  return attributionMap;
}

function attributionLookup(candidates) {
  for (const c of candidates) {
    if (!c) continue;
    let raw = String(c);
    if (raw.includes('@')) raw = raw.split('@')[0]; // strip SIP domain
    raw = raw.replace('sip:', '');
    if (raw.startsWith('client:')) {
      const id = raw.replace('client:', '').trim();
      const hit = attributionMap.get(`uid:${id}`);
      if (hit) return hit;
      continue;
    }
    const dg = digitsOnly(raw);
    if (!dg) continue;
    if (attributionMap.has(dg)) return attributionMap.get(dg);
    // Trailing-9 fallback for format variants (0X vs +61X). Phase B5: aligned
    // with normalizePhone.js / client fuzzy width.
    const tail9 = dg.slice(-9);
    if (tail9) {
      for (const [key, entry] of attributionMap) {
        if (key.startsWith('uid:') || key.startsWith('email:')) continue;
        if (key.slice(-9) === tail9) return entry;
      }
    }
  }
  return null;
}

// Single canonical attribution: resolves Twilio from/to legs to a CRM user via
// the server-side map. Async — refreshes from Firestore when stale.
export async function resolveCallUser({ from = '', to = '', call = null, childCall = null } = {}) {
  await refreshAttributionMap();
  const hit = attributionLookup([from, to, call?.from, call?.to, childCall?.from, childCall?.to]);
  if (hit) return hit;
  return { uid: 'unassigned', name: 'Unassigned', email: '', phone: '' };
}

// ─── HELPER: FIND USER METADATA BY UID ─────────────────────────────────────
const findUserMetaByUid = async (uid) => {
  if (!uid || uid === 'unassigned') return { userName: 'Unassigned', userEmail: '' };
  if (inMemoryTeamRegistry.has(uid)) {
    const mem = inMemoryTeamRegistry.get(uid);
    return { userName: mem.name, userEmail: mem.email };
  }
  if (hasFirestore) {
    try {
      const userDoc = await admin.firestore().collection('users').doc(uid).get();
      if (userDoc.exists) {
        const data = userDoc.data();
        return {
          userName: data.displayName || data.name || data.email?.split('@')[0] || uid,
          userEmail: data.email || ''
        };
      }
    } catch (err) {
      console.error('[findUserMetaByUid] Firestore error:', err);
    }
  }
  return { userName: uid, userEmail: '' };
};

// ─── HELPER: FIND OWNER ──────────────────────────────────────────────────
export const findOwner = async (externalStr) => {
  if (!externalStr) return null;
  const user = await resolveCallUser({ from: externalStr });
  if (user && user.uid && user.uid !== 'unassigned') {
    return user.uid;
  }

  // Check Firestore users collection as fallback (format-tolerant)
  if (hasFirestore) {
    try {
      const cleanPhone = externalStr.replace(/[^\d]/g, '').slice(-8);
      if (cleanPhone) {
        const usersSnap = await admin.firestore().collection('users').get();
        for (const uDoc of usersSnap.docs) {
          const data = uDoc.data();
          const userNum = (data.assignedNumber || data.phone || '').replace(/[^\d]/g, '').slice(-8);
          if (userNum && userNum === cleanPhone) {
            const entry = { uid: uDoc.id, phone: data.assignedNumber || data.phone, email: data.email, name: data.name };
            inMemoryTeamRegistry.set(uDoc.id, entry);
            inMemoryTeamRegistry.set(cleanPhone, entry);
            return uDoc.id;
          }
        }
      }
    } catch (dbErr) {
      console.error('[findOwner] Firestore error:', dbErr);
    }
  }
  return null;
};

// ─── HELPER: STRICT ASSIGNED-NUMBER LOOKUP ────────────────────────────────
// Resolves the user's own assigned number from registry / roster / Firestore.
// Returns null when the user has no number — NEVER falls back to the company
// line. Use this for auth decisions (recording access, caller ID).
export const findAssignedNumberForUid = async (uid, email = '') => {
  const cleanEmail = String(email || '').toLowerCase().trim();
  if (!uid && !cleanEmail) return null;
  if (uid && inMemoryTeamRegistry.has(uid)) {
    const mem = inMemoryTeamRegistry.get(uid);
    const num = mem && (mem.assignedNumber || mem.phone);
    if (num) return num;
  }
  if (cleanEmail && inMemoryTeamRegistry.has(cleanEmail)) {
    const mem = inMemoryTeamRegistry.get(cleanEmail);
    const num = mem && (mem.assignedNumber || mem.phone);
    if (num) {
      if (uid) inMemoryTeamRegistry.set(uid, { ...mem, uid, phone: num, assignedNumber: num });
      return num;
    }
  }
  const rosterMatch = KNOWN_TEAM_ROSTER.find(
    m =>
      (uid && (m.uid === uid || m.legacyUid === uid || (m.email && m.email.toLowerCase() === String(uid).toLowerCase()))) ||
      (cleanEmail && m.email && m.email.toLowerCase() === cleanEmail)
  );
  if (rosterMatch && rosterMatch.phone) {
    if (uid) {
      inMemoryTeamRegistry.set(uid, { ...rosterMatch, uid, phone: rosterMatch.phone, assignedNumber: rosterMatch.phone });
      registerUserTelephony(rosterMatch.phone, uid);
    }
    return rosterMatch.phone;
  }
  if (hasFirestore && uid) {
    try {
      const userDoc = await admin.firestore().collection('users').doc(uid).get();
      if (userDoc.exists) {
        const data = userDoc.data();
        const docEmail = String(data.email || cleanEmail || '').toLowerCase().trim();
        const rosterByDocEmail = docEmail
          ? KNOWN_TEAM_ROSTER.find(m => m.email && m.email.toLowerCase() === docEmail)
          : null;
        const num = data.assignedNumber || data.phone || data.twilioNumber || rosterByDocEmail?.phone;
        if (num) {
          inMemoryTeamRegistry.set(uid, { uid, phone: num, assignedNumber: num, email: data.email || cleanEmail, name: data.name });
          return num;
        }
      }
    } catch (err) {
      console.error('[findAssignedNumberForUid] Firestore error:', err);
    }
  }
  return null;
};

// ─── HELPER: ADMIN CHECK ─────────────────────────────────────────────────
// Single canonical admin predicate (replaces the scattered inline copies).
export function callerIsAdmin(uid, email) {
  const e = String(email || '').toLowerCase().trim();
  if (isAllowlistedAdmin(e)) return true;
  if (uid) {
    const mem = inMemoryTeamRegistry.get(uid);
    if (mem && mem.role === 'admin') return true;
    const rosterMatch = KNOWN_TEAM_ROSTER.find(m => m.uid === uid);
    if (rosterMatch && rosterMatch.role === 'admin') return true;
  }
  if (e) {
    const rosterMatch = KNOWN_TEAM_ROSTER.find(m => m.email && m.email.toLowerCase() === e);
    if (rosterMatch && rosterMatch.role === 'admin') return true;
  }
  return false;
}

async function getCallLogDoc(callSid) {
  if (!callSid) return null;
  try {
    const records = loadPersistedRecordings();
    const found = records.find(r => r.callSid === callSid || r.id === callSid || r.childCallSid === callSid);
    if (found) return found;
  } catch {}

  if (!hasFirestore) return null;
  try {
    const snap = await admin.firestore().collection('call_logs').doc(callSid).get();
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
  } catch {
    return null;
  }
}

// ─── HELPER: RECORDING ACCESS CHECK ──────────────────────────────────────
// Decides whether req's user may stream/fetch a recording. Admins: always.
// Otherwise the call_logs doc must attribute the call to req.uid; when no
// attributed doc exists yet, the Twilio call's legs must include the
// requester's own assigned number. Fail closed.
export async function checkRecordingAccess(req, { callSid, recordingSid } = {}) {
  const uid = req.uid;
  const email = (req.user?.email || '').toLowerCase().trim();
  if (callerIsAdmin(uid, email)) return { allowed: true, status: 200 };

  let doc = null;
  if (callSid) doc = await getCallLogDoc(callSid);
  if (!doc && recordingSid) {
    try {
      const records = loadPersistedRecordings();
      doc = records.find(r => 
        r.recordingSid === recordingSid || 
        (r.audioUrl && r.audioUrl.includes(recordingSid)) || 
        (r.recordingUrl && r.recordingUrl.includes(recordingSid))
      );
    } catch {}
  }
  if (!doc && recordingSid && hasFirestore) {
    try {
      const q = await admin.firestore().collection('call_logs').where('recordingSid', '==', recordingSid).limit(1).get();
      if (!q.empty) {
        const d = q.docs[0];
        doc = { id: d.id, ...d.data() };
      }
    } catch {}
  }

  if (doc) {
    if (doc.userId === uid) return { allowed: true, status: 200, doc };
    if (email && doc.userEmail && doc.userEmail.toLowerCase().trim() === email) return { allowed: true, status: 200, doc };

    const myNumber = await findAssignedNumberForUid(uid, email);
    const myDigits = String(myNumber || '').replace(/[^\d]/g, '').slice(-8);
    const docDigits = String(doc.assignedNumber || doc.to || doc.from || '').replace(/[^\d]/g, '').slice(-8);
    if (myDigits && docDigits && myDigits === docDigits) return { allowed: true, status: 200, doc };

    if (doc.userId && doc.userId !== 'unassigned') {
      return { allowed: false, status: 403, error: 'This recording belongs to another user' };
    }
  }

  // Fallback: check Twilio call legs directly
  try {
    const myNumber = await findAssignedNumberForUid(uid, email);
    const myDigits = String(myNumber || '').replace(/[^\d]/g, '').slice(-8);
    let lookupSid = callSid || doc?.callSid || doc?.parentCallSid;

    if (!lookupSid && recordingSid && twilioConfigured()) {
      const client = getSharedTwilioClient();
      const recObj = await client.recordings(recordingSid).fetch().catch(() => null);
      if (recObj?.callSid) lookupSid = recObj.callSid;
    }

    if (lookupSid && myDigits && twilioConfigured()) {
      const client = getSharedTwilioClient();
      const callObj = await client.calls(lookupSid).fetch().catch(() => null);
      if (callObj) {
        const legs = [callObj.from, callObj.to].map(v => String(v || '').replace(/[^\d]/g, '').slice(-8));
        if (legs.includes(myDigits)) return { allowed: true, status: 200, doc };
      }
    }
  } catch {}
  return { allowed: false, status: 403, error: 'This recording is not assigned to you' };
}



// ─── TWILIO WEBHOOK SECURITY MIDDLEWARE ──────────────────────────────────
// Enforces Twilio request signature validation (HMAC-SHA1 over the request URL
// plus sorted POST params, per Twilio docs) in ALL environments. There are no
// bypasses: requests with a missing or invalid X-Twilio-Signature are rejected
// with 403. server/index.js saves the exact raw body as req.rawBody via the
// body-parser `verify` hook; the SDK validates against the parsed params.
export const twilioWebhookMiddleware = (req, res, next) => {
  const twilioSignature = req.headers['x-twilio-signature'];

  if (!twilioSignature) {
    console.error('[Twilio Security] Rejected request without X-Twilio-Signature from', req.ip, req.originalUrl);
    return res.status(403).json({ error: 'Missing X-Twilio-Signature' });
  }

  const authToken = TWILIO_CONFIG.authToken;
  if (!authToken) {
    console.error('[Twilio Security] Cannot validate webhook: TWILIO_AUTH_TOKEN not configured');
    return res.status(500).json({ error: 'Twilio not configured' });
  }

  // Twilio signs the full public URL it called. Candidates: the configured
  // public base URL first (WEBHOOK_BASE_URL), then the request's own host
  // (covers tunnels like ngrok in dev), then known legacy hosts.
  const configuredBase = (TWILIO_CONFIG.webhookBaseUrl || 'https://www.uwegrow.com.au').replace(/\/$/, '');
  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const host = req.headers['x-forwarded-host'] || req.get('host') || 'www.uwegrow.com.au';
  const originalUrl = req.originalUrl || req.url || '';
  const cleanPath = originalUrl.split('?')[0];

  const candidateUrls = [
    `${configuredBase}${originalUrl}`,
    `${configuredBase}${cleanPath}`,
    `${protocol}://${host}${originalUrl}`,
    `https://${host}${originalUrl}`,
    `${protocol}://${host}${cleanPath}`,
    `https://${host}${cleanPath}`,
    `https://uwegrow.com.au${originalUrl}`,
    `https://www.uwegrow.com.au${cleanPath}`
  ];

  const isValid = candidateUrls.some(candidateUrl => {
    try {
      return twilio.validateRequest(authToken, twilioSignature, candidateUrl, req.body || {});
    } catch {
      return false;
    }
  });

  if (!isValid) {
    console.error(`[Twilio Security] Invalid signature rejected for ${req.originalUrl} from ${req.ip}. Check WEBHOOK_BASE_URL.`);
    return res.status(403).json({ error: 'Invalid Twilio signature' });
  }

  req.twilioValidated = true;
  next();
};

// ─── SIGNED CALLBACK TOKENS ──────────────────────────────────────────────
// HMAC-SHA256 tokens that bind a Twilio action/recording-callback URL to a
// specific CRM user. Replaces the old ?apiKey=<uid> pattern (which was
// client-trustable). Token format: base64url(uid) + '.' + exp + '.' + hex(hmac).
const CALLBACK_TOKEN_TTL_S = 6 * 60 * 60; // 6 hours
const CALLBACK_TOKEN_SKEW_GRACE_S = 5 * 60; // 5 minutes of clock-skew grace past TTL

export function signCallbackToken(uid) {
  const secret = TWILIO_CONFIG.callbackSecret || process.env.TWILIO_AUTH_TOKEN || (process.env.NODE_ENV === 'test' ? 'test_callback_secret_for_vitest' : null);
  if (!secret) throw new Error('TWILIO_CALLBACK_SECRET (or TWILIO_AUTH_TOKEN) not configured');
  const exp = Math.floor(Date.now() / 1000) + CALLBACK_TOKEN_TTL_S;
  const payloadB64 = Buffer.from(String(uid || 'unassigned'), 'utf8').toString('base64url');
  const payload = `${payloadB64}.${exp}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

// Verifies an HMAC callback token. Returns the bound uid, or null.
// Optional `req` (the inbound Twilio request) enables observability: when a token
// is present but invalid on a request that IS Twilio-signed (req.twilioValidated,
// set by twilioWebhookMiddleware), the failure is logged with the CallSid and
// reason instead of silently falling back to leg attribution. A missing token
// (normal for legacy/unsigned callbacks) stays silent.
// ~5 minutes of clock-skew grace is allowed past the 6h TTL expiry.
export function verifyCallbackToken(token, req) {
  const failReason = (reason) => {
    if (reason !== 'missing_token' && req && req.twilioValidated) {
      const body = req.body || {};
      const sid = body.CallSid || body.DialCallSid || body.MessageSid || body.SmsSid || '';
      console.warn(`[Twilio Callback] cb token ${reason} on Twilio-signed request; falling back to leg attribution`, { callSid: sid, reason });
    }
    return null;
  };
  try {
    const secret = TWILIO_CONFIG.callbackSecret || process.env.TWILIO_AUTH_TOKEN || (process.env.NODE_ENV === 'test' ? 'test_callback_secret_for_vitest' : null);
    if (!secret || !token || typeof token !== 'string') return failReason('missing_token');
    const parts = token.split('.');
    if (parts.length !== 3) return failReason('malformed');
    const [payloadB64, expStr, sig] = parts;
    const payload = `${payloadB64}.${expStr}`;
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    let sigOk = false;
    try {
      sigOk = crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    } catch {
      sigOk = false; // length mismatch also means bad signature
    }
    if (!sigOk) return failReason('bad_signature');
    if (Math.floor(Date.now() / 1000) > parseInt(expStr, 10) + CALLBACK_TOKEN_SKEW_GRACE_S) return failReason('expired');
    return Buffer.from(payloadB64, 'base64url').toString('utf8');
  } catch {
    return failReason('error');
  }
}

// Builds an absolute, HMAC-signed Twilio callback URL for `path`, bound to `uid`.
// Host resolution: an explicitly-set WEBHOOK_BASE_URL env var is the override
// (backwards compatible with prod). When unset, prefer the request's own public
// host via getPublicBackendUrl(req) so dev tunnels (ngrok) get working callbacks
// instead of pointing at prod. The webhook middleware validates signatures
// against both the configured base and the request host, so either choice stays
// verifiable — the generated host is always the one Twilio actually hits, because
// it comes from the inbound request Twilio itself made.
export function signedCallbackUrl(path, uid, req) {
  const explicitBase = cleanTwilioEnv(process.env.WEBHOOK_BASE_URL);
  const base = (explicitBase || getPublicBackendUrl(req)).replace(/\/$/, '');
  const token = signCallbackToken(uid || 'unassigned');
  return `${base}${path}?cb=${encodeURIComponent(token)}`;
}

// 6. Twilio Webhook endpoint (called by Twilio)
router.post('/webhook', twilioWebhookMiddleware, async (req, res) => {
  // Owner identity for this callback: the HMAC-signed ?cb= token (bound when
  // the dial was created), else Twilio's signed From/To legs, else a
  // server-side number lookup. The legacy ?apiKey=<uid> query param is
  // ignored — it was client-trustable.
  let callbackUid = verifyCallbackToken(req.query.cb, req);
  const body = req.body || {};
  const {
    CallSid,
    DialCallSid,
    From,
    To,
    CallStatus,
    DialCallStatus,
    CallDuration,
    DialCallDuration,
    RecordingUrl,
    RecordingSid,
    RecordingDuration,
    RecordingStatus,
    Direction
  } = body;
  
  // C1: canonical doc id = the PARENT call leg (CallSid). The <Dial> action
  // callback's DialCallSid is the child leg — using it as the doc id created
  // a second doc per answered call. It is stored as a `childLegSid` field
  // instead, so parent+child data merges into ONE call_logs doc (Firestore
  // merge makes the writes idempotent).
  const callSid = CallSid || DialCallSid;
  const childLegSid = (DialCallSid && DialCallSid !== callSid) ? DialCallSid : null;
  const status = CallStatus || DialCallStatus || (RecordingStatus === 'completed' ? 'completed' : 'unknown');
  const durationSeconds = parseInt(CallDuration || DialCallDuration || RecordingDuration || '0', 10) || 0;
  const durationFormatted = formatDuration(durationSeconds);

  const isClientCaller = (From && From.startsWith('client:')) || (body.Caller && String(body.Caller).startsWith('client:'));
  const isClientTarget = (To && To.startsWith('client:')) || (body.Called && String(body.Called).startsWith('client:'));

  const isOutbound = isClientCaller || Boolean(Direction && (Direction.includes('outbound') || Direction.includes('terminating')));
  
  let agentDid;
  let externalNumber;
  let agentUid = '';
  if (isClientCaller) {
    agentUid = From.replace('client:', '');
    agentDid = agentUid;
    externalNumber = To;
  } else if (isClientTarget) {
    agentUid = To.replace('client:', '');
    agentDid = agentUid;
    externalNumber = From;
  } else if (isOutbound) {
    agentDid = From;
    externalNumber = To;
  } else {
    agentDid = To;
    externalNumber = From;
  }
  const agentName = agentDid;

  // Phase B (attribution): for client-originated legs agentDid is a Firebase
  // UID, not a phone number. Resolve the agent's REAL E.164 line the same way
  // the dialer token endpoint does (findAssignedNumberForUid) so the
  // assignedNumber OR-branch works for outbound calls. The UID is preserved
  // separately in agentUid.
  let agentLine = formatToE164(agentDid);
  if (agentUid) {
    try {
      agentLine = formatToE164(await findAssignedNumberForUid(agentUid)) || agentLine;
    } catch (e) {
      console.warn('[Twilio Webhook] agent line lookup failed:', e.message);
    }
  }

  // Format recording URL to ensure direct MP3 access
  let formattedRecordingUrl = '';
  if (RecordingUrl) {
    formattedRecordingUrl = RecordingUrl.endsWith('.mp3') ? RecordingUrl : `${RecordingUrl}.mp3`;
  }

  // Auto-detect owner when no signed callback token was supplied.
  // From/To legs here are Twilio-signed (webhook signature enforced above).
  if (!callbackUid) {
    if (isClientCaller) {
      callbackUid = From.replace('client:', '');
    } else if (isClientTarget) {
      callbackUid = To.replace('client:', '');
    } else {
      callbackUid = (await findOwner(agentDid)) || (await findOwner(To)) || 'unassigned';
    }
  }

  console.log(`[Twilio Webhook] Call event for user ${callbackUid}:`, req.body);

  // Broadcast to the frontend SSE client
  if (callbackUid && callbackUid !== 'unassigned') {
    broadcastToUser(callbackUid, 'call_event', {
      event: (status === 'completed' || RecordingStatus === 'completed') ? 'ended' : 'started',
      callType: isOutbound ? 'Outbound' : 'Inbound',
      number: externalNumber || '',
      duration: durationFormatted,
      agent: agentName,
      callId: callSid || '',
      notes: `Call Status: ${status}`,
      recordingUrl: formattedRecordingUrl
    });
  }

  // Persist to Firestore unconditionally (for all resolved or unassigned users)
  if (callSid) {
    try {
      if (formattedRecordingUrl && !externalNumber) {
        // Pure recording status callback from Twilio: only update recording metadata!
        await persistCallLog(callSid, {
          audioUrl: formattedRecordingUrl,
          recordingUrl: formattedRecordingUrl,
          recordingSid: RecordingSid || '',
          recordingDuration: parseInt(RecordingDuration || '0', 10) || durationSeconds
        }, { recordingOnly: true });
        console.log(`[Twilio Webhook] Attached recording ${RecordingSid} to call ${callSid}`);
      } else {
        const ownerUid = (callbackUid && callbackUid !== 'unassigned') ? callbackUid : 'unassigned';
        const { name: resContact, company: resComp } = await resolveContactByPhone(externalNumber);
        const { userName: resUserName, userEmail: resUserEmail } = await findUserMetaByUid(ownerUid);

        const logData = {
          id: callSid,
          callSid: callSid,
          ...(childLegSid ? { childLegSid } : {}),
          phoneNumber: externalNumber || 'Unknown',
          contactName: resContact || 'Twilio Contact',
          company: resComp || '',
          type: isOutbound ? 'outbound' : 'inbound',
          direction: isOutbound ? 'outbound' : 'inbound',
          from: isOutbound ? (agentDid || '') : (externalNumber || ''),
          to: isOutbound ? (externalNumber || '') : (agentDid || ''),
          assignedNumber: agentLine || '',
          agentUid: agentUid || '',
          timestamp: new Date().toISOString(),
          duration: durationSeconds,
          durationFormatted,
          status,
          notes: `Call Status: ${status}`,
          userId: ownerUid,
          userName: resUserName || 'Unassigned',
          userEmail: resUserEmail || '',
          source: 'Twilio Webhook'
        };
        if (formattedRecordingUrl) {
          logData.audioUrl = formattedRecordingUrl;
          logData.recordingUrl = formattedRecordingUrl;
          if (RecordingSid) logData.recordingSid = RecordingSid;
          if (RecordingDuration) logData.recordingDuration = parseInt(RecordingDuration, 10) || 0;
        }
        await persistCallLog(callSid, logData);
        console.log(`[Twilio Webhook] Persisted call log ${callSid} for user ${ownerUid} (Recording: ${formattedRecordingUrl ? 'YES' : 'NO'})`);
      }
    } catch (e) {
      console.error('[Twilio Webhook] Firestore write error:', e);
    }
  }

  // Twilio expects a valid TwiML response or just a 200 OK. 
  res.set('Content-Type', 'text/xml');
  res.send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
});

// Twilio inbound voice route. This is the VoiceUrl for Twilio phone numbers.
// It routes PSTN inbound calls to the assigned CRM browser client.
export const handleIncomingVoice = async (req, res) => {
  const { CallSid, From, To } = req.body || {};
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();

  const ownerUid = (await findOwner(To)) || 'unassigned';
  console.log(`[Twilio Incoming Voice] From ${From} to ${To}; resolved owner ${ownerUid}`);

  if (!ownerUid || ownerUid === 'unassigned') {
    response.say('We could not route your call. Please try again later.');
    response.hangup();
    res.set('Content-Type', 'text/xml');
    return res.send(response.toString());
  }

  registerUserTelephony(To, ownerUid);

  if (CallSid) {
    try {
      const { name: resContact, company: resComp } = await resolveContactByPhone(From);
      const { userName: resUserName, userEmail: resUserEmail } = await findUserMetaByUid(ownerUid);

      await persistTwilioRecord('call_logs', CallSid, {
        id: CallSid,
        phoneNumber: From || 'Unknown',
        // Phase B: inbound calls carry the DID that was dialed so the
        // assignedNumber OR-branch works for the rep who owns the line.
        assignedNumber: formatToE164(To) || '',
        contactName: resContact || '',
        company: resComp || '',
        type: 'inbound',
        direction: 'inbound',
        timestamp: new Date().toISOString(),
        duration: 0,
        durationFormatted: '00:00:00',
        status: 'ringing',
        notes: 'Inbound call ringing in CRM',
        userId: ownerUid,
        userName: resUserName || 'Unassigned',
        userEmail: resUserEmail || '',
        source: 'Twilio Incoming Voice'
      });
    } catch (e) {
      console.error('[Twilio Incoming Voice] Firestore write error:', e);
    }
  }

  // Main-office line detection: the company line (or an owner resolved as the
  // company entry / an admin) rings every admin. Admins are resolved
  // server-side by role — no hardcoded UIDs.
  const toDigits = String(To || '').replace(/[^\d]/g, '');
  const companyDigits = digitsOnly(COMPANY_FALLBACK_NUMBER);
  const is1800TollFree = toDigits && digitsOnly('+611800497107').slice(-8) === toDigits.slice(-8);
  const isCompanyLine = (toDigits && companyDigits && toDigits.slice(-8) === companyDigits.slice(-8)) || is1800TollFree;
  const isAdminTarget = ownerUid === 'company_line' || callerIsAdmin(ownerUid) || isCompanyLine;

  let notifyUsers = [ownerUid];
  if (isAdminTarget) {
    await refreshAttributionMap();
    const admins = new Set();
    for (const entry of attributionMap.values()) {
      if (entry && (entry.role === 'admin' || entry.role === 'support_agent' || entry.email === 'operations@humefreight.com.au') && entry.uid) admins.add(entry.uid);
    }
    notifyUsers = [...new Set([...admins, ownerUid])];
    console.log(`[Twilio Incoming Voice] Main office line called; simul-ringing admin & operations clients`);
  }

  // 'company_line' is a sentinel value meaning "no specific owner" — it is not a real
  // Twilio client identity, so strip it before broadcasting SSE events and before
  // building dial.client() entries to keep logs and TwiML clean.
  const realUserIds = notifyUsers.filter(uid => uid && uid !== 'company_line');

  realUserIds.forEach(uid => {
    broadcastToUser(uid, 'call_event', {
      event: 'started',
      callType: 'Inbound',
      number: From || '',
      duration: '00:00:00',
      agent: To || '',
      callId: CallSid || '',
      notes: 'Inbound call ringing',
      recordingUrl: ''
    });
  });

  const dial = response.dial({
    record: 'record-from-answer-dual',
    action: signedCallbackUrl('/api/twilio/webhook', ownerUid, req),
    method: 'POST',
    recordingStatusCallback: signedCallbackUrl('/api/twilio/webhook', ownerUid, req),
    recordingStatusCallbackMethod: 'POST'
  });

  if (isAdminTarget) {
    for (const uid of realUserIds) dial.client(uid);
  } else {
    dial.client(ownerUid);
  }

  response.say('The team member is currently unavailable. Please call back shortly.');
  response.hangup();

  res.set('Content-Type', 'text/xml');
  res.send(response.toString());
};

router.post('/incoming-voice', twilioWebhookMiddleware, handleIncomingVoice);
router.post('/incoming-call', twilioWebhookMiddleware, handleIncomingVoice);

// 7. Twilio SMS Webhook endpoint
export const handleIncomingSms = async (req, res) => {
  const { MessageSid, MessageStatus, SmsSid, From, To, Body, SmsStatus } = req.body || {};

  // Delivery-status callback for an outbound message (no Body param at all):
  // update the stored record's status and stop — this is not an inbound
  // message. An inbound SMS always carries the Body key (even when empty).
  const statusSid = MessageSid || SmsSid;
  const hasBodyParam = req.body && Object.prototype.hasOwnProperty.call(req.body, 'Body');
  if (statusSid && (MessageStatus || !hasBodyParam)) {
    const newStatus = String(MessageStatus || SmsStatus || 'unknown').toLowerCase();
    try {
      await persistTwilioRecord('messages', statusSid, {
        id: statusSid,
        status: newStatus,
        lastStatusUpdate: new Date().toISOString()
      });
      console.log(`[Twilio SMS Webhook] Status update ${statusSid} -> ${newStatus}`);
    } catch (e) {
      console.error('[Twilio SMS Webhook] Status update write error:', e.message);
    }
    return res.status(200).send('OK');
  }

  // Owner identity: HMAC-signed ?cb= token first, else server-side number
  // lookup. The legacy ?apiKey=<uid> query param is ignored.
  let callbackUid = verifyCallbackToken(req.query.cb, req);
  
  // Twilio sends incoming SMS with From = external, To = Twilio number
  // Direction is implied as inbound if it hits this webhook (Twilio numbers receive SMS)
  const agentDid = To;
  const externalNumber = From;

  if (!callbackUid) {
    callbackUid = (await findOwner(agentDid)) || 'unassigned';
  }

  console.log(`[Twilio SMS Webhook] Inbound SMS from ${externalNumber} to ${agentDid} (User: ${callbackUid}): "${Body?.substring(0, 40)}"`);

  // Resolve contact details from CRM database
  let resolvedContact = { name: null, company: null };
  try {
    resolvedContact = await resolveContactByPhone(externalNumber);
  } catch (err) {
    console.warn('[Twilio SMS Webhook] Contact lookup error:', err.message);
  }

  const ssePayload = {
    number: externalNumber || '',
    text: Body || '',
    smsId: SmsSid || '',
    direction: 'inbound',
    status: SmsStatus || 'received',
    assignedNumber: agentDid || '',
    contactName: resolvedContact.name || 'Twilio Contact',
    companyName: resolvedContact.company || ''
  };

  // Broadcast to assigned owner
  if (callbackUid && callbackUid !== 'unassigned') {
    broadcastToUser(callbackUid, 'sms_event', ssePayload);
  }

  // Also broadcast to admin accounts so the shared/office inbox stays in
  // real-time sync. Admins are resolved server-side by role.
  await refreshAttributionMap();
  const seenAdmins = new Set([callbackUid]);
  for (const entry of attributionMap.values()) {
    if (entry && entry.role === 'admin' && entry.uid && !seenAdmins.has(entry.uid)) {
      seenAdmins.add(entry.uid);
      broadcastToUser(entry.uid, 'sms_event', ssePayload);
    }
  }

  // Persist to Firestore unconditionally (for all resolved or unassigned users)
  if (SmsSid) {
    try {
      const ownerUid = (callbackUid && callbackUid !== 'unassigned') ? callbackUid : 'unassigned';
      await persistTwilioRecord('messages', SmsSid, {
        id: SmsSid,
        phoneNumber: externalNumber || 'Unknown',
        assignedNumber: agentDid || '',
        contactName: resolvedContact.name || 'Twilio Contact',
        companyName: resolvedContact.company || '',
        direction: 'inbound',
        timestamp: new Date().toISOString(),
        text: Body || '',
        status: SmsStatus || 'received',
        userId: ownerUid,
        source: 'Twilio Webhook'
      });
      console.log(`[Twilio SMS Webhook] Persisted SMS ${SmsSid} for line ${agentDid} (owner: ${ownerUid})`);

      // Create real-time in-app notification for the intended recipient(s)
      const recipientUids = new Set();
      if (ownerUid && ownerUid !== 'unassigned') {
        recipientUids.add(ownerUid);
      } else {
        for (const adminUid of seenAdmins) {
          if (adminUid && adminUid !== 'unassigned') recipientUids.add(adminUid);
        }
      }
      const senderLabel = resolvedContact.name || externalNumber || 'Contact';
      const msgPreview = (Body || '').trim() || 'Sent an SMS message';
      const actionUrl = `/messages?phone=${encodeURIComponent(externalNumber || '')}`;
      const notifTimestamp = new Date().toISOString();
      await Promise.allSettled(
        Array.from(recipientUids).map((targetUid) =>
          persistTwilioRecord('notifications', `sms_${SmsSid}_${targetUid}`, {
            userId: targetUid,
            title: `New message from ${senderLabel}`,
            body: msgPreview,
            type: 'sms',
            status: 'unread',
            timestamp: notifTimestamp,
            actionUrl,
            externalId: SmsSid
          })
        )
      );
    } catch (e) {
      console.error('[Twilio SMS Webhook] Firestore write error:', e);
    }
  }

  res.set('Content-Type', 'text/xml');
  res.send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
};

router.post('/sms-webhook', twilioWebhookMiddleware, handleIncomingSms);
router.post('/incoming-sms', twilioWebhookMiddleware, handleIncomingSms);
router.post('/sms', twilioWebhookMiddleware, handleIncomingSms);

// 7. Twilio API Proxy: Fetch Historical Calls & SMS (Recursive Pagination)
const twilioHistoryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  message: { error: 'Too many requests to Twilio history, please try again later.' }
});

// ─── HISTORY SYNC JOBS (C4) ─────────────────────────────────────────────
// /history runs as a tracked background job: POST returns a jobId immediately,
// GET /history-status/:jobId reports progress and the final summary (counts
// written/skipped/errors), and a concurrency guard rejects a second
// concurrent run. Completions are also logged to the `sync_runs` collection
// so status survives restarts.
const historyJobs = new Map();
let activeHistoryJobId = null;

function pruneHistoryJobs() {
  if (historyJobs.size <= 50) return;
  const ordered = [...historyJobs.entries()].sort(
    (a, b) => new Date(a[1].startedAt).getTime() - new Date(b[1].startedAt).getTime()
  );
  for (const [id] of ordered.slice(0, ordered.length - 50)) historyJobs.delete(id);
}

async function logSyncRun(entry) {
  try {
    if (hasFirestore) {
      await admin.firestore().collection('sync_runs').add({ ...entry, loggedAt: new Date().toISOString() });
    }
  } catch (e) {
    console.warn('[Sync Runs] log note:', e.message);
  }
}

router.get('/history-status/:jobId', requireFirebaseAuth, async (req, res) => {
  const jobId = String(req.params.jobId || '');
  const job = historyJobs.get(jobId);
  if (job) return res.json({ ...job });
  // Durable fallback: a completed job logged to sync_runs (different instance
  // or process restart).
  try {
    if (hasFirestore) {
      const snap = await admin.firestore().collection('sync_runs').where('jobId', '==', jobId).limit(1).get();
      if (!snap.empty) {
        const data = snap.docs[0].data() || {};
        return res.json({ jobId, status: data.status || 'completed', ...data });
      }
    }
  } catch (e) {
    console.warn('[History Status] sync_runs lookup note:', e.message);
  }
  return res.status(404).json({ error: 'Unknown history job id' });
});

router.post('/history', requireFirebaseAuth, twilioHistoryLimiter, async (req, res) => {
  const { adminUid, fullSync } = req.body || {};
  const userIdentifier = adminUid || 'default';

  // C4: concurrency guard — reject a second concurrent run instead of
  // stacking duplicate syncs.
  const active = activeHistoryJobId ? historyJobs.get(activeHistoryJobId) : null;
  if (active && active.status === 'running') {
    return res.status(409).json({
      error: 'A history sync is already running',
      jobId: activeHistoryJobId,
      status: 'running',
      startedAt: active.startedAt
    });
  }

  // Track this run as a job and return its id immediately; the sync continues
  // in the background. Progress/final summary: GET /history-status/:jobId.
  const jobId = `hist_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const job = {
    jobId,
    status: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    adminUid: adminUid || null,
    fullSync: Boolean(fullSync),
    calls: 0,
    sms: 0,
    skipped: 0,
    errors: []
  };
  historyJobs.set(jobId, job);
  pruneHistoryJobs();
  activeHistoryJobId = jobId;
  res.status(202).json({ status: 'Sync Started', jobId });

  const finishHistoryJob = async (ok) => {
    job.status = ok ? 'completed' : 'failed';
    job.finishedAt = new Date().toISOString();
    if (activeHistoryJobId === jobId) activeHistoryJobId = null;
    await logSyncRun({
      kind: 'history',
      jobId,
      status: job.status,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      fullSync: job.fullSync,
      calls: job.calls,
      sms: job.sms,
      skipped: job.skipped,
      errors: job.errors
    });
  };

  // Background sync job. Uses the shared env-backed Twilio client; team
  // attribution is resolved server-side only — client-supplied team maps are
  // never trusted. Failures are logged, not lost.
  (async () => {
    if (!twilioConfigured()) {
      const msg = 'Twilio is not configured on the server (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN). Set them in .env and restart the backend.';
      console.error(`[Twilio History] ${msg}`);
      job.errors.push(msg);
      await finishHistoryJob(false);
      return;
    }
    try {
      const twilioClient = getSharedTwilioClient();
      const ninetyDaysAgo = new Date();
      ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - (fullSync ? 90 : 1));
      const historyCutoff = ninetyDaysAgo.getTime() < SYNC_CUTOFF_MS ? new Date(SYNC_CUTOFF_MS) : ninetyDaysAgo;

      const userOwnerMap = async (externalStr) => await findOwner(externalStr);

      let totalCalls = 0;
      let totalSms = 0;
      let totalSkipped = 0;
      const jobErrors = [];
      let pageNum = 1;

      // 0. Fetch Recordings Map for Direct MP3 playback
      const recMap = new Map();
      try {
        const recList = await twilioClient.recordings.list({ dateCreatedAfter: historyCutoff, limit: 1000 });
        for (const r of recList) {
          const directMp3 = `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_CONFIG.accountSid}/Recordings/${r.sid}.mp3`;
          recMap.set(r.callSid, { url: directMp3, sid: r.sid, duration: parseInt(r.duration || '0', 10) });
        }
      } catch (rErr) {
        console.warn('[Twilio Sync] Could not load recordings batch:', rErr.message);
      }

      // 1. Fetch Calls Recursively
      let callsPage = await twilioClient.calls.page({
        startTimeAfter: historyCutoff,
        pageSize: 1000
      });

      while (callsPage) {
        const batch = await Promise.all(callsPage.instances.map(async (call) => {
          let isOutbound = call.direction.includes('outbound') || call.direction.includes('terminating');
          let externalNumber = (isOutbound ? call.to : call.from) || '';
          let internalNumber = (isOutbound ? call.from : call.to) || '';
          
          if (externalNumber.includes('sip:')) externalNumber = externalNumber.split('@')[0].replace('sip:', '');
          if (internalNumber.includes('sip:')) internalNumber = internalNumber.split('@')[0].replace('sip:', '');
          
          const ownerUid = (await userOwnerMap(internalNumber)) || 'unassigned';
          const recInfo = recMap.get(call.sid) || (call.parentCallSid ? recMap.get(call.parentCallSid) : null);
          const recordingUrl = recInfo ? recInfo.url : null;

          const recordObj = {
            id: call.sid,
            callSid: call.sid,
            parentCallSid: call.parentCallSid || null,
            phoneNumber: externalNumber || 'Unknown',
            type: isOutbound ? 'outbound' : 'inbound',
            direction: isOutbound ? 'outbound' : 'inbound',
            timestamp: new Date(call.startTime || call.dateCreated).toISOString(),
            duration: parseInt(call.duration || '0', 10) || 0,
            durationFormatted: formatDuration(call.duration),
            status: call.status,
            audioUrl: recordingUrl,
            recordingUrl: recordingUrl,
            notes: `Call Status: ${call.status}`,
            userId: ownerUid,
            source: 'Twilio Sync'
          };

          if (recInfo) {
            recordObj.recordingSid = recInfo.sid;
            recordObj.recordingDuration = recInfo.duration;
          }

          return recordObj;
        }));

        // C1: merge dual legs (parent+child) into ONE doc before persisting.
        // Parents sort first so the merged canonical record keeps the parent
        // SID; lone child legs are re-keyed to their parent SID so grouping
        // call_logs by logical call yields exactly 1 doc.
        const parentsFirst = [...batch].sort((a, b) => (a.parentCallSid ? 1 : 0) - (b.parentCallSid ? 1 : 0));
        const mergedCalls = consolidateDualLegs(parentsFirst);
        for (const rec of mergedCalls) {
          const canonicalId = (rec.parentCallSid && rec.parentCallSid !== rec.callSid)
            ? rec.parentCallSid
            : (rec.callSid || rec.id);
          rec.id = canonicalId;
          rec.callSid = canonicalId;
          if (rec.childCallSid && !rec.childLegSid) rec.childLegSid = rec.childCallSid;
        }
        const deduped = batch.length - mergedCalls.length;

        await persistTwilioRecords('call_logs', mergedCalls);
        totalCalls += mergedCalls.length;
        totalSkipped += deduped;
        job.calls = totalCalls;
        job.sms = totalSms;
        job.skipped = totalSkipped;
        broadcastToUser(userIdentifier, 'sync_progress', { page: pageNum, calls: totalCalls, sms: totalSms, skipped: totalSkipped, syncType: 'calls' });
        
        if (callsPage.nextPageUrl) {
          pageNum++;
          callsPage = await callsPage.nextPage();
        } else {
          break;
        }
      }

      pageNum = 1;

      // 2. Fetch SMS Recursively
      let smsPage = await twilioClient.messages.page({
        dateSentAfter: historyCutoff,
        pageSize: 1000
      });

      while (smsPage) {
        const batch = await Promise.all(smsPage.instances.map(async (msg) => {
          let isOutbound = msg.direction.includes('outbound');
          const externalNumber = isOutbound ? msg.to : msg.from;
          const internalNumber = isOutbound ? msg.from : msg.to;
          
          let resolvedContact = { name: null, company: null };
          try {
            resolvedContact = await resolveContactByPhone(externalNumber);
          } catch (e) {}

          // A2: resolve the owner inside the SMS batch builder, exactly as the
          // calls branch does (ownerUid was only declared in the calls scope).
          const ownerUid = (await userOwnerMap(internalNumber)) || 'unassigned';

          return {
            id: msg.sid,
            phoneNumber: externalNumber || 'Unknown',
            assignedNumber: internalNumber || '',
            contactName: resolvedContact.name || 'Twilio Contact',
            companyName: resolvedContact.company || '',
            direction: isOutbound ? 'outbound' : 'inbound',
            timestamp: new Date(msg.dateSent || msg.dateCreated).toISOString(),
            text: msg.body || '',
            status: msg.status,
            userId: ownerUid,
            source: 'Twilio Sync'
          };
        }));

        await persistTwilioRecords('messages', batch);
        totalSms += batch.length;
        job.sms = totalSms;
        broadcastToUser(userIdentifier, 'sync_progress', { page: pageNum, calls: totalCalls, sms: totalSms, skipped: totalSkipped, syncType: 'sms' });

        if (smsPage.nextPageUrl) {
          pageNum++;
          smsPage = await smsPage.nextPage();
        } else {
          break;
        }
      }

      // C4: final summary — counts written/skipped/errors, on the job record,
      // the SSE event, and the durable sync_runs log.
      job.calls = totalCalls;
      job.sms = totalSms;
      job.skipped = totalSkipped;
      job.errors = jobErrors;
      await finishHistoryJob(true);
      broadcastToUser(userIdentifier, 'sync_complete', { jobId, calls: totalCalls, sms: totalSms, skipped: totalSkipped, errors: jobErrors });
      console.log(`[Twilio Deep Sync] Completed job ${jobId}. Calls: ${totalCalls}, SMS: ${totalSms}, deduped: ${totalSkipped}`);

    } catch (e) {
      console.error('[Twilio Sync Error]', e);
      job.errors = [e.message];
      await finishHistoryJob(false);
      broadcastToUser(userIdentifier, 'sync_error', { jobId, message: e.message });
    }
  })().catch(err => console.error('[Twilio History Job] Unhandled error:', err.message));
});



// 9. Twilio API Proxy: Auto-Configure Webhooks
// Admin only. Credentials come from server env (TWILIO_ACCOUNT_SID /
// TWILIO_AUTH_TOKEN) — request-body credentials are NOT accepted, so a
// compromised admin token can't be used to point webhooks at an attacker's
// Twilio account.
router.post('/configure-webhooks', requireFirebaseAuth, requireAdmin, async (req, res) => {
  const accountSid = TWILIO_CONFIG.accountSid;
  const authToken = TWILIO_CONFIG.authToken;
  const { webhookUrl } = req.body || {};
  if (!accountSid || !authToken) return res.status(500).json({ error: 'Twilio not configured on server' });
  if (!webhookUrl) return res.status(400).json({ error: 'Missing webhookUrl parameter' });

  try {
    const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
    
    // Fetch all incoming numbers
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/IncomingPhoneNumbers.json`, {
      headers: { 'Authorization': `Basic ${auth}` }
    });
    
    if (!response.ok) {
      const err = await response.json();
      throw new Error(err.message || 'Failed to fetch numbers');
    }
    
    const data = await response.json();
    let updatedCount = 0;
    
    const incomingVoiceUrl = webhookUrl.replace(/\/webhook(\?|$)/, '/incoming-voice$1');

    // Update each number's VoiceUrl, SmsUrl, and StatusCallback
    const IGNORED_NUMBERS = new Set(['+61468168100']);
    for (const num of data.incoming_phone_numbers) {
      if (IGNORED_NUMBERS.has(num.phone_number)) {
        console.log(`[Twilio Webhook Config] Skipping ignored external/SIP trunk number: ${num.phone_number}`);
        continue;
      }
      const updateParams = new URLSearchParams();
      updateParams.append('VoiceUrl', incomingVoiceUrl);
      updateParams.append('VoiceMethod', 'POST');
      
      const smsWebhookUrl = webhookUrl.replace(/\/webhook(\?|$)/, '/sms-webhook$1');
      updateParams.append('SmsUrl', smsWebhookUrl);
      updateParams.append('SmsMethod', 'POST');

      updateParams.append('StatusCallback', webhookUrl);
      updateParams.append('StatusCallbackMethod', 'POST');
      
      const updateRes = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/IncomingPhoneNumbers/${num.sid}.json`, {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: updateParams.toString()
      });
      
      if (updateRes.ok) {
        updatedCount++;
      } else {
        console.error(`Failed to update ${num.phone_number}`);
      }
    }
    
    res.json({ success: true, count: updatedCount, total: data.incoming_phone_numbers.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 9. Twilio WebRTC: Generate Voice Access Token
export async function handleGenerateToken(req, res) {
  const requestedIdentity = req.body?.identity;
  const identity = req.uid;

  if (requestedIdentity && requestedIdentity !== req.uid) {
    return res.status(403).json({ error: 'Token identity must match authenticated user' });
  }

  // Authoritative server-side resolution of assigned number (prevents caller ID spoofing)
  let effectivePhone = null;
  const rosterMatch = KNOWN_TEAM_ROSTER.find(
    m => m.uid === identity || (req.user?.email && m.email?.toLowerCase() === req.user.email.toLowerCase())
  );
  if (rosterMatch?.phone) {
    effectivePhone = rosterMatch.phone;
  }
  if (!effectivePhone && hasFirestore) {
    try {
      const userDoc = await admin.firestore().collection('users').doc(identity).get();
      if (userDoc.exists) {
        const data = userDoc.data();
        effectivePhone = data.assignedNumber || data.phone || data.twilioNumber;
      }
    } catch (e) {
      console.warn('[Twilio Token] Firestore user phone lookup notice:', e.message);
    }
  }

  // Admins may explicitly specify an assigned number if configuring or testing lines
  const isAdmin = checkUserAdmin(req, rosterMatch);
  if (isAdmin && req.body?.phone) {
    const requestedPhone = formatToE164(req.body.phone);
    if (requestedPhone) {
      effectivePhone = requestedPhone;
    }
  }

  if (!effectivePhone) {
    effectivePhone = COMPANY_FALLBACK_NUMBER;
  }

  if (effectivePhone) {
    registerUserTelephony(effectivePhone, identity);
    const existing = inMemoryTeamRegistry.get(identity) || {};
    inMemoryTeamRegistry.set(identity, { ...existing, uid: identity, phone: effectivePhone });
    const cleanDigits = effectivePhone.replace(/[^\d]/g, '').slice(-8);
    if (cleanDigits) {
      inMemoryTeamRegistry.set(cleanDigits, { ...existing, uid: identity, phone: effectivePhone });
    }
  }

  const AccessToken = twilio.jwt.AccessToken;
  const VoiceGrant = AccessToken.VoiceGrant;

  const twilioAccountSid = TWILIO_CONFIG.accountSid;
  const twilioApiKey = TWILIO_CONFIG.apiKey;
  const twilioApiSecret = TWILIO_CONFIG.apiSecret;
  const twilioAppSid = TWILIO_CONFIG.twimlAppSid;

  if (!twilioAccountSid || !twilioApiKey || !twilioApiSecret || !twilioAppSid) {
    return res.status(500).json({ error: 'Missing Twilio WebRTC environment variables' });
  }

  // Create a "grant" which enables a client to use Voice as a given user
  const voiceGrant = new VoiceGrant({
    outgoingApplicationSid: twilioAppSid,
    incomingAllow: true // allow inbound calls
  });

  // Compensate for clock skew between the host and Twilio by backdating `nbf`
  // 120s (the SDK sets iat itself; nbf is the not-before bound Twilio enforces).
  const now = Math.floor(Date.now() / 1000);
  const accessToken = new AccessToken(twilioAccountSid, twilioApiKey, twilioApiSecret, {
    identity,
    ttl: 3600,
    nbf: now - 120
  });
  accessToken.addGrant(voiceGrant);
  const jwtToken = accessToken.toJwt();

  sendSlackNotification(`[Telephony] Dialer connected: User ${identity} successfully generated WebRTC voice token (line: ${effectivePhone || 'unknown'}).`).catch(console.error);

  res.json({ token: jwtToken, identity, effectivePhone });
}
router.post('/token', requireFirebaseAuth, handleGenerateToken);

// Helper to format number to E.164
export function formatToE164(phone) {
  if (!phone) return '';
  let cleaned = phone.replace(/[^\d+]/g, '');
  if (cleaned.startsWith('061') && cleaned.length === 12) {
    return '+' + cleaned.substring(1);
  }
  if (cleaned.startsWith('61') && cleaned.length === 11) {
    return '+' + cleaned;
  }
  if (cleaned.startsWith('04') && cleaned.length === 10) {
    return '+61' + cleaned.substring(1);
  }
  if (cleaned.startsWith('4') && cleaned.length === 9) {
    return '+61' + cleaned;
  }
  if (cleaned.startsWith('0') && cleaned.length === 10) {
    return '+61' + cleaned.substring(1);
  }
  if (!cleaned.startsWith('+') && cleaned.length > 0) {
    return '+' + cleaned;
  }
  return cleaned;
}

// Destination policy & Toll-Fraud prevention
export function isAllowedCallDestination(target) {
  if (!target || typeof target !== 'string') return false;
  const trimmed = target.trim();
  if (!trimmed) return false;

  // Internal client routing (browser WebRTC client identity e.g. "client:user123")
  if (trimmed.startsWith('client:') || !/^[\d\+\-\(\) ]+$/.test(trimmed)) {
    return true;
  }

  const clean = trimmed.replace(/[^\d+]/g, '');
  const digits = clean.replace(/\+/g, '');

  // Australian 13 numbers are 6 digits (13XXXX). Standard phone numbers are 8 to 15 digits.
  const isAu13 = /^13\d{4}$/.test(digits);
  if (!isAu13 && (digits.length < 8 || digits.length > 15)) {
    return false;
  }

  // Block Australian premium rate services & North American 1-900:
  // 1900, 1901, 1902, 1906, 0055 (can be formatted as 1900..., 01900..., +611900..., 611900..., +1900..., 1900...)
  if (/^(?:61)?0?190\d/.test(digits) || /^190\d/.test(digits) || /^1900\d/.test(digits) || /^(?:1)?900\d{7}$/.test(digits) || /^(?:61)?0?0055/.test(digits)) {
    return false;
  }

  // Block satellite and non-geographic international fraud destinations:
  // +870 (Inmarsat), +881 (Global Mobile Satellite), +882, +883 (International Networks)
  if (/^(?:87\d|88[1-3])/.test(digits)) {
    return false;
  }

  // Allowed country codes: Australia (+61), New Zealand (+64), North America (+1), United Kingdom (+44)
  const isAllowedCountry = (
    clean.startsWith('+61') || clean.startsWith('61') ||
    clean.startsWith('+64') || clean.startsWith('64') ||
    clean.startsWith('+1') || clean.startsWith('1') ||
    clean.startsWith('+44') || clean.startsWith('44')
  );

  // Local Australian numbers (standard landline/mobile or 13/1300/1800 numbers)
  const isLocalAu = (
    /^0[234578]\d{8}$/.test(digits) ||
    /^1[38]00\d{6}$/.test(digits) ||
    isAu13
  );

  return isAllowedCountry || isLocalAu;
}

// 10. Twilio WebRTC: Voice TwiML Routing (Outbound Browser Calls & Inbound Fallback)
router.post('/voice', twilioWebhookMiddleware, outboundVoiceLimiter, async (req, res) => {
  const { To } = req.body || {};
  const fromIsClient = Boolean(req.body?.From && req.body.From.startsWith('client:'));

  // Inbound PSTN call protection: a non-client From hitting /voice is an
  // external caller on a Hume line whose VoiceUrl points here.
  if (!fromIsClient && To) {
    console.log(`[Twilio Voice URL] Inbound PSTN call detected at /voice (From: ${req.body?.From}, To: ${To}). Routing via inbound handler.`);
    return handleIncomingVoice(req, res);
  }

  // The caller identity comes ONLY from Twilio's signed From=client:<uid>.
  // Client-supplied CallerId / userUid params are never trusted.
  const callerUid = fromIsClient ? String(req.body.From).replace('client:', '').trim() : null;
  if (!callerUid) {
    return res.status(400).send('Missing client identity');
  }

  // Strict server-side lookup: the caller must have an assigned number.
  // No silent company-line fallback here — the caller needs a real line.
  const senderNumber = await findAssignedNumberForUid(callerUid);
  if (!senderNumber) {
    console.error(`[Twilio Voice URL] Rejected call from client ${callerUid}: no assigned number`);
    return res.status(400).send('No assigned number for caller');
  }

  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();

  console.log(`[Twilio Voice URL] Routing outbound call from ${senderNumber} (UID: ${callerUid}) to ${To}`);

  if (To) {
    let target = To;
    // Format if it is a phone number
    if (/^[\d\+\-\(\) ]+$/.test(To)) {
      target = formatToE164(To);
    }

    if (!isAllowedCallDestination(target)) {
      console.warn(`[Twilio Voice URL] Toll fraud / disallowed destination blocked: ${target} (caller UID: ${callerUid})`);
      response.say('Calls to this destination are not permitted.');
      res.set('Content-Type', 'text/xml');
      return res.send(response.toString());
    }

    // The browser is calling out to an external phone number
    const callbackUrl = signedCallbackUrl('/api/twilio/webhook', callerUid, req);
    const dial = response.dial({ 
      callerId: formatToE164(senderNumber),
      record: 'record-from-answer-dual',
      timeout: 45,
      action: callbackUrl,
      method: 'POST',
      recordingStatusCallback: callbackUrl,
      recordingStatusCallbackMethod: 'POST'
    });
    
    // Check if we're calling another client identity or a real phone number
    if (/^[\d\+\-\(\) ]+$/.test(target)) {
      // Check if target is a known team member's Twilio number — if so, route
      // directly to their WebRTC client (browser-to-browser) rather than going
      // out to PSTN and hitting their number's Voice URL (which may be 3CX SIP).
      const targetClean = target.replace(/[^\d]/g, '').slice(-9);
      const teamMember = KNOWN_TEAM_ROSTER.find(m => m.phone && m.phone.replace(/[^\d]/g, '').slice(-9) === targetClean);
      if (teamMember) {
        console.log(`[Twilio Voice URL] Internal call from ${callerUid} to team member ${teamMember.name} (${teamMember.uid}) — routing via client`);
        dial.client(teamMember.uid);
      } else {
        dial.number(target);
      }
    } else {
      dial.client(target); // Call another browser client (internal call)
    }
  } else {
    response.say('Thanks for calling. Routing is not configured.');
  }

  res.set('Content-Type', 'text/xml');
  res.send(response.toString());
});

// 10b. Reject/Terminate Call via Twilio REST API (Admin or Owner-only)
// Used when declining an inbound call without an active WebRTC leg (SSE path).
export async function handleRejectCall(req, res) {
  const { callSid } = req.body || {};
  if (!callSid || typeof callSid !== 'string' || !callSid.startsWith('CA')) {
    return res.status(400).json({ error: 'Valid callSid required (must start with CA)' });
  }

  if (!twilioConfigured()) {
    return res.status(500).json({ error: 'Twilio not configured on server' });
  }

  const client = getSharedTwilioClient();
  const callerUid = req.uid;
  const rosterEntry = KNOWN_TEAM_ROSTER.find(
    m => m.uid === callerUid || (req.user?.email && m.email?.toLowerCase() === req.user.email.toLowerCase())
  );
  const isAdmin = checkUserAdmin(req, rosterEntry);

  try {
    const call = await client.calls(callSid).fetch();

    if (!isAdmin) {
      const ownerUid = (await findOwner(call.to)) || (await findOwner(call.from)) || 'unassigned';
      const isOwner = ownerUid === callerUid || (rosterEntry?.phone && (cleanDigits(call.to) === cleanDigits(rosterEntry.phone) || cleanDigits(call.from) === cleanDigits(rosterEntry.phone)));
      const isCompany = ownerUid === 'company_line';
      if (!isOwner && !isCompany) {
        return res.status(403).json({ error: 'Unauthorized to reject this call' });
      }
    }

    if (['completed', 'canceled', 'busy', 'no-answer', 'failed'].includes(call.status)) {
      return res.json({ success: true, callSid, status: call.status, alreadyClosed: true });
    }

    const updated = await client.calls(callSid).update({ status: 'completed' });
    console.log(`[Twilio Reject Call] Call ${callSid} terminated by user ${callerUid} (previous status: ${call.status})`);
    return res.json({ success: true, callSid, status: updated.status });
  } catch (err) {
    console.error(`[Twilio Reject Call Error] Call ${callSid}:`, err.message);
    if (err.status === 404 || err.code === 20404) {
      return res.json({ success: true, callSid, notFound: true });
    }
    return res.status(500).json({ error: err.message });
  }
}
router.post('/reject-call', requireFirebaseAuth, rejectCallLimiter, handleRejectCall);

// 11. Send Outbound SMS via Twilio
export async function handleSendSms(req, res) {
  const { to, body, fromNumber, messageKey } = req.body || {};
  if (!to || !body) {
    return res.status(400).json({ error: 'Missing to or body parameters' });
  }

  if (!isAllowedCallDestination(to)) {
    console.warn(`[Twilio Proxy] Disallowed SMS destination blocked: ${to} (sender UID: ${req.uid})`);
    return res.status(400).json({ error: 'SMS to this destination is not permitted.' });
  }

  // Idempotency: a retried send intent (same messageKey) returns the original
  // record instead of sending a duplicate SMS.
  if (messageKey) {
    if (hasFirestore) {
      try {
        const dupSnap = await admin.firestore().collection('messages').where('messageKey', '==', messageKey).limit(1).get();
        if (!dupSnap.empty) {
          const existing = { id: dupSnap.docs[0].id, ...dupSnap.docs[0].data() };
          console.log(`[Twilio Proxy] Duplicate SMS send intent ${messageKey} — returning existing SID ${existing.id}`);
          return res.json({ success: true, sid: existing.id, message: existing, deduped: true });
        }
      } catch (e) {
        console.warn('[Twilio Proxy] Idempotency lookup failed, proceeding with send:', e.message);
      }
    } else {
      try {
        const diskMsgs = loadPersistedMessages();
        const existing = diskMsgs.find(m => m.messageKey === messageKey);
        if (existing) {
          console.log(`[Twilio Proxy] Duplicate SMS send intent ${messageKey} (disk) — returning existing SID ${existing.id}`);
          return res.json({ success: true, sid: existing.id, message: existing, deduped: true });
        }
      } catch (e) {
        console.warn('[Twilio Proxy] Disk idempotency lookup note:', e.message);
      }
    }
  }

  // The sender line defaults to the caller's own assigned number (strict — no
  // company-line fallback). An explicit fromNumber is only honored when it
  // matches the caller's own number, or the caller is an admin.
  const ownNumber = await findAssignedNumberForUid(req.uid, req.user?.email);
  let senderNumber = ownNumber;
  if (fromNumber) {
    const requested = formatToE164(fromNumber);
    const isOwn = ownNumber && digitsOnly(requested).slice(-8) === digitsOnly(ownNumber).slice(-8);
    if (!isOwn && !callerIsAdmin(req.uid, req.user?.email)) {
      return res.status(403).json({ error: 'You can only send from your own assigned number' });
    }
    senderNumber = requested;
  }

  if (!senderNumber) {
    return res.status(403).json({ error: 'Access Denied: No registered phone number for sender' });
  }

  console.log(`[Twilio Proxy] Outgoing SMS. From: ${senderNumber}, To: ${to}`);

  if (!twilioConfigured()) return twilio503(res);
  const client = getTwilioClient();

  try {
    const targetTo = formatToE164(to);
    // Delivery receipts come back to /sms-webhook, which updates the stored
    // record's status. Skipped only when no public base URL is configured.
    const statusCallbackUrl = TWILIO_CONFIG.webhookBaseUrl
      ? `${TWILIO_CONFIG.webhookBaseUrl}/api/twilio/sms-webhook`
      : undefined;
    const message = await client.messages.create({
      from: senderNumber,
      to: targetTo,
      body: body.trim(),
      ...(statusCallbackUrl ? { statusCallback: statusCallbackUrl } : {})
    });

    console.log(`[Twilio Proxy] Sent SMS from ${senderNumber} to ${targetTo}: "${body.substring(0, 30)}...", SID: ${message.sid}`);
    sendSlackNotification(`[SMS Sent] Outbound SMS from ${senderNumber} to ${targetTo}: "${body.substring(0, 50)}${body.length > 50 ? '...' : ''}" (SID: ${message.sid})`).catch(console.error);

    // Resolve contact details from CRM
    let resolvedContact = { name: null, company: null };
    try {
      resolvedContact = await resolveContactByPhone(targetTo);
    } catch (e) {}

    const record = {
      id: message.sid,
      phoneNumber: targetTo,
      assignedNumber: senderNumber,
      contactName: resolvedContact.name || 'Twilio Contact',
      companyName: resolvedContact.company || '',
      direction: 'outbound',
      timestamp: new Date().toISOString(),
      text: body.trim(),
      status: 'sent',
      userId: req.uid || 'unassigned',
      source: 'CRM Outbound SMS',
      messageKey: messageKey || null
    };

    try {
      await persistTwilioRecord('messages', message.sid, record);
      console.log(`[Twilio SMS] Persisted outbound SMS ${message.sid}`);
    } catch (e) {
      console.error('[Twilio SMS] Firestore write error on outbound:', e);
    }

    // Immediate SSE broadcast
    broadcastToUser(req.uid, 'sms_event', record);

    res.json({ success: true, sid: message.sid, message: record });
  } catch (err) {
    console.error('[Twilio Proxy SMS Error]', err.message);
    res.status(500).json({ error: err.message });
  }
}
router.post('/send-sms', requireFirebaseAuth, outboundSmsLimiter, handleSendSms);

// 11b. On-demand SMS Sync across all assigned numbers
router.post('/sync-sms', requireFirebaseAuth, async (req, res) => {
  if (!twilioConfigured()) return twilio503(res);
  const client = getTwilioClient();

  const { days = 30, limit = 200 } = req.body || {};
  const dateSentAfter = new Date();
  dateSentAfter.setDate(dateSentAfter.getDate() - parseInt(days, 10));

  try {
    console.log(`[Twilio Sync SMS] Fetching up to ${limit} messages sent after ${dateSentAfter.toISOString()}...`);
    const twilioMessages = await client.messages.list({
      dateSentAfter,
      limit: Math.min(parseInt(limit, 10) || 200, 1000)
    });

    const batch = [];
    for (const msg of twilioMessages) {
      const isOutbound = msg.direction.includes('outbound');
      const externalNumber = isOutbound ? msg.to : msg.from;
      const internalNumber = isOutbound ? msg.from : msg.to;
      
      const ownerUid = (await findOwner(internalNumber)) || 'unassigned';
      let resolvedContact = { name: null, company: null };
      try {
        resolvedContact = await resolveContactByPhone(externalNumber);
      } catch (e) {}

      batch.push({
        id: msg.sid,
        phoneNumber: externalNumber || 'Unknown',
        assignedNumber: internalNumber || '',
        contactName: resolvedContact.name || 'Twilio Contact',
        companyName: resolvedContact.company || '',
        direction: isOutbound ? 'outbound' : 'inbound',
        timestamp: new Date(msg.dateSent || msg.dateCreated).toISOString(),
        text: msg.body || '',
        status: msg.status || (isOutbound ? 'sent' : 'received'),
        userId: ownerUid,
        source: 'Twilio SMS Sync'
      });
    }

    if (batch.length > 0) {
      memoryCachedMessages = batch;
      await persistTwilioRecords('messages', batch);
    }

    console.log(`[Twilio Sync SMS] Successfully synced ${batch.length} SMS messages into Firestore`);
    res.json({ success: true, count: batch.length, messages: batch });
  } catch (err) {
    console.error('[Twilio Sync SMS Error]', err);
    res.status(500).json({ error: err.message });
  }
});

// 12. Stream Twilio Call Recording MP3 (authenticated + ownership-checked).
// CORS is enforced by the global middleware. The ?url= parameter is allow-listed
// to Twilio media hosts for this account only (closes the SSRF/credential-leak
// vector). For <audio> elements that cannot send Authorization headers, pass
// ?idToken=<firebase-id-token> (same pattern as the SSE endpoint).
router.get('/recording-stream', requireFirebaseAuth, async (req, res) => {
  const { url, sid, callSid } = req.query;
  const accountSid = TWILIO_CONFIG.accountSid;
  if (!accountSid || !TWILIO_CONFIG.authToken) {
    return res.status(500).json({ error: 'Twilio not configured' });
  }

  // Resolve the Twilio media URL. Only Twilio's own media hosts are allowed.
  let targetUrl = '';
  let recordingSid = '';
  if (sid && typeof sid === 'string' && /^RE[0-9a-f]{32}$/i.test(sid.trim())) {
    recordingSid = sid.trim();
    targetUrl = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Recordings/${recordingSid}.mp3`;
  } else if (url && typeof url === 'string') {
    let parsed = null;
    try { parsed = new URL(url); } catch { parsed = null; }
    const okHost = parsed && parsed.hostname === 'api.twilio.com';
    const okPath = parsed && parsed.pathname.startsWith(`/2010-04-01/Accounts/${accountSid}/Recordings/`);
    const m = parsed && parsed.pathname.match(/\/Recordings\/(RE[0-9a-f]{32})/i);
    if (!okHost || !okPath || !m) {
      return res.status(400).json({ error: 'Only Twilio media URLs for this account are allowed' });
    }
    recordingSid = m[1];
    targetUrl = url;
  } else if (!(callSid && typeof callSid === 'string')) {
    return res.status(400).json({ error: 'Provide sid, url, or callSid' });
  }

  // Ownership check: the caller must own the call log (or be admin). Fail closed.
  const access = await checkRecordingAccess(req, { callSid, recordingSid });
  if (!access.allowed) {
    return res.status(access.status).json({ error: access.error });
  }
  if (!targetUrl && access.doc && access.doc.recordingSid) {
    targetUrl = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Recordings/${access.doc.recordingSid}.mp3`;
  }
  if (!targetUrl) {
    return res.status(404).json({ error: 'No recording available for this call yet' });
  }

  try {
    // Single env-backed credential — no hardcoded fallbacks.
    const basicAuth = 'Basic ' + Buffer.from(`${TWILIO_CONFIG.accountSid}:${TWILIO_CONFIG.authToken}`).toString('base64');

    let twilioRes = null;
    try {
      const tr = await fetch(targetUrl, {
        method: 'GET',
        headers: { Authorization: basicAuth }
      });
      if (tr.ok) {
        twilioRes = tr;
      }
    } catch (err) {
      console.warn('[Recording Stream Fetch Error]:', err.message);
    }

    if (!twilioRes) {
      return res.status(404).send('Audio recording not found on Twilio or unreachable');
    }

    const contentType = twilioRes.headers.get('content-type') || 'audio/mpeg';

    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');

    const arrayBuffer = await twilioRes.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const totalSize = buffer.length;

    // Handle range request (crucial for iOS Safari & Android MediaPlayer)
    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : totalSize - 1;
      const chunkSize = (end - start) + 1;

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', chunkSize);

      if (req.method === 'HEAD') {
        return res.end();
      }
      return res.end(buffer.subarray(start, end + 1));
    }

    res.setHeader('Content-Length', totalSize);
    if (req.method === 'HEAD') {
      return res.status(200).end();
    }
    return res.end(buffer);
  } catch (err) {
    console.error('[Recording Stream Error]:', err.message);
    if (!res.headersSent) {
      res.status(500).send('Failed to stream recording: ' + err.message);
    }
  }
});

// 13. Fetch/Sync Recording on demand for a Call SID, Phone, or recent call
// Authenticated: callers may only fetch recordings for their own calls (or
// admins for any). The phone-lookup variant requires the number to be the
// requester's own assigned number (strict — no company-line fallback).
router.get('/fetch-recording', requireFirebaseAuth, async (req, res) => {
  const { callSid, callLogId, phone, duration } = req.query;
  const targetCallSid = callSid || callLogId;
  if (targetCallSid) {
    const access = await checkRecordingAccess(req, { callSid: targetCallSid });
    if (!access.allowed) {
      return res.status(access.status).json({ error: access.error });
    }
  } else if (phone) {
    if (!callerIsAdmin(req.uid, req.user?.email)) {
      const myNumber = await findAssignedNumberForUid(req.uid, req.user?.email);
      const digits = String(phone).replace(/[^\d]/g, '');
      const myDigits = String(myNumber || '').replace(/[^\d]/g, '');
      if (!digits || !myDigits || digits.slice(-8) !== myDigits.slice(-8)) {
        return res.status(403).json({ error: 'You can only fetch recordings for your own number' });
      }
    }
  } else {
    return res.status(400).json({ error: 'Provide callSid or phone' });
  }
  // Local shadow of the module-level lazy client so the lookups below use the
  // env-backed shared client.
  if (!twilioConfigured()) return twilio503(res);
  const twilioClient = getSharedTwilioClient();

  try {
    let recordings = [];

    // 1. If callSid provided and starts with CA
    if (callSid && typeof callSid === 'string' && callSid.startsWith('CA')) {
      try {
        recordings = await twilioClient.recordings.list({ callSid, limit: 5 });
      } catch (err) {
        console.warn(`[Fetch Recording] Error querying recordings for ${callSid}:`, err.message);
      }

      // If no recording on this call, check if it has a parentCallSid
      if (!recordings.length) {
        try {
          const callObj = await twilioClient.calls(callSid).fetch();
          if (callObj.parentCallSid) {
            const parentRecs = await twilioClient.recordings.list({ callSid: callObj.parentCallSid, limit: 5 });
            if (parentRecs.length) recordings = parentRecs;
          }
        } catch (e) {
          // ignore
        }
      }

      // If no recording on parent call, check child calls
      if (!recordings.length) {
        try {
          const childCalls = await twilioClient.calls.list({ parentCallSid: callSid, limit: 5 });
          for (const child of childCalls) {
            const childRecs = await twilioClient.recordings.list({ callSid: child.sid, limit: 5 });
            if (childRecs.length) {
              recordings = childRecs;
              break;
            }
          }
        } catch (e) {
          console.warn('[Fetch Recording] Child call query error:', e.message);
        }
      }
    }

    // 2. If phone number provided, search calls by phone number (both to and from)
    if (!recordings.length && phone) {
      const cleanPhone = String(phone).replace(/[^\d+]/g, '');
      const phoneVariations = [
        phone,
        cleanPhone,
        cleanPhone.startsWith('0') ? `+61${cleanPhone.slice(1)}` : null,
        cleanPhone.startsWith('+61') ? `0${cleanPhone.slice(3)}` : null,
        cleanPhone.startsWith('+6113') ? cleanPhone.slice(3) : null,
        cleanPhone.startsWith('6113') ? cleanPhone.slice(2) : null,
        cleanPhone.startsWith('+6118') ? cleanPhone.slice(3) : null,
        cleanPhone.startsWith('6118') ? cleanPhone.slice(2) : null,
        cleanPhone.startsWith('+61') ? cleanPhone.slice(3) : null
      ].filter(Boolean);

      for (const p of phoneVariations) {
        if (recordings.length) break;
        try {
          const matchedCallsTo = await twilioClient.calls.list({ to: p, limit: 5 });
          for (const c of matchedCallsTo) {
            const recs = await twilioClient.recordings.list({ callSid: c.sid, limit: 3 });
            if (recs.length) {
              recordings = recs;
              break;
            }
          }
          if (recordings.length) break;
          const matchedCallsFrom = await twilioClient.calls.list({ from: p, limit: 5 });
          for (const c of matchedCallsFrom) {
            const recs = await twilioClient.recordings.list({ callSid: c.sid, limit: 3 });
            if (recs.length) {
              recordings = recs;
              break;
            }
          }
        } catch (e) {
          // ignore phone format query errors
        }
      }
    }

    // 3. Fallback: Check recent recordings on the Twilio account with phone and duration verification
    if (!recordings.length && phone) {
      try {
        const recentRecs = await twilioClient.recordings.list({ limit: 50 });
        if (recentRecs && recentRecs.length > 0) {
          const targetDuration = parseInt(duration || '0', 10);
          const cleanPhone = String(phone).replace(/[^\d]/g, '').slice(-8);
          if (targetDuration > 0 && cleanPhone) {
            for (const r of recentRecs) {
              const rDur = parseInt(r.duration || '0', 10);
              if (Math.abs(rDur - targetDuration) <= 8) {
                try {
                  const c = await twilioClient.calls(r.callSid).fetch();
                  const cFrom = String(c.from || '').replace(/[^\d]/g, '');
                  const cTo = String(c.to || '').replace(/[^\d]/g, '');
                  if (cFrom.includes(cleanPhone) || cTo.includes(cleanPhone)) {
                    recordings = [r];
                    break;
                  }
                } catch {}
              }
            }
          }
        }
      } catch (e) {
        console.warn('[Fetch Recording] Recent recordings search error:', e.message);
      }
    }

    if (!recordings.length) {
      return res.json({ success: false, message: 'No recording available yet on Twilio for this call.' });
    }

    const rec = recordings[0];
    const directMp3 = `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_CONFIG.accountSid}/Recordings/${rec.sid}.mp3`;
    const recDuration = parseInt(rec.duration || '0', 10);

    // C1: merge recording metadata into ONE canonical parent doc — no second
    // doc. The recording may belong to a child leg; resolve the top-most
    // parent CallSid so parent+child data lands in a single call_logs doc.
    // The client only depends on the response payload, not on the write.
    const recordingFields = {
      recordingUrl: directMp3,
      audioUrl: directMp3,
      recordingSid: rec.sid,
      recordingDuration: recDuration
    };
    let canonicalDocId = callLogId || callSid || rec.callSid;
    for (const sid of [callLogId, callSid, rec.callSid]) {
      if (typeof sid !== 'string' || !sid.startsWith('CA')) continue;
      try {
        const fetchedCall = await twilioClient.calls(sid).fetch();
        if (fetchedCall) {
          canonicalDocId = fetchedCall.parentCallSid || sid;
          break;
        }
      } catch {}
    }
    if (canonicalDocId) {
      await persistTwilioRecord('call_logs', canonicalDocId, {
        id: canonicalDocId,
        callSid: canonicalDocId,
        ...recordingFields
      });
      console.log(`[Fetch Recording] Merged recording ${rec.sid} into canonical call doc ${canonicalDocId}`);
    }

    return res.json({
      success: true,
      recordingUrl: directMp3,
      recordingSid: rec.sid,
      duration: recDuration
    });
  } catch (err) {
    console.error('[Fetch Recording Error]:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── 24/7 TWILIO RECORDING SYNC ENGINE ─────────────────────────────────────
const syncedRecordingCache = new Set();
let isSyncingRecordings = false;

// ─── SYNC WATERMARK ─────────────────────────────────────────────────────
// Incremental sync state: the newest Twilio call/message time successfully
// synced. Stored in Firestore (`system/twilio_sync_state`, merge) with a
// local-disk fallback. The worker and /cron-sync only pull newer records.
const SYNC_STATE_DOC = 'twilio_sync_state';

async function readSyncWatermark() {
  if (hasFirestore) {
    try {
      const snap = await admin.firestore().collection('system').doc(SYNC_STATE_DOC).get();
      if (snap.exists) return snap.data() || {};
    } catch {}
  }
  try {
    const p = path.join(RECORDINGS_DATA_DIR, 'twilio_sync_state.json');
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {}
  return {};
}

async function writeSyncWatermark(state) {
  const merged = { ...(await readSyncWatermark()), ...state, updatedAt: new Date().toISOString() };
  if (hasFirestore) {
    try {
      await admin.firestore().collection('system').doc(SYNC_STATE_DOC).set(merged, { merge: true });
    } catch {}
  }
  try {
    const p = path.join(RECORDINGS_DATA_DIR, 'twilio_sync_state.json');
    fs.writeFileSync(p, JSON.stringify(merged, null, 2), 'utf8');
  } catch {}
  return merged;
}

// ─── CANONICAL CALL-LOG WRITER ──────────────────────────────────────────
// Single writer for call_logs/{callSid}. Guarantees:
//  - an existing doc's `timestamp` is never rewritten (webhook redeliveries
//    must not move the call's time); only a first write sets it.
//  - `duration` is always stored as a number.
//  - recordingOnly updates touch recording fields exclusively.
// Also mirrors to the local disk store (pass skipDiskMirror: true when the
// caller does its own consolidated disk merge, e.g. the 24/7 sync engine).
// Resolves true when the Firestore write path succeeded, false otherwise.
export async function persistCallLog(callSid, data, { recordingOnly = false, skipDiskMirror = false } = {}) {
  if (!callSid) return false;
  let update;
  if (recordingOnly) {
    const { audioUrl, recordingUrl, recordingSid, recordingDuration, directMp3Url } = data || {};
    update = { id: callSid, callSid, audioUrl, recordingUrl, recordingSid, recordingDuration, directMp3Url };
    Object.keys(update).forEach(k => update[k] === undefined && delete update[k]);
  } else {
    update = { ...data, id: callSid, callSid };
    // Attribution never downgrades: a re-sync that fails to resolve the rep
    // must not clobber a previously stored userId with 'unassigned' (the
    // merge-write would otherwise hide the call from the rep's view).
    // Omitting the fields leaves any existing attribution intact; a later
    // correct resolution can still fill them in.
    if (!update.userId || update.userId === 'unassigned') {
      delete update.userId;
      delete update.userName;
      delete update.userEmail;
    }
    const existing = await getCallLogDoc(callSid);
    if (existing && existing.timestamp) {
      delete update.timestamp; // never rewrite on redelivery
    } else if (!update.timestamp) {
      update.timestamp = new Date().toISOString();
    }
    if (update.duration !== undefined) {
      const n = parseInt(update.duration, 10);
      update.duration = isNaN(n) ? 0 : n;
    }
  }
  const ok = await persistTwilioRecord('call_logs', callSid, update);
  if (!skipDiskMirror) {
    try {
      const current = loadPersistedRecordings();
      const idx = current.findIndex(r => r.id === callSid || r.callSid === callSid);
      if (idx !== -1) {
        current[idx] = { ...current[idx], ...update };
      } else {
        current.unshift(update);
      }
      savePersistedRecordings(current);
    } catch {}
  }
  return ok;
}

// Hydrate runQueue with merged attribution from diskMap to ensure preserved rep attribution is written
// Rep attribution never downgrades:
// A stale 'unassigned' on disk or in the queue must never clobber a valid rep ID.
export function enrichBatchRunQueue(runQueue, diskMap) {
  if (!Array.isArray(runQueue)) return [];
  const map = diskMap instanceof Map ? diskMap : new Map();
  return runQueue.map(r => {
    const key = r.callSid || r.id || r.recordingSid;
    const diskRecord = key ? map.get(key) : null;
    const item = { ...r };

    const diskUid = diskRecord?.userId;
    const queueUid = r.userId;
    const diskHasRep = Boolean(diskUid && diskUid !== 'unassigned');
    const queueHasRep = Boolean(queueUid && queueUid !== 'unassigned');

    if (diskHasRep) {
      item.userId = diskRecord.userId;
      item.userName = diskRecord.userName || item.userName;
      item.userEmail = diskRecord.userEmail || item.userEmail;
      item.assignedNumber = diskRecord.assignedNumber || item.assignedNumber;
      item.contactName = diskRecord.contactName || item.contactName;
    } else if (queueHasRep) {
      // queue already has valid rep attribution; keep it intact
    } else {
      // Neither has a valid assigned rep — omit attribution fields so the
      // merge-write in persistTwilioRecords never downgrades/clobbers an
      // existing rep attribution in Firestore to 'unassigned' (enforcing
      // the persistCallLog never-downgrade guarantee on the batch write path).
      delete item.userId;
      delete item.userName;
      delete item.userEmail;
    }

    return item;
  });
}

export async function syncTwilioRecordings24x7(options = {}) {
  if (!twilioConfigured()) {
    return { success: false, error: 'Twilio not configured (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN)', recordings: loadPersistedRecordings() };
  }
  const client = getSharedTwilioClient();

  if (isSyncingRecordings) {
    const existing = loadPersistedRecordings();
    return { success: true, message: 'Sync already in progress', recordings: existing };
  }

  isSyncingRecordings = true;
  try {
    const forceAll = Boolean(options.forceAll);
    let recs = [];
    let calls = [];

    // Incremental sync: only pull calls newer than the stored watermark
    // (full scan when forceAll or no watermark yet). Recordings ride along
    // with their calls.
    const watermark = await readSyncWatermark();
    const existingDiskRecords = loadPersistedRecordings();
    let newestKnownCallMs = 0;
    let newestKnownRecMs = 0;
    if (existingDiskRecords.length > 0) {
      const topTs = existingDiskRecords[0]?.timestamp || existingDiskRecords[0]?.dateCreated;
      if (topTs) newestKnownCallMs = new Date(topTs).getTime();
      const recsWithAudio = existingDiskRecords.filter(r => r.recordingSid);
      if (recsWithAudio.length > 0) {
        const topRecTs = recsWithAudio[0]?.dateCreated || recsWithAudio[0]?.timestamp;
        if (topRecTs) newestKnownRecMs = new Date(topRecTs).getTime();
      }
    }

    const retentionCutoffMs = CALL_HISTORY_BASELINE_MS;
    const watermarkCallMs = watermark.lastCallStartTime ? new Date(watermark.lastCallStartTime).getTime() : 0;
    const effectiveCallSinceMs = Math.max(watermarkCallMs, newestKnownCallMs, retentionCutoffMs);

    const watermarkRecMs = watermark.lastRecordingDateCreated ? new Date(watermark.lastRecordingDateCreated).getTime() : 0;
    const effectiveRecSinceMs = Math.max(watermarkRecMs, newestKnownRecMs, retentionCutoffMs);

    const callListOpts = { limit: forceAll ? 2000 : 50 };
    if (!forceAll) {
      const sinceMs = (effectiveCallSinceMs && !isNaN(effectiveCallSinceMs) && effectiveCallSinceMs > 0) ? effectiveCallSinceMs : retentionCutoffMs;
      callListOpts.startTimeAfter = new Date(Math.max(retentionCutoffMs, sinceMs - 5 * 60 * 1000)); // 5 min overlap for in-flight calls, bounded by cutoff
    } else {
      callListOpts.startTimeAfter = new Date(retentionCutoffMs);
    }

    const recPageOpts = { pageSize: forceAll ? 1000 : 50 };
    if (!forceAll) {
      const sinceRecMs = (effectiveRecSinceMs && !isNaN(effectiveRecSinceMs) && effectiveRecSinceMs > 0) ? effectiveRecSinceMs : retentionCutoffMs;
      recPageOpts.dateCreatedAfter = new Date(Math.max(retentionCutoffMs, sinceRecMs - 5 * 60 * 1000));
    } else {
      recPageOpts.dateCreatedAfter = new Date(retentionCutoffMs);
    }
    const listAllRecordings = async () => {
      const out = [];
      let page = await client.recordings.page(recPageOpts);
      let pageCount = 0;
      const MAX_RECORDING_PAGES = 50; // 50k recordings safety cap
      while (page) {
        pageCount++;
        out.push(...page.instances);
        if (page.nextPageUrl && pageCount < MAX_RECORDING_PAGES) {
          page = await page.nextPage();
        } else {
          if (page.nextPageUrl) {
            console.warn(`[Twilio 24/7 Sync] Recording pagination stopped at the ${MAX_RECORDING_PAGES}-page cap (not silently truncating).`);
          }
          break;
        }
      }
      return out;
    };

    // 1. Retrieve recordings and calls in parallel
    try {
      [recs, calls] = await Promise.all([
        listAllRecordings(),
        client.calls.list(callListOpts)
      ]);
    } catch (initialErr) {
      const errMsg = String(initialErr?.message || '').toLowerCase();
      if (errMsg.includes('authenticate') || errMsg.includes('401') || errMsg.includes('permission') || errMsg.includes('credential')) {
        console.error('[Twilio 24/7 Sync] Twilio authentication failed — check TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN env vars.');
      }
      throw initialErr;
    }
    console.log(`[Twilio 24/7 Sync] Scanned ${recs.length} recordings & ${calls.length} calls`);

    const callMap = new Map();
    const childMap = new Map();
    for (const c of calls) {
      callMap.set(c.sid, c);
      if (c.parentCallSid) {
        childMap.set(c.parentCallSid, c);
      }
    }

    let newlySyncedCount = 0;
    const syncedItems = [];
    const recordsToPersist = [];

    for (const r of recs) {
      // Discard records older than 35 days (1 month retention policy)
      if (new Date(r.dateCreated || 0).getTime() < retentionCutoffMs) {
        syncedRecordingCache.add(r.sid);
        continue;
      }
      let call = callMap.get(r.callSid) || null;
      let childCall = childMap.get(r.callSid) || null;

      if (!call && r.callSid) {
        try {
          call = await client.calls(r.callSid).fetch();
          if (call) {
            callMap.set(r.callSid, call);
            if (call.parentCallSid) childMap.set(call.parentCallSid, call);
          }
        } catch {}
      }

      // If call has parentCallSid, link parent; if parent, link child
      if (call?.parentCallSid && !childCall) {
        childCall = call;
        call = callMap.get(call.parentCallSid) || null;
      }
      if (!childCall && call) {
        childCall = childMap.get(call.sid) || null;
      }

      const directMp3 = `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_CONFIG.accountSid}/Recordings/${r.sid}.mp3`;
      const streamUrl = `/api/twilio/recording-stream?sid=${r.sid}`;
      const durationSec = parseInt(r.duration || call?.duration || childCall?.duration || '0', 10);
      const durationFormatted = formatDuration(durationSec);

      // Resolve the user/agent accurately across all team members
      const resolvedUser = await resolveCallUser({
        from: call?.from,
        to: call?.to,
        call,
        childCall,
        customTeamMap: options.customTeamMap
      });

      let rawFrom = call?.from || childCall?.from || '';
      let rawTo = call?.to || childCall?.to || '';
      const rawDirection = String(call?.direction || childCall?.direction || '').toLowerCase();

      // Clean SIP prefixes and URIs
      let cleanFrom = rawFrom.includes('sip:') ? rawFrom.split('@')[0].replace('sip:', '') : rawFrom;
      let cleanTo = rawTo.includes('sip:') ? rawTo.split('@')[0].replace('sip:', '') : rawTo;

      // Accurate Direction Determination:
      // trunking-originating: Twilio originates into PBX -> INBOUND from customer to 3CX rep
      // trunking-terminating: PBX terminates to Twilio -> OUTBOUND from 3CX rep to customer
      const repDigits = cleanDigits(resolvedUser?.phone);
      const fromDigits = cleanDigits(cleanFrom);
      const toDigits = cleanDigits(cleanTo);

      let isOutbound = false;
      if (rawFrom.startsWith('client:') || (repDigits && fromDigits === repDigits)) {
        isOutbound = true;
        if (childCall?.to) {
          cleanTo = childCall.to.includes('sip:') ? childCall.to.split('@')[0].replace('sip:', '') : childCall.to;
          cleanFrom = childCall.from || resolvedUser.phone || '';
        }
      } else if (repDigits && toDigits === repDigits) {
        isOutbound = false;
      } else if (rawDirection.includes('terminating') || (rawDirection.includes('outbound') && !rawDirection.includes('inbound'))) {
        isOutbound = true;
      } else if (rawDirection.includes('originating') || rawDirection.includes('inbound')) {
        isOutbound = false;
      } else {
        isOutbound = false;
      }

      let externalNumber = isOutbound ? cleanTo : cleanFrom;
      let internalNumber = isOutbound ? cleanFrom : cleanTo;
      if (!internalNumber || internalNumber === externalNumber) {
        internalNumber = resolvedUser.phone || '';
      }

      // Safeguard: Never let external contact number be the sales rep's own number
      if (repDigits && cleanDigits(externalNumber) === repDigits) {
        externalNumber = cleanDigits(cleanFrom) !== repDigits ? cleanFrom : cleanTo;
      }

      const { name: resContact, company: resComp } = await resolveContactByPhone(externalNumber);

      const recordObj = {
        id: r.callSid || r.sid,
        callSid: r.callSid || r.sid,
        parentCallSid: call?.parentCallSid || null,
        childCallSid: childCall?.sid || null,
        phoneNumber: externalNumber || 'Unknown',
        contactName: resContact || 'Twilio Contact',
        company: resComp || '',
        type: isOutbound ? 'outbound' : 'inbound',
        direction: isOutbound ? 'outbound' : 'inbound',
        from: isOutbound ? internalNumber : externalNumber,
        to: isOutbound ? externalNumber : internalNumber,
        assignedNumber: internalNumber || resolvedUser.phone || '',
        timestamp: new Date(call?.startTime || call?.dateCreated || r.dateCreated).toISOString(),
        dateCreated: r.dateCreated,
        duration: durationSec,
        durationFormatted,
        status: call?.status || childCall?.status || r.status || 'completed',
        audioUrl: streamUrl,
        recordingUrl: streamUrl,
        directMp3Url: directMp3,
        recordingSid: r.sid,
        recordingDuration: durationSec,
        userId: resolvedUser.uid || 'unassigned',
        userName: resolvedUser.name || 'Unassigned',
        userEmail: resolvedUser.email || '',
        notes: `Call Status: ${call?.status || childCall?.status || r.status || 'completed'}`,
        source: 'Twilio 24/7 Sync'
      };

      if (forceAll || !syncedRecordingCache.has(r.sid)) {
        recordsToPersist.push(recordObj);
        syncedRecordingCache.add(r.sid);
        newlySyncedCount++;
      }

      syncedItems.push(recordObj);
    }

    // 1b. Also process all calls from Twilio to ensure 100% call history is captured,
    // even for calls without recordings or where recording is still compiling.
    const coveredCallSids = new Set();
    for (const item of syncedItems) {
      if (item.callSid) coveredCallSids.add(item.callSid);
      if (item.parentCallSid) coveredCallSids.add(item.parentCallSid);
      if (item.childCallSid) coveredCallSids.add(item.childCallSid);
    }

    for (const c of calls) {
      if (coveredCallSids.has(c.sid) || (c.parentCallSid && coveredCallSids.has(c.parentCallSid))) {
        continue;
      }
      if (!c.from && !c.to) continue;
      // Discard records older than 35 days (1 month retention policy)
      if (new Date(c.startTime || c.dateCreated || 0).getTime() < retentionCutoffMs) {
        syncedRecordingCache.add(c.sid);
        continue;
      }

      const childCall = childMap.get(c.sid) || null;
      const durationSec = parseInt(c.duration || childCall?.duration || '0', 10);
      const durationFormatted = formatDuration(durationSec);

      const resolvedUser = await resolveCallUser({
        from: c.from,
        to: c.to,
        call: c,
        childCall
      });

      let rawFrom = c.from || childCall?.from || '';
      let rawTo = c.to || childCall?.to || '';
      const rawDirection = String(c.direction || childCall?.direction || '').toLowerCase();

      let cleanFrom = rawFrom.includes('sip:') ? rawFrom.split('@')[0].replace('sip:', '') : rawFrom;
      let cleanTo = rawTo.includes('sip:') ? rawTo.split('@')[0].replace('sip:', '') : rawTo;

      const repDigits = cleanDigits(resolvedUser?.phone);
      const fromDigits = cleanDigits(cleanFrom);
      const toDigits = cleanDigits(cleanTo);

      let isOutbound = false;
      if (rawFrom.startsWith('client:') || (repDigits && fromDigits === repDigits)) {
        isOutbound = true;
        if (childCall?.to) {
          cleanTo = childCall.to.includes('sip:') ? childCall.to.split('@')[0].replace('sip:', '') : childCall.to;
          cleanFrom = childCall.from || resolvedUser.phone || '';
        }
      } else if (repDigits && toDigits === repDigits) {
        isOutbound = false;
      } else if (rawDirection.includes('terminating') || (rawDirection.includes('outbound') && !rawDirection.includes('inbound'))) {
        isOutbound = true;
      } else if (rawDirection.includes('originating') || rawDirection.includes('inbound')) {
        isOutbound = false;
      } else {
        isOutbound = false;
      }

      let externalNumber = isOutbound ? cleanTo : cleanFrom;
      let internalNumber = isOutbound ? cleanFrom : cleanTo;
      if (!internalNumber || internalNumber === externalNumber) {
        internalNumber = resolvedUser.phone || '';
      }

      // Safeguard: Never let external contact number be the sales rep's own number
      if (repDigits && cleanDigits(externalNumber) === repDigits) {
        externalNumber = cleanDigits(cleanFrom) !== repDigits ? cleanFrom : cleanTo;
      }

      let resContact = null;
      let resComp = null;
      try {
        const cInfo = await resolveContactByPhone(externalNumber);
        resContact = cInfo.name;
        resComp = cInfo.company;
      } catch {}

      const callRecordObj = {
        id: c.sid,
        callSid: c.sid,
        parentCallSid: c.parentCallSid || null,
        childCallSid: childCall?.sid || null,
        phoneNumber: externalNumber || 'Unknown',
        contactName: resContact || 'Twilio Contact',
        company: resComp || '',
        type: isOutbound ? 'outbound' : 'inbound',
        direction: isOutbound ? 'outbound' : 'inbound',
        from: isOutbound ? internalNumber : externalNumber,
        to: isOutbound ? externalNumber : internalNumber,
        assignedNumber: internalNumber || resolvedUser.phone || '',
        timestamp: new Date(c.startTime || c.dateCreated).toISOString(),
        dateCreated: c.dateCreated,
        duration: durationSec,
        durationFormatted,
        status: c.status || 'completed',
        audioUrl: null,
        recordingUrl: null,
        directMp3Url: null,
        recordingSid: null,
        recordingDuration: 0,
        userId: resolvedUser.uid || 'unassigned',
        userName: resolvedUser.name || 'Unassigned',
        userEmail: resolvedUser.email || '',
        notes: `Call Status: ${c.status || 'completed'}`,
        source: 'Twilio 24/7 Call History Sync'
      };

      if (forceAll || !syncedRecordingCache.has(c.sid)) {
        recordsToPersist.push(callRecordObj);
        syncedRecordingCache.add(c.sid);
        newlySyncedCount++;
      }
      syncedItems.push(callRecordObj);
      coveredCallSids.add(c.sid);
    }

    // 2. Persist to 24/7 resilient local disk store
    const existingRecords = loadPersistedRecordings();
    const diskMap = new Map();
    for (const item of existingRecords) {
      const key = item.callSid || item.id || item.recordingSid;
      if (key) diskMap.set(key, item);
    }
    for (const item of syncedItems) {
      const key = item.callSid || item.id || item.recordingSid;
      if (key) {
        const existing = diskMap.get(key);
        // If existing had recording and new item does not yet, preserve the recording
        if (existing) {
          const itemHasAttribution = item.userId && item.userId !== 'unassigned';
          const existingHasAttribution = existing.userId && existing.userId !== 'unassigned';
          const merged = { ...item };
          if (!itemHasAttribution && existingHasAttribution) {
            merged.userId = existing.userId;
            merged.userName = existing.userName;
            merged.userEmail = existing.userEmail;
          }
          if ((existing.recordingUrl || existing.audioUrl) && !item.recordingUrl) {
            merged.recordingUrl = existing.recordingUrl;
            merged.audioUrl = existing.audioUrl;
            merged.directMp3Url = existing.directMp3Url;
            merged.recordingSid = existing.recordingSid;
            merged.recordingDuration = existing.recordingDuration;
            merged.duration = existing.duration || item.duration;
            merged.durationFormatted = existing.durationFormatted || item.durationFormatted;
          }
          diskMap.set(key, merged);
        } else {
          diskMap.set(key, item);
        }
      }
    }

    const mergedDiskRecords = Array.from(diskMap.values());
    mergedDiskRecords.sort((a, b) => {
      const getMs = (item) => new Date(item.timestamp || item.dateCreated || 0).getTime();
      return getMs(b) - getMs(a);
    });
    const consolidatedMerged = consolidateDualLegs(mergedDiskRecords);
    savePersistedRecordings(consolidatedMerged);

    // 3. Persist each new record via the canonical writer so first-write
    // timestamp freeze semantics are preserved; track per-document success.
    //
    // QUOTA-SAFE DRAIN: at most MAX_WRITES_PER_RUN records per 10s cycle,
    // oldest-first, so the watermark climbs monotonically and a stuck backlog
    // can never re-create a write storm. Records beyond the cap — or deferred
    // by the quota circuit breaker — are evicted from the dedupe cache so the
    // next cycle re-queues them; the local disk mirror already holds them.
    const MAX_WRITES_PER_RUN = forceAll ? 2000 : 50;
    const evictFromDedupeCache = (rec) => {
      if (rec.recordingSid) syncedRecordingCache.delete(rec.recordingSid);
      syncedRecordingCache.delete(rec.callSid || rec.id);
    };
    let runQueue = recordsToPersist;
    if (recordsToPersist.length > MAX_WRITES_PER_RUN) {
      const ordered = [...recordsToPersist].sort(
        (a, b) => new Date(a.timestamp || a.dateCreated || 0).getTime() - new Date(b.timestamp || b.dateCreated || 0).getTime()
      );
      runQueue = ordered.slice(0, MAX_WRITES_PER_RUN);
      const deferred = ordered.slice(MAX_WRITES_PER_RUN);
      deferred.forEach(evictFromDedupeCache);
      console.log(`[Twilio 24/7 Sync] Backlog of ${recordsToPersist.length} — writing oldest ${runQueue.length} this run, ${deferred.length} deferred to the next cycle(s).`);
    }

    // Hydrate runQueue with merged attribution from diskMap to ensure preserved rep attribution is written
    // Rep attribution never downgrades:
    // A stale 'unassigned' on disk or in the queue must never clobber a valid rep ID.
    const enrichedRunQueue = enrichBatchRunQueue(runQueue, diskMap);

    let writtenRecords = [];
    let failedRecords = [];

    if (enrichedRunQueue.length > 0) {
      if (isFirestoreWriteCooldown()) {
        enrichedRunQueue.forEach(evictFromDedupeCache);
        console.warn(`[Twilio 24/7 Sync] Firestore quota cooldown active — deferring ${enrichedRunQueue.length} record(s) to the next cycle.`);
      } else {
        try {
          const { written, failed } = await persistTwilioRecords('call_logs', enrichedRunQueue);
          writtenRecords = written;
          failedRecords = failed;
        } catch (bErr) {
          console.error(`[Twilio 24/7 Sync] Batch write failed:`, bErr.message);
          failedRecords = enrichedRunQueue;
        }
      }
    }

    // Evict failed SIDs from the dedupe cache so a later run can retry them.
    for (const rec of failedRecords) {
      if (rec.recordingSid) syncedRecordingCache.delete(rec.recordingSid);
      syncedRecordingCache.delete(rec.callSid || rec.id);
    }
    if (failedRecords.length > 0 && !isFirestoreWriteCooldown()) {
      console.error(`[Twilio 24/7 Sync] ${failedRecords.length}/${recordsToPersist.length} call_logs records failed to persist; watermark will not advance past them.`);
    }

    // 4. Advance the incremental watermark to the newest persisted record
    // so subsequent runs only fetch the fresh delta.
    let newestStartMs = 0;
    let newestRecMs = 0;
    const recordsToWatermark = writtenRecords.length > 0 ? writtenRecords : syncedItems;
    for (const rec of recordsToWatermark) {
      const t = new Date(rec.timestamp || rec.dateCreated || 0).getTime();
      if (t > newestStartMs) newestStartMs = t;
      if (rec.recordingSid) {
        const rt = new Date(rec.dateCreated || rec.timestamp || 0).getTime();
        if (rt > newestRecMs) newestRecMs = rt;
      }
    }
    const watermarkAdvance = {};
    if (newestStartMs > 0) watermarkAdvance.lastCallStartTime = new Date(newestStartMs).toISOString();
    if (newestRecMs > 0) watermarkAdvance.lastRecordingDateCreated = new Date(newestRecMs).toISOString();
    if (Object.keys(watermarkAdvance).length > 0) {
      await writeSyncWatermark(watermarkAdvance);
    }

    console.log(`[Twilio 24/7 Sync] Completed run. Scanned: ${recs.length} recs & ${calls.length} calls. Newly Synced: ${newlySyncedCount}, Total Persisted: ${consolidatedMerged.length}`);
    return {
      success: true,
      scanned: recs.length,
      scannedCalls: calls.length,
      newlySynced: newlySyncedCount,
      totalPersisted: consolidatedMerged.length,
      recordings: consolidatedMerged
    };
  } catch (err) {
    console.error('[Twilio 24/7 Sync Engine Error]:', err);
    const fallbackList = loadPersistedRecordings();
    return { success: false, error: err.message, recordings: fallbackList };
  } finally {
    isSyncingRecordings = false;
  }
}

let isSyncingMessages = false;
export async function syncTwilioMessages24x7(options = {}) {
  const { forceAll = false } = options;
  if (!twilioConfigured()) {
    return { success: false, error: 'Twilio not configured (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN)', messages: loadPersistedMessages() };
  }
  const client = getSharedTwilioClient();
  if (isSyncingMessages) return { success: false, reason: 'Busy' };

  isSyncingMessages = true;
  try {
    // Incremental: only pull messages newer than the stored watermark
    // (7-day lookback when forceAll or no watermark yet).
    const watermark = await readSyncWatermark();
    const listParams = { limit: 1000 };
    if (!forceAll) {
      const sinceSms = watermark.lastSmsDateSent ? new Date(watermark.lastSmsDateSent) : null;
      const fallback = new Date(Math.max(CALL_HISTORY_BASELINE_MS, Date.now() - 7 * 86400 * 1000));
      // C2: 5-minute overlap so late-arriving/backdated messages are not
      // skipped, bounded by CALL_HISTORY_BASELINE_MS; doc-id merge makes the re-writes idempotent.
      listParams.dateSentAfter = (sinceSms && !isNaN(sinceSms.getTime()))
        ? new Date(Math.max(CALL_HISTORY_BASELINE_MS, sinceSms.getTime() - 5 * 60 * 1000))
        : fallback;
    } else {
      listParams.dateSentAfter = new Date(CALL_HISTORY_BASELINE_MS);
    }

    const twilioMessages = await client.messages.list(listParams);

    const batch = [];
    for (const msg of twilioMessages) {
      const msgDateMs = new Date(msg.dateSent || msg.dateCreated || 0).getTime();
      if (msgDateMs < CALL_HISTORY_BASELINE_MS) continue;

      const isOutbound = msg.direction.includes('outbound');
      const externalNumber = isOutbound ? msg.to : msg.from;
      const internalNumber = isOutbound ? msg.from : msg.to;

      const ownerUid = (await findOwner(internalNumber)) || 'unassigned';
      let resolvedContact = { name: null, company: null };
      try {
        resolvedContact = await resolveContactByPhone(externalNumber);
      } catch (e) {}

      // Attribution never downgrades (same guard as call_logs): an unresolved
      // owner must not clobber a previously stored userId on re-sync. Omit
      // userId when unassigned so the merge-write leaves existing attribution
      // intact; a later correct resolution can still fill it in.
      const msgRecord = {
        id: msg.sid,
        phoneNumber: externalNumber || 'Unknown',
        assignedNumber: internalNumber || '',
        contactName: resolvedContact.name || 'Twilio Contact',
        companyName: resolvedContact.company || '',
        direction: isOutbound ? 'outbound' : 'inbound',
        timestamp: new Date(msg.dateSent || msg.dateCreated).toISOString(),
        text: msg.body || '',
        status: msg.status || (isOutbound ? 'sent' : 'received'),
        source: 'Twilio 24/7 SMS Sync'
      };
      if (ownerUid && ownerUid !== 'unassigned') msgRecord.userId = ownerUid;
      batch.push(msgRecord);
    }

    // Quota-safe drain: cap per-cycle SMS writes, oldest-first, so the
    // watermark climbs monotonically (same reasoning as the calls path).
    const MAX_SMS_PER_RUN = 300;
    let smsQueue = batch;
    let deferredSms = [];
    if (batch.length > MAX_SMS_PER_RUN) {
      const ordered = [...batch].sort((a, b) => new Date(a.timestamp || 0).getTime() - new Date(b.timestamp || 0).getTime());
      smsQueue = ordered.slice(0, MAX_SMS_PER_RUN);
      deferredSms = ordered.slice(MAX_SMS_PER_RUN);
      console.log(`[Twilio 24/7 SMS Sync] Backlog of ${batch.length} — writing oldest ${smsQueue.length} this run, ${deferredSms.length} deferred to the next cycle(s).`);
    }

    if (smsQueue.length > 0) {
      // 1. Mirror into disk store so messages are safe and instantly queryable
      const existing = loadPersistedMessages();
      const msgMap = new Map();
      for (const m of existing) if (m && m.id) msgMap.set(m.id, m);
      for (const m of batch) if (m && m.id) msgMap.set(m.id, m);
      const mergedMsgs = Array.from(msgMap.values()).sort(
        (a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()
      );
      savePersistedMessages(mergedMsgs);
      memoryCachedMessages = mergedMsgs;

      let writtenSms = [];
      let failedSms = [];
      // 2. Persist to Firestore if not cooling down
      if (!isFirestoreWriteCooldown()) {
        try {
          const { written, failed } = await persistTwilioRecords('messages', smsQueue);
          writtenSms = written || [];
          failedSms = failed || [];
          if (failedSms.length > 0 && !isFirestoreWriteCooldown()) {
            console.error(`[Twilio 24/7 SMS Sync] ${failedSms.length}/${smsQueue.length} message docs failed to persist.`);
          }
        } catch (smsErr) {
          console.error(`[Twilio 24/7 SMS Sync] Persist error:`, smsErr.message);
          failedSms = smsQueue;
        }
      }

      // 3. Advance watermark to the newest message successfully processed in this run.
      // If messages were deferred or failed, the watermark MUST NOT advance past them.
      let newestSmsMs = 0;
      if (writtenSms.length > 0) {
        let ceilingMs = Infinity;
        if (deferredSms.length > 0) {
          const deferredTimes = deferredSms.map(m => new Date(m.timestamp || 0).getTime()).filter(t => t > 0);
          if (deferredTimes.length > 0) ceilingMs = Math.min(ceilingMs, Math.min(...deferredTimes));
        }
        if (failedSms.length > 0) {
          const failedTimes = failedSms.map(m => new Date(m.timestamp || 0).getTime()).filter(t => t > 0);
          if (failedTimes.length > 0) ceilingMs = Math.min(ceilingMs, Math.min(...failedTimes));
        }

        for (const m of writtenSms) {
          const t = new Date(m.timestamp || 0).getTime();
          if (t > newestSmsMs && t < ceilingMs) {
            newestSmsMs = t;
          }
        }
      }

      if (newestSmsMs > 0) {
        await writeSyncWatermark({ lastSmsDateSent: new Date(newestSmsMs).toISOString() });
      }
    }

    console.log(`[Twilio 24/7 SMS Sync] Scanned & synced ${batch.length} messages across all numbers.`);
    return { success: true, count: batch.length, messages: batch };
  } catch (err) {
    console.error('[Twilio 24/7 SMS Sync Error]:', err.message);
    const fallbackList = loadPersistedMessages();
    return { success: false, error: err.message, messages: fallbackList };
  } finally {
    isSyncingMessages = false;
  }
}

// 24/7 Background Sync Worker for the Node server process
let lastHeartbeatPing = 0;
const HEARTBEAT_THROTTLE_MS = 60 * 1000;

export async function pingHeartbeat(status = 'ok', msg = '') {
  const hbUrl = cleanTwilioEnv(process.env.SYNC_HEARTBEAT_URL);
  if (!hbUrl) return;
  const now = Date.now();
  if (status === 'ok' && now - lastHeartbeatPing < HEARTBEAT_THROTTLE_MS) return;
  try {
    const target = status === 'fail' ? `${hbUrl}/fail` : hbUrl;
    await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: msg || `Status: ${status}, time: ${new Date().toISOString()}`,
      signal: AbortSignal.timeout(5000)
    });
    if (status === 'ok') lastHeartbeatPing = now;
  } catch (err) {
    console.warn('[Sync Heartbeat] Ping warning:', err.message);
  }
}

export function startTwilioRecordingSyncWorker() {
  if (!twilioConfigured()) {
    console.log('[Twilio 24/7 Worker] Twilio credentials not configured, worker inactive.');
    return;
  }

  console.log('[Twilio 24/7 Worker] 🚀 Starting 24/7 Twilio Sync Worker for Recordings & Calls & SMS (every 10s)');
  resetFirestoreCircuitBreaker();
  // Initial run 5s after startup (self-heal backfill bounded by SYNC_CUTOFF)
  setTimeout(() => {
    syncTwilioRecordings24x7({ forceAll: true }).catch(err => {
      console.error('[Twilio 24/7 Worker Initial Sync Error]:', err.message);
    });
    syncTwilioMessages24x7({ forceAll: true }).catch(err => {
      console.error('[Twilio 24/7 Worker Initial SMS Sync Error]:', err.message);
    });
  }, 5000);

  // Periodic run every 10 seconds for real-time live sync of all calls and recordings
  setInterval(async () => {
    try {
      await Promise.all([
        syncTwilioRecordings24x7({ forceAll: false }),
        syncTwilioMessages24x7({ forceAll: false })
      ]);
      pingHeartbeat('ok').catch(() => {});
    } catch (err) {
      console.error('[Twilio 24/7 Worker Periodic Sync Error]:', err.message);
      pingHeartbeat('fail', err.message).catch(() => {});
    }
  }, 10000);
}

function isCallerAdmin(req, rosterEntry) {
  return checkUserAdmin(req, rosterEntry);
}

// 14. Bulk Sync All Recent Twilio Recordings to CRM.
// Authenticated: team attribution is resolved server-side only — client-supplied
// teamMap/teamMembers are ignored. Admins sync the full account; everyone else
// only gets recordings for their own calls.
router.all('/sync-all-recordings', requireFirebaseAuth, async (req, res) => {
  try {
    // Default = watermark-based incremental sync (drives 10s polling). A full
    // rescan happens only when explicitly requested (?forceAll=1 or
    // body.forceAll === true), e.g. the manual "Sync Recordings" button.
    const wantForceAll =
      req.query?.forceAll === '1' ||
      req.query?.forceAll === 'true' ||
      req.body?.forceAll === true ||
      req.body?.forceAll === '1' ||
      req.body?.forceAll === 'true';
    const result = await syncTwilioRecordings24x7({ forceAll: wantForceAll });

    const callerEmail = (req.user?.email || '').toLowerCase().trim();
    const callerUid = req.uid;
    let rosterEntry = KNOWN_TEAM_ROSTER.find(
      m => (callerUid && m.uid === callerUid) || (callerEmail && m.email.toLowerCase() === callerEmail)
    );
    if (!rosterEntry && callerUid) rosterEntry = inMemoryTeamRegistry.get(callerUid);
    if (!rosterEntry && callerEmail) rosterEntry = inMemoryTeamRegistry.get(callerEmail);

    const isAdmin = isCallerAdmin(req, rosterEntry);
    const returnAll = isAdmin && (req.body?.all === true || req.body?.scope === 'all' || req.query?.all === 'true' || req.query?.scope === 'all' || req.query?.scope !== 'me');

    let returnedRecordings = [];
    if (returnAll) {
      returnedRecordings = result.recordings || [];
    } else if (rosterEntry) {
      const assignedPhone = rosterEntry?.phone || '';
      const cleanAssignedPhone = cleanDigits(assignedPhone);
      const rosterName = (rosterEntry?.name || '').toLowerCase();
      returnedRecordings = (result.recordings || []).filter(r => {
        if (r.userId && (r.userId === callerUid || r.userId === rosterEntry.uid)) return true;
        if (r.userEmail && callerEmail && r.userEmail.toLowerCase() === callerEmail) return true;
        if (rosterName && r.userName && r.userName.toLowerCase() === rosterName) return true;
        if (cleanAssignedPhone) {
          const cleanAssigned = cleanDigits(r.assignedNumber);
          const cleanFrom = cleanDigits(r.from);
          const cleanTo = cleanDigits(r.to);
          const cleanPhone = cleanDigits(r.phoneNumber);
          if (cleanAssigned === cleanAssignedPhone || cleanFrom === cleanAssignedPhone || cleanTo === cleanAssignedPhone || cleanPhone === cleanAssignedPhone) {
            return true;
          }
        }
        return false;
      });
    } else {
      returnedRecordings = [];
    }

    return res.json({
      ...result,
      count: returnedRecordings.length,
      recordings: returnedRecordings
    });
  } catch (err) {
    console.error('[Sync All Recordings Error]:', err);
    return res.status(500).json({ error: err.message, recordings: loadPersistedRecordings() });
  }
});

// 15. Instant fetch of 24/7 persisted recordings (Strict role & user scoping)
router.get('/recordings', requireFirebaseAuth, async (req, res) => {
  let allRecords = loadPersistedRecordings();
  const shouldSync = req.query.sync === 'true' || !allRecords || allRecords.length === 0;
  if (shouldSync) {
    try {
      const syncResult = await syncTwilioRecordings24x7({ forceAll: true });
      if (syncResult && Array.isArray(syncResult.recordings) && syncResult.recordings.length > 0) {
        allRecords = syncResult.recordings;
      } else {
        allRecords = loadPersistedRecordings();
      }
    } catch (e) {
      console.warn('[Recordings Fetch] On-demand auto sync note:', e.message);
    }
  }

  const callerUid = req.uid;
  const callerEmail = (req.user?.email || '').toLowerCase().trim();

  let rosterEntry = KNOWN_TEAM_ROSTER.find(
    m => (callerUid && m.uid === callerUid) || (callerEmail && m.email.toLowerCase() === callerEmail)
  );
  if (!rosterEntry && callerUid) rosterEntry = inMemoryTeamRegistry.get(callerUid);
  if (!rosterEntry && callerEmail) rosterEntry = inMemoryTeamRegistry.get(callerEmail);

  const isAdmin = isCallerAdmin(req, rosterEntry);
  const showAll = isAdmin && req.query.scope !== 'me';

  if (showAll) {
    return res.json({ success: true, count: allRecords.length, recordings: allRecords });
  }

  // Non-admin sales reps only see recordings for their own assigned line, UID, email, or name
  const assignedPhone = rosterEntry?.phone || '';
  const cleanAssignedPhone = cleanDigits(assignedPhone);
  const rosterName = (rosterEntry?.name || '').toLowerCase();

  const scoped = allRecords.filter(r => {
    if (r.userId && (r.userId === callerUid || (rosterEntry && r.userId === rosterEntry.uid))) return true;
    if (r.userEmail && callerEmail && r.userEmail.toLowerCase() === callerEmail) return true;
    if (rosterName && r.userName && r.userName.toLowerCase() === rosterName) return true;
    if (cleanAssignedPhone) {
      const cleanAssigned = cleanDigits(r.assignedNumber);
      const cleanFrom = cleanDigits(r.from);
      const cleanTo = cleanDigits(r.to);
      const cleanPhone = cleanDigits(r.phoneNumber);
      if (cleanAssigned === cleanAssignedPhone || cleanFrom === cleanAssignedPhone || cleanTo === cleanAssignedPhone || cleanPhone === cleanAssignedPhone) {
        return true;
      }
    }
    return false;
  });

  return res.json({ success: true, count: scoped.length, recordings: scoped });
});

// Short-lived in-memory cache to make rapid clicks sub-5ms while still 24/7 fresh
const userCallLogsCache = new Map();

// 15c. Instant fetch of 24/7 live call history & recordings directly from Twilio API (Strict role & user scoping)
router.get(['/call-logs', '/calls'], requireFirebaseAuth, async (req, res) => {
  const callerUid = req.uid;
  const callerEmail = (req.user?.email || '').toLowerCase().trim();

  let rosterEntry = KNOWN_TEAM_ROSTER.find(
    m => (callerUid && m.uid === callerUid) || (callerEmail && m.email.toLowerCase() === callerEmail)
  );
  if (!rosterEntry && callerUid) rosterEntry = inMemoryTeamRegistry.get(callerUid);
  if (!rosterEntry && callerEmail) rosterEntry = inMemoryTeamRegistry.get(callerEmail);

  const isAdmin = isCallerAdmin(req, rosterEntry);
  const showAll = isAdmin && req.query.scope !== 'me';
  const cacheKey = `${callerUid || callerEmail}_${showAll ? 'all' : 'my'}`;

  // Check 5-second TTL cache for instant sub-5ms response on re-renders
  const cached = userCallLogsCache.get(cacheKey);
  const now = Date.now();
  if (cached && (now - cached.timestamp < 5000) && req.query.fresh !== 'true') {
    return res.json(cached.data);
  }

  let allRecords = loadPersistedRecordings();
  let client = twilioClient || getTwilioClient(true);
  const assignedPhone = rosterEntry?.phone || '';
  const cleanAssignedPhone = cleanDigits(assignedPhone);
  const rosterName = (rosterEntry?.name || '').toLowerCase();

  // 1. Direct Live Fetch from Twilio
  const liveCalls = [];
  if (client) {
    try {
      if (!showAll && assignedPhone) {
        // Sales Rep: fetch live incoming + outgoing calls for their assigned phone + 3CX SIP + recent recordings
        const sipDest = `sip:${assignedPhone}@1714.3cx.cloud`;
        const [fromList, toList1, toList2, recList] = await Promise.all([
          client.calls.list({ from: assignedPhone, limit: 50 }).catch(() => []),
          client.calls.list({ to: assignedPhone, limit: 50 }).catch(() => []),
          client.calls.list({ to: sipDest, limit: 50 }).catch(() => []),
          client.recordings.list({ limit: 60 }).catch(() => [])
        ]);
        const toList = [...toList1, ...toList2];

        const recMap = new Map();
        for (const r of recList) {
          if (r.callSid) recMap.set(r.callSid, r);
        }

        for (const c of [...fromList, ...toList]) {
          const rec = recMap.get(c.sid);
          let cleanFrom = c.from?.includes('sip:') ? c.from.split('@')[0].replace('sip:', '') : (c.from || '');
          let cleanTo = c.to?.includes('sip:') ? c.to.split('@')[0].replace('sip:', '') : (c.to || '');
          const fromDigits = cleanDigits(cleanFrom);
          const toDigits = cleanDigits(cleanTo);
          const isOutbound = (c.from?.startsWith('client:') || (cleanAssignedPhone && fromDigits === cleanAssignedPhone));
          let externalNumber = isOutbound ? cleanTo : cleanFrom;
          let internalNumber = isOutbound ? cleanFrom : cleanTo;
          if (!internalNumber || internalNumber === externalNumber) internalNumber = assignedPhone;
          if (cleanAssignedPhone && cleanDigits(externalNumber) === cleanAssignedPhone) {
            externalNumber = cleanDigits(cleanFrom) !== cleanAssignedPhone ? cleanFrom : cleanTo;
          }
          if (externalNumber && externalNumber.includes('@')) externalNumber = externalNumber.split('@')[0];
          externalNumber = (externalNumber || '').replace('sip:', '').replace('client:', '');

          const durSec = parseInt(c.duration || rec?.duration || '0', 10);
          const durationFormatted = formatDuration(durSec);

          const existing = allRecords.find(r => r.callSid === c.sid || r.id === c.sid);
          const recSid = rec?.sid || existing?.recordingSid || null;
          const recUrl = rec ? `/api/twilio/recording-stream?sid=${rec.sid}` : (existing?.recordingUrl || existing?.audioUrl || (recSid ? `/api/twilio/recording-stream?sid=${recSid}` : null));

          liveCalls.push({
            id: c.sid,
            callSid: c.sid,
            parentCallSid: c.parentCallSid || null,
            phoneNumber: externalNumber || 'Unknown',
            contactName: 'Twilio Contact',
            company: '',
            type: isOutbound ? 'outbound' : 'inbound',
            direction: isOutbound ? 'outbound' : 'inbound',
            from: isOutbound ? internalNumber : externalNumber,
            to: isOutbound ? externalNumber : internalNumber,
            assignedNumber: assignedPhone,
            timestamp: new Date(c.startTime || c.dateCreated).toISOString(),
            dateCreated: c.dateCreated,
            duration: durSec,
            durationFormatted,
            status: c.status || 'completed',
            audioUrl: recUrl,
            recordingUrl: recUrl,
            recordingSid: recSid,
            recordingDuration: durSec || existing?.recordingDuration || 0,
            userId: rosterEntry?.uid || callerUid || 'unassigned',
            userName: rosterEntry?.name || 'Sales Rep',
            userEmail: rosterEntry?.email || callerEmail || '',
            notes: `Call Status: ${c.status || 'completed'}`,
            source: 'Twilio Live Direct'
          });
        }
      } else if (showAll) {
        // Admin: fetch live recent calls across company + recordings
        const limitParam = Math.min(Math.max(parseInt(req.query.limit || '100', 10), 50), 250);
        const [callsList, recList] = await Promise.all([
          client.calls.list({ limit: limitParam }).catch(() => []),
          client.recordings.list({ limit: 100 }).catch(() => [])
        ]);

        const recMap = new Map();
        for (const r of recList) {
          if (r.callSid) recMap.set(r.callSid, r);
        }

        for (const c of callsList) {
          const rec = recMap.get(c.sid);
          const durSec = parseInt(c.duration || rec?.duration || '0', 10);
          const durationFormatted = formatDuration(durSec);
          const resolved = await resolveCallUser({ from: c.from, to: c.to, call: c });
          const rawDir = String(c.direction || '').toLowerCase();
          let cleanFrom = c.from?.includes('sip:') ? c.from.split('@')[0].replace('sip:', '') : (c.from || '');
          let cleanTo = c.to?.includes('sip:') ? c.to.split('@')[0].replace('sip:', '') : (c.to || '');
          const repDigits = cleanDigits(resolved?.phone);
          const fromDigits = cleanDigits(cleanFrom);
          const toDigits = cleanDigits(cleanTo);
          let isOutbound = false;
          if (c.from?.startsWith('client:') || (repDigits && fromDigits === repDigits)) {
            isOutbound = true;
          } else if (repDigits && toDigits === repDigits) {
            isOutbound = false;
          } else if (rawDir.includes('terminating') || (rawDir.includes('outbound') && !rawDir.includes('inbound'))) {
            isOutbound = true;
          } else if (rawDir.includes('originating') || rawDir.includes('inbound')) {
            isOutbound = false;
          } else {
            isOutbound = false;
          }

          let externalNumber = isOutbound ? cleanTo : cleanFrom;
          let internalNumber = isOutbound ? cleanFrom : cleanTo;
          if (!internalNumber || internalNumber === externalNumber) {
            internalNumber = resolved.phone || '';
          }
          if (repDigits && cleanDigits(externalNumber) === repDigits) {
            externalNumber = cleanDigits(cleanFrom) !== repDigits ? cleanFrom : cleanTo;
          }
          if (externalNumber && externalNumber.includes('@')) externalNumber = externalNumber.split('@')[0];
          externalNumber = (externalNumber || '').replace('sip:', '').replace('client:', '');

          const existing = allRecords.find(r => r.callSid === c.sid || r.id === c.sid);
          const recSid = rec?.sid || existing?.recordingSid || null;
          const recUrl = rec ? `/api/twilio/recording-stream?sid=${rec.sid}` : (existing?.recordingUrl || existing?.audioUrl || (recSid ? `/api/twilio/recording-stream?sid=${recSid}` : null));

          liveCalls.push({
            id: c.sid,
            callSid: c.sid,
            parentCallSid: c.parentCallSid || null,
            phoneNumber: externalNumber || 'Unknown',
            contactName: 'Twilio Contact',
            company: '',
            type: isOutbound ? 'outbound' : 'inbound',
            direction: isOutbound ? 'outbound' : 'inbound',
            from: isOutbound ? internalNumber : externalNumber,
            to: isOutbound ? externalNumber : internalNumber,
            assignedNumber: resolved.phone || (isOutbound ? c.from : c.to),
            timestamp: new Date(c.startTime || c.dateCreated).toISOString(),
            dateCreated: c.dateCreated,
            duration: durSec,
            durationFormatted,
            status: c.status || 'completed',
            audioUrl: recUrl,
            recordingUrl: recUrl,
            recordingSid: recSid,
            recordingDuration: durSec || existing?.recordingDuration || 0,
            userId: resolved.uid,
            userName: resolved.name,
            userEmail: resolved.email,
            notes: `Call Status: ${c.status || 'completed'}`,
            source: 'Twilio Live Direct'
          });
        }
      }
    } catch (directErr) {
      console.warn('[Call Logs Direct Twilio Fetch Error]:', directErr.message);
    }
  }

  // 2. Merge Live Twilio Calls with Persisted Disk Records
  const mergeMap = new Map();
  // First seed with persisted records
  for (const p of allRecords) {
    const k = p.id || p.callSid;
    if (k) mergeMap.set(k, p);
  }
  // Overlay fresh live Twilio calls (they have freshest status and recordings)
  for (const l of liveCalls) {
    const k = l.id || l.callSid;
    if (k) {
      const existing = mergeMap.get(k);
      if (existing) {
        mergeMap.set(k, {
          ...existing,
          ...l,
          recordingUrl: l.recordingUrl || existing.recordingUrl,
          audioUrl: l.audioUrl || existing.audioUrl,
          recordingSid: l.recordingSid || existing.recordingSid,
          duration: l.duration || existing.duration,
          durationFormatted: l.durationFormatted || existing.durationFormatted,
          status: l.status || existing.status
        });
      } else {
        mergeMap.set(k, l);
      }
    }
  }

  const allMerged = Array.from(mergeMap.values());
  allMerged.sort((a, b) => new Date(b.timestamp || b.dateCreated || 0).getTime() - new Date(a.timestamp || a.dateCreated || 0).getTime());

  // If new calls arrived, persist merged asynchronously
  if (liveCalls.length > 0) {
    setTimeout(() => {
      savePersistedRecordings(consolidateDualLegs(allMerged));
    }, 100);
  }

  // 3. User Scoping Filter
  let scoped = [];
  if (showAll) {
    const limitParam = req.query.limit === 'all' ? allMerged.length : Math.min(Math.max(parseInt(req.query.limit || '5000', 10), 50), 10000);
    scoped = consolidateDualLegs(allMerged).slice(0, limitParam);
  } else {
    scoped = allMerged.filter(r => {
      if (r.userId && (r.userId === callerUid || (rosterEntry && r.userId === rosterEntry.uid))) return true;
      if (r.userEmail && callerEmail && r.userEmail.toLowerCase() === callerEmail) return true;
      if (rosterName && r.userName && r.userName.toLowerCase() === rosterName) return true;
      if (cleanAssignedPhone) {
        const cleanAssigned = cleanDigits(r.assignedNumber);
        const cleanFrom = cleanDigits(r.from);
        const cleanTo = cleanDigits(r.to);
        const cleanPhone = cleanDigits(r.phoneNumber);
        if (cleanAssigned === cleanAssignedPhone || cleanFrom === cleanAssignedPhone || cleanTo === cleanAssignedPhone || cleanPhone === cleanAssignedPhone) {
          return true;
        }
      }
      return false;
    });
    const repLimit = req.query.limit === 'all' ? scoped.length : Math.min(Math.max(parseInt(req.query.limit || '2000', 10), 50), 5000);
    scoped = consolidateDualLegs(scoped).slice(0, repLimit);
  }

  const responseData = {
    success: true,
    count: scoped.length,
    total: allMerged.length,
    callLogs: scoped,
    recordings: scoped,
    source: liveCalls.length > 0 ? 'Twilio Live Direct' : 'Persisted Store'
  };

  userCallLogsCache.set(cacheKey, { timestamp: Date.now(), data: responseData });
  return res.json(responseData);
});

// 15b. Instant fetch of 24/7 persisted messages (Strict role & user scoping)
router.get('/messages', requireFirebaseAuth, async (req, res) => {
  let allRecords = loadPersistedMessages();
  const shouldSync = req.query.sync === 'true' || !allRecords || allRecords.length === 0;
  if (shouldSync) {
    try {
      const syncResult = await syncTwilioMessages24x7({ forceAll: true });
      if (syncResult && Array.isArray(syncResult.messages) && syncResult.messages.length > 0) {
        allRecords = syncResult.messages;
      } else {
        allRecords = loadPersistedMessages();
      }
    } catch (e) {
      console.warn('[Messages Fetch] On-demand auto sync note:', e.message);
    }
  }

  const callerUid = req.uid;
  const callerEmail = (req.user?.email || '').toLowerCase().trim();

  let rosterEntry = KNOWN_TEAM_ROSTER.find(
    m => (callerUid && m.uid === callerUid) || (callerEmail && m.email.toLowerCase() === callerEmail)
  );
  if (!rosterEntry && callerUid) rosterEntry = inMemoryTeamRegistry.get(callerUid);
  if (!rosterEntry && callerEmail) rosterEntry = inMemoryTeamRegistry.get(callerEmail);

  if (callerUid && rosterEntry?.phone) {
    inMemoryTeamRegistry.set(callerUid, {
      ...rosterEntry,
      uid: callerUid,
      phone: rosterEntry.phone,
      assignedNumber: rosterEntry.phone,
    });
    registerUserTelephony(rosterEntry.phone, callerUid);
  }

  const isAdmin = checkUserAdmin(req, rosterEntry);

  if (isAdmin) {
    return res.json({ success: true, count: allRecords.length, messages: allRecords });
  }

  // Non-admin sales reps only see SMS messages for their own assigned line or user ID
  const assignedPhone = rosterEntry?.phone || '';
  const cleanAssignedPhone = assignedPhone ? assignedPhone.replace(/[^\d]/g, '').slice(-9) : '';

  const scoped = allRecords
    .filter(m => {
      if (m.userId && (m.userId === callerUid || (rosterEntry && m.userId === rosterEntry.uid))) return true;
      if (cleanAssignedPhone) {
        const cleanAssigned = (m.assignedNumber || '').replace(/[^\d]/g, '').slice(-9);
        if (cleanAssigned && cleanAssigned === cleanAssignedPhone) return true;
      }
      return false;
    })
    .map(m => (callerUid ? { ...m, userId: callerUid } : m));

  return res.json({ success: true, count: scoped.length, messages: scoped });
});

// 15c. Admin-only per-rep call stats over FULL history (Phase B6).
// The admin Talk cards aggregate from this dedicated source instead of the
// visible paginated slice. Pages server-side through call_logs (newest
// first) and sums per userId: { userId, userName, userEmail, userRole,
// calls, durationSec }.
router.get('/rep-stats', requireFirebaseAuth, requireAdmin, async (req, res) => {
  if (!hasFirestore) {
    return res.status(503).json({ error: 'Firestore unavailable' });
  }
  try {
    const PAGE_SIZE = 500;
    const MAX_PAGES = 40; // up to 20k docs per request
    const stats = new Map();
    let lastDoc = null;
    let pages = 0;
    let scanned = 0;
    for (;;) {
      let q = admin.firestore().collection('call_logs').orderBy('timestamp', 'desc').limit(PAGE_SIZE);
      if (lastDoc) q = q.startAfter(lastDoc);
      const snap = await q.get();
      if (snap.empty) break;
      for (const d of snap.docs) {
        const r = d.data() || {};
        const uid = r.userId || 'unassigned';
        let s = stats.get(uid);
        if (!s) {
          s = { userId: uid, userName: r.userName || 'Sales Rep', userEmail: r.userEmail || '', userRole: '', calls: 0, durationSec: 0 };
          stats.set(uid, s);
        }
        s.calls += 1;
        const sec = typeof r.duration === 'number' ? r.duration : parseInt(r.duration || '0', 10) || 0;
        s.durationSec += Math.max(0, sec);
        if ((!s.userName || s.userName === 'Sales Rep') && r.userName) s.userName = r.userName;
        if (!s.userEmail && r.userEmail) s.userEmail = r.userEmail;
      }
      scanned += snap.size;
      pages += 1;
      lastDoc = snap.docs[snap.docs.length - 1];
      if (snap.size < PAGE_SIZE || pages >= MAX_PAGES) break;
    }
    const out = Array.from(stats.values()).sort((a, b) => b.calls - a.calls);
    return res.json({ success: true, count: out.length, scanned, pages, stats: out });
  } catch (e) {
    console.error('[rep-stats] error:', e.message);
    return res.status(500).json({ error: e.message });
  }
});

// 16. Cron Sync Endpoint for Vercel Cron or External Monitor.
// Protected by a shared secret (CRON_SECRET env). Vercel cron cannot carry a
// Firebase user token or custom headers, so the secret is accepted via the
// x-cron-secret header (preferred) or the cron_secret query param. Compare
// with a timing-safe check.
router.all('/cron-sync', async (req, res) => {
  const expected = String(TWILIO_CONFIG.cronSecret || '');
  const provided = String(req.headers['x-cron-secret'] || req.query.cron_secret || '');
  let ok = false;
  try {
    ok = expected.length > 0 && provided.length > 0 &&
      crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
  } catch { ok = false; }
  if (!ok) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  // C2: monthly forceAll safety-net. If the last full scan is older than 30
  // days (or never ran), this run becomes a full scan.
  let forceAll = false;
  try {
    const watermark = await readSyncWatermark();
    const lastFull = watermark.lastFullScan ? new Date(watermark.lastFullScan).getTime() : 0;
    forceAll = !lastFull || isNaN(lastFull) || (Date.now() - lastFull > 30 * 24 * 60 * 60 * 1000);
    if (forceAll) console.log('[Cron Sync] Monthly full-scan safety net due — running forceAll this cycle.');
  } catch (e) {
    console.warn('[Cron Sync] lastFullScan check note:', e.message);
  }

  const startedAt = new Date().toISOString();
  const errors = [];
  let recResult = null;
  let smsResult = null;
  try {
    recResult = await syncTwilioRecordings24x7({ forceAll });
  } catch (err) {
    console.error('[Cron Sync] Recordings sync error:', err);
    errors.push(`recordings: ${err.message}`);
  }
  try {
    smsResult = await syncTwilioMessages24x7({ forceAll });
  } catch (err) {
    console.error('[Cron Sync] SMS sync error:', err);
    errors.push(`sms: ${err.message}`);
  }

  if (forceAll && errors.length === 0) {
    try {
      await writeSyncWatermark({ lastFullScan: new Date().toISOString() });
    } catch (e) {
      console.warn('[Cron Sync] lastFullScan write note:', e.message);
    }
  }

  let watermarkPositions = {};
  try {
    const wm = await readSyncWatermark();
    watermarkPositions = {
      lastCallStartTime: wm.lastCallStartTime || null,
      lastSmsDateSent: wm.lastSmsDateSent || null,
      lastRecordingDateCreated: wm.lastRecordingDateCreated || null,
      lastFullScan: wm.lastFullScan || null
    };
  } catch {}

  const scannedRecs = recResult?.scanned || 0;
  const scannedCalls = recResult?.scannedCalls || 0;
  const writtenRecs = recResult?.newlySynced || 0;

  // C5: small summary + durable per-run log in the `sync_runs` collection.
  const summary = {
    success: errors.length === 0,
    timestamp: startedAt,
    forceAll,
    recordings: {
      written: writtenRecs,
      skipped: Math.max(0, scannedRecs + scannedCalls - writtenRecs),
      scannedRecordings: scannedRecs,
      scannedCalls,
      totalPersisted: recResult?.totalPersisted || 0
    },
    sms: {
      written: smsResult?.count || 0,
      success: Boolean(smsResult?.success)
    },
    watermark: watermarkPositions,
    errors
  };
  await logSyncRun({ kind: 'cron-sync', ...summary });
  return res.json(summary);
});

// =============================================================================
// PHASE D (recordings & realtime UX): sync watermark + bulk reassignment
// =============================================================================

// 17. Sync watermark state (lightweight, authenticated).
// Exposes the incremental sync watermark (system/twilio_sync_state) so the
// TelephonyHub header can show "last synced" without client Firestore access
// to the system collection (which has no client read rule). Timestamps only.
router.get('/sync-state', requireFirebaseAuth, async (req, res) => {
  try {
    const state = await readSyncWatermark();
    return res.json({
      success: true,
      updatedAt: state.updatedAt || null,
      lastCallStartTime: state.lastCallStartTime || null,
      lastRecordingDateCreated: state.lastRecordingDateCreated || null,
      lastSmsDateSent: state.lastSmsDateSent || null
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// 18. Bulk reassign call logs to a team member (admin only).
// Sets userId + assignedNumber (+ denormalized userName/userEmail) on the
// given call_logs docs. assignedNumber is strictly validated as E.164
// server-side; the user's display name/email are resolved from the users
// collection (never trusted from the client).
router.post('/reassign-calls', requireFirebaseAuth, requireAdmin, async (req, res) => {
  const { ids, userId, assignedNumber } = req.body || {};
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500) {
    return res.status(400).json({ error: 'Provide between 1 and 500 call log ids' });
  }
  if (!userId || typeof userId !== 'string') {
    return res.status(400).json({ error: 'Provide a target userId' });
  }
  const e164 = formatToE164(String(assignedNumber || ''));
  if (!/^\+\d{7,15}$/.test(e164)) {
    return res.status(400).json({ error: 'assignedNumber must be a valid E.164 number, e.g. +61412345678' });
  }
  const cleanIds = [...new Set(ids.map(String).filter(Boolean))].slice(0, 500);
  if (cleanIds.length === 0) {
    return res.status(400).json({ error: 'No valid call log ids provided' });
  }

  // Resolve display name/email server-side from the users collection.
  let userName = userId;
  let userEmail = '';
  try {
    if (hasFirestore) {
      const snap = await admin.firestore().collection('users').doc(userId).get();
      if (snap.exists) {
        const data = snap.data() || {};
        userName = data.name || data.displayName || data.email || userId;
        userEmail = data.email || '';
      }
    }
  } catch (e) {
    console.warn('[Reassign Calls] User lookup note:', e.message);
  }

  const update = {
    userId,
    userName,
    userEmail,
    assignedNumber: e164,
    reassignedAt: new Date().toISOString(),
    reassignedBy: req.uid || ''
  };
  let updated = 0;
  const failed = [];
  for (const id of cleanIds) {
    try {
      await persistTwilioRecord('call_logs', id, update);
      updated++;
    } catch (e) {
      failed.push(id);
    }
  }

  // Mirror into the local disk store so /call-logs serves the new attribution.
  try {
    const current = loadPersistedRecordings();
    const idSet = new Set(cleanIds);
    let changed = false;
    for (const r of current) {
      if (r && idSet.has(String(r.id || r.callSid))) {
        r.userId = userId;
        r.userName = userName;
        r.userEmail = userEmail;
        r.assignedNumber = e164;
        changed = true;
      }
    }
    if (changed) savePersistedRecordings(current);
  } catch (e) {
    console.warn('[Reassign Calls] Disk mirror note:', e.message);
  }

  // Bust the short-lived server call-logs cache so the next fetch is fresh.
  try { userCallLogsCache.clear(); } catch {}

  console.log(`[Reassign Calls] Admin ${req.uid} reassigned ${updated} call log(s) to ${userId} (${e164})${failed.length ? `; ${failed.length} failed` : ''}`);
  return res.json({ success: true, updated, failed, userId, userName, userEmail, assignedNumber: e164 });
});

// ── Call Notes Update Endpoint (Robust fallback for CRM reps) ───────────
router.post('/call-notes', requireFirebaseAuth, async (req, res) => {
  const { callId, notes } = req.body || {};
  if (!callId) {
    return res.status(400).json({ error: 'callId is required' });
  }

  const cleanNotes = typeof notes === 'string' ? notes.trim() : '';

  try {
    if (hasFirestore) {
      await admin.firestore().collection('call_logs').doc(callId).set({
        notes: cleanNotes,
        updatedAt: new Date().toISOString()
      }, { merge: true });
    }
  } catch (e) {
    console.warn('[Call Notes] Firestore update note:', e.message);
  }

  // Also mirror to local disk store
  try {
    const current = loadPersistedRecordings();
    let changed = false;
    for (const r of current) {
      if (r && (String(r.id) === String(callId) || String(r.callSid) === String(callId))) {
        r.notes = cleanNotes;
        changed = true;
      }
    }
    if (changed) savePersistedRecordings(current);
  } catch (e) {
    console.warn('[Call Notes] Disk mirror note:', e.message);
  }

  try { userCallLogsCache.clear(); } catch {}

  console.log(`[Call Notes] Updated notes for call ${callId} by user ${req.uid}`);
  return res.json({ success: true, callId, notes: cleanNotes });
});



// ============================================================
// DAILY WORK WORKSHEET APIs
// Collection: daily_works
// ============================================================

// Helper: Check Firestore availability
function getWorksheetCollection(res) {
  if (!hasFirestore) {
    res.status(503).json({
      success: false,
      message: "Firestore is unavailable"
    });
    return null;
  }

  return admin.firestore().collection("daily_works");
}


// 1. CREATE DAILY WORK
// POST /worksheet

router.post("/worksheet", requireFirebaseAuth, async (req, res) => {
  try {
    const { TaskName, WorkDescription, WorkDate } = req.body || {};

    if (
      typeof TaskName !== "string" ||
      !TaskName.trim() ||
      typeof WorkDescription !== "string" ||
      !WorkDescription.trim() ||
      typeof WorkDate !== "string" ||
      !WorkDate
    ) {
      return res.status(400).json({
        success: false,
        message: "Task name, work description, and work date are required"
      });
    }

    if (TaskName.trim().length > 100 || WorkDescription.trim().length > 500) {
      return res.status(400).json({
        success: false,
        message: "Task name must be 100 characters or fewer and work description must be 500 characters or fewer"
      });
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(WorkDate)) {
      return res.status(400).json({
        success: false,
        message: "Invalid work date format. Use YYYY-MM-DD"
      });
    }

    const collection = getWorksheetCollection(res);
    if (!collection) return;

    // Resolve employee identity from authenticated account
    const userMeta = await findUserMetaByUid(req.uid);

    const employeeName =
      userMeta.userName ||
      req.user?.displayName ||
      req.user?.email ||
      req.uid;

    const workData = {
      employeeName,
      TaskName: TaskName.trim(),
      WorkDescription: WorkDescription.trim(),
      WorkDate,
      VerifyDate: null,
      VerifyStatus: "Pending",
      Status: "Not Started",
      userId: req.uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    };

    const docRef = await collection.add(workData);

    return res.status(201).json({
      success: true,
      message: "Daily work created successfully",
      id: docRef.id,
      data: workData
    });

  } catch (error) {
    console.error("[Worksheet] Create Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to create daily work"
    });
  }
});


// 2. GET MY DAILY WORK
// GET /worksheet/my
router.get("/worksheet/my", requireFirebaseAuth, async (req, res) => {
  try {
    console.log("[Worksheet] Fetch started. UID:", req.uid);

    const collection = getWorksheetCollection(res);
    if (!collection) return;

    // Step 1: Get user role
    console.log("[Worksheet] Checking user role...");

    const userMeta = await findUserMetaByUid(req.uid);

    const isAdmin =
      String(userMeta?.role || "").toLowerCase() === "admin" ||
      userMeta?.isAdmin === true;

    console.log("[Worksheet] User role:", isAdmin ? "Admin" : "Employee");

    // Step 2: Fetch records
    let query = collection;

    if (!isAdmin) {
      query = query.where("userId", "==", req.uid);
    }

    // Fetch maximum 100 records
    query = query.limit(100);

    console.log("[Worksheet] Fetching Firestore records...");

    const snapshot = await query.get();

    // Step 3: Format records
    const works = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));

    works.sort((a, b) =>
      String(b.WorkDate || "").localeCompare(String(a.WorkDate || ""))
    );

    console.log("[Worksheet] Records fetched:", works.length);

    return res.json({
      success: true,
      count: works.length,
      role: isAdmin ? "Admin" : "Employee",
      data: works,
    });

  } catch (error) {
    console.error("[Worksheet] Get Work Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch worksheet records",
      error: process.env.NODE_ENV === "development"
        ? error.message
        : undefined,
    });
  }
});


// 3. GET ALL EMPLOYEES' DAILY WORK
// GET /worksheet/all
// Admin only

router.get(
  "/worksheet/all",
  requireFirebaseAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const collection = getWorksheetCollection(res);
      if (!collection) return;

      const snapshot = await collection.get();

      const works = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));

      works.sort((a, b) =>
        String(b.WorkDate || "").localeCompare(String(a.WorkDate || ""))
      );

      return res.json({
        success: true,
        count: works.length,
        data: works
      });

    } catch (error) {
      console.error("[Worksheet] Get All Work Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to fetch worksheet records"
      });
    }
  }
);


// 4. UPDATE DAILY WORK STATUS
// PATCH /worksheet/:id/status
// Employee can update only their own work

router.patch(
  "/worksheet/:id/status",
  requireFirebaseAuth,
  async (req, res) => {
    try {
      const { Status } = req.body || {};

      const allowedStatuses = [
        "Not Started",
        "In Progress",
        "Completed"
      ];

      if (!allowedStatuses.includes(Status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid work status"
        });
      }

      const collection = getWorksheetCollection(res);
      if (!collection) return;

      const docRef = collection.doc(req.params.id);
      const doc = await docRef.get();

      if (!doc.exists) {
        return res.status(404).json({
          success: false,
          message: "Daily work not found"
        });
      }

      if (doc.data().userId !== req.uid) {
        return res.status(403).json({
          success: false,
          message: "You cannot update another employee's work"
        });
      }

      await docRef.update({
        Status,
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.json({
        success: true,
        message: "Work status updated successfully"
      });

    } catch (error) {
      console.error("[Worksheet] Update Status Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to update work status"
      });
    }
  }
);


// 5. VERIFY EMPLOYEE DAILY WORK
// PATCH /worksheet/:id/verify
// Admin only

router.patch(
  "/worksheet/:id/verify",
  requireFirebaseAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const { VerifyStatus } = req.body || {};

      const allowedStatuses = [
        "Verified",
        "Rejected"
      ];

      if (!allowedStatuses.includes(VerifyStatus)) {
        return res.status(400).json({
          success: false,
          message: "VerifyStatus must be Verified or Rejected"
        });
      }

      const collection = getWorksheetCollection(res);
      if (!collection) return;

      const docRef = collection.doc(req.params.id);
      const doc = await docRef.get();

      if (!doc.exists) {
        return res.status(404).json({
          success: false,
          message: "Daily work not found"
        });
      }

      await docRef.update({
        VerifyStatus,
        VerifyDate: new Date().toISOString(),
        verifiedBy: req.uid,
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.json({
        success: true,
        message: `Work ${VerifyStatus.toLowerCase()} successfully`
      });

    } catch (error) {
      console.error("[Worksheet] Verify Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to verify daily work"
      });
    }
  }
);


// 6. DELETE DAILY WORK
// DELETE /worksheet/:id
// Admin only

router.delete(
  "/worksheet/:id",
  requireFirebaseAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const collection = getWorksheetCollection(res);
      if (!collection) return;

      const docRef = collection.doc(req.params.id);
      const doc = await docRef.get();

      if (!doc.exists) {
        return res.status(404).json({
          success: false,
          message: "Daily work not found"
        });
      }

      await docRef.delete();

      return res.json({
        success: true,
        message: "Daily work deleted successfully"
      });

    } catch (error) {
      console.error("[Worksheet] Delete Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to delete daily work"
      });
    }
  }
);


export default router;
