import pkg from 'whatsapp-web.js';
const { Client, LocalAuth } = pkg;
import QRCode from 'qrcode';
import path from 'path';
import fs from 'fs';
import { execSync } from 'child_process';
import { broadcastToAll } from './sse.js';

let client = null;
let status = 'DISCONNECTED';
let qrCode = null;
let clientInfo = null;
let initPromise = null;

function cleanSessionLocks() {
  const sessionDir = path.join(process.cwd(), 'server', '.wwebjs_auth', 'session');
  if (fs.existsSync(sessionDir)) {
    const locks = ['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'DevToolsActivePort'];
    locks.forEach(lock => {
      const lockPath = path.join(sessionDir, lock);
      if (fs.existsSync(lockPath)) {
        try {
          fs.unlinkSync(lockPath);
          console.log(`[WhatsApp Engine] Cleaned lock: ${lock}`);
        } catch (_) {}
      }
    });
  }
}

export async function initWhatsAppEngine() {
  if (status === 'READY' || status === 'AUTHENTICATED') {
    return { status, qrCode, clientInfo };
  }

  if (status === 'QR_READY' && qrCode) {
    return { status, qrCode, clientInfo };
  }

  if (status === 'INITIALIZING' && initPromise) {
    return initPromise;
  }

  status = 'INITIALIZING';
  qrCode = null;
  clientInfo = null;
  broadcastToAll('whatsapp_status', { status: 'INITIALIZING' });

  initPromise = (async () => {
    try {
      const sessionDir = path.join(process.cwd(), 'server', '.wwebjs_auth', 'session');
      if (fs.existsSync(path.join(sessionDir, 'SingletonLock'))) {
        try {
          execSync(`fuser -k "${path.join(sessionDir, 'SingletonLock')}" 2>/dev/null || true`, { stdio: 'ignore', shell: true });
        } catch (_) {}
        await new Promise(r => setTimeout(r, 1000));
      }

      cleanSessionLocks();
      await new Promise(r => setTimeout(r, 300));

      let executablePath;
      if (process.platform === 'darwin' && fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')) {
        executablePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
      } else if (process.platform === 'linux' && fs.existsSync('/usr/bin/google-chrome')) {
        executablePath = '/usr/bin/google-chrome';
      }

      client = new Client({
        authStrategy: new LocalAuth({
          dataPath: path.join(process.cwd(), 'server', '.wwebjs_auth')
        }),
        puppeteer: {
          headless: true,
          ...(executablePath ? { executablePath } : {}),
          args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-accelerated-2d-canvas',
            '--no-first-run',
            '--no-zygote',
            '--disable-gpu'
          ]
        }
      });

      client.on('qr', async (qr) => {
        console.log('[WhatsApp Engine] QR code generated successfully');
        try {
          qrCode = await QRCode.toDataURL(qr);
          status = 'QR_READY';
          broadcastToAll('whatsapp_qr', { qrCode, status });
        } catch (err) {
          console.error('[WhatsApp Engine] QR generation error:', err.message);
        }
      });

      client.on('authenticated', () => {
        console.log('[WhatsApp Engine] Authenticated ✓');
        status = 'AUTHENTICATED';
        qrCode = null;
        broadcastToAll('whatsapp_status', { status });
      });

      client.on('ready', () => {
        console.log('[WhatsApp Engine] Client READY ✓');
        status = 'READY';
        qrCode = null;
        clientInfo = {
          pushname: client.info?.pushname || 'Connected User',
          wid: client.info?.wid?._serialized || ''
        };
        broadcastToAll('whatsapp_status', { status, clientInfo });
      });

      client.on('auth_failure', (msg) => {
        console.error('[WhatsApp Engine] Auth failure:', msg);
        status = 'DISCONNECTED';
        qrCode = null;
        client = null;
        broadcastToAll('whatsapp_status', { status, reason: 'AUTH_FAILURE' });
      });

      client.on('disconnected', (reason) => {
        console.log('[WhatsApp Engine] Disconnected:', reason);
        status = 'DISCONNECTED';
        qrCode = null;
        clientInfo = null;
        client = null;
        broadcastToAll('whatsapp_status', { status, reason });
      });

      client.initialize().catch((err) => {
        console.error('[WhatsApp Engine] Initialize error:', err.message);
        status = 'DISCONNECTED';
        client = null;
        broadcastToAll('whatsapp_status', { status: 'DISCONNECTED', reason: err.message });
      });

      console.log('[WhatsApp Engine] Initialization launched (Chrome active)...');
      return { status, qrCode, clientInfo };
    } catch (err) {
      console.error('[WhatsApp Engine] Startup error:', err.message);
      status = 'DISCONNECTED';
      client = null;
      throw err;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

export function getWhatsAppEngineStatus() {
  return {
    connected: status === 'READY' || status === 'AUTHENTICATED',
    status,
    qrCode,
    clientInfo
  };
}

export async function sendWhatsAppEngineMessage(to, message) {
  if (!client) {
    throw new Error('WhatsApp is not initialized. Please click Generate QR Code to pair your device.');
  }

  let formattedTo = to.replace(/[^0-9]/g, '');
  if (!formattedTo.endsWith('@c.us') && !formattedTo.endsWith('@g.us')) {
    formattedTo = `${formattedTo}@c.us`;
  }

  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await client.sendMessage(formattedTo, message);
      return {
        success: true,
        id: response.id._serialized,
        to: response.to,
        body: response.body,
        timestamp: response.timestamp
      };
    } catch (err) {
      lastErr = err;
      if (err.message.includes('detached Frame') || err.message.includes('Execution context was destroyed')) {
        console.warn(`[WhatsApp Engine] sendMessage attempt ${attempt} frame detached — retrying in 2s...`);
        await new Promise(r => setTimeout(r, 2000));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export async function getWhatsAppEngineChats() {
  if (!client || (status !== 'READY' && status !== 'AUTHENTICATED')) return [];
  try {
    const chats = await client.getChats();
    return (chats || []).slice(0, 100).map(c => ({
      id: c.id._serialized,
      name: c.name || c.formattedTitle || c.id.user,
      phoneNumber: c.id.user || '',
      isGroup: c.isGroup || false,
      unreadCount: c.unreadCount || 0,
      timestamp: c.timestamp ? new Date(c.timestamp * 1000).toISOString() : new Date().toISOString(),
      lastMessage: c.lastMessage ? {
        body: c.lastMessage.body || '',
        timestamp: c.lastMessage.timestamp ? new Date(c.lastMessage.timestamp * 1000).toISOString() : new Date().toISOString(),
        fromMe: Boolean(c.lastMessage.fromMe)
      } : null
    }));
  } catch (err) {
    return [];
  }
}

export async function getWhatsAppEngineContacts() {
  if (!client || (status !== 'READY' && status !== 'AUTHENTICATED')) return [];
  try {
    const contacts = await client.getContacts();
    return (contacts || [])
      .filter(c => c.isWAContact && c.number)
      .slice(0, 100)
      .map(c => ({
        id: c.id._serialized,
        name: c.name || c.pushname || c.number,
        phoneNumber: c.number
      }));
  } catch (err) {
    return [];
  }
}

export async function getWhatsAppEngineChatMessages(chatId, limit = 50) {
  if (!client || (status !== 'READY' && status !== 'AUTHENTICATED')) return [];
  try {
    let formattedId = chatId;
    if (!formattedId.endsWith('@c.us') && !formattedId.endsWith('@g.us')) {
      formattedId = `${formattedId.replace(/[^0-9]/g, '')}@c.us`;
    }
    const chat = await client.getChatById(formattedId);
    if (!chat) return [];
    const msgs = await chat.fetchMessages({ limit });
    return (msgs || []).map(m => ({
      id: m.id._serialized,
      phoneNumber: m.from.replace(/@c\.us|@g\.us/g, ''),
      contactName: m.author || m.from.replace(/@c\.us|@g\.us/g, ''),
      direction: m.fromMe ? 'outbound' : 'inbound',
      timestamp: m.timestamp ? new Date(m.timestamp * 1000).toISOString() : new Date().toISOString(),
      text: m.body || '',
      status: m.ack >= 2 ? 'delivered' : 'sent',
      from: m.from,
      to: m.to
    }));
  } catch (err) {
    return [];
  }
}

export async function logoutWhatsAppEngine() {
  if (client) {
    try { await client.logout(); } catch (_) {}
    try { await client.destroy(); } catch (_) {}
    client = null;
  }
  status = 'DISCONNECTED';
  qrCode = null;
  clientInfo = null;
  initPromise = null;
  cleanSessionLocks();
  broadcastToAll('whatsapp_status', { status: 'DISCONNECTED' });
  return { success: true };
}
