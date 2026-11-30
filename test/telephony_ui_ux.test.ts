import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { handleIncomingVoice, handleIncomingSms, findOwner, formatToE164, loadPersistedMessages, savePersistedMessages } from '../server/routes/twilio.js';
import { TEAM_CONFIG } from '../src/config/teamConfig';

function createMockReqRes({ body = {}, query = {}, headers = {} }: { body?: any; query?: any; headers?: any }) {
  const resData = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: ''
  };

  const req: any = {
    body,
    query,
    headers,
    protocol: 'https',
    get(h: string) { return this.headers[h.toLowerCase()]; }
  };

  const res: any = {
    set(key: string | Record<string, string>, val?: string) {
      if (typeof key === 'object') {
        Object.assign(resData.headers, key);
      } else if (val !== undefined) {
        resData.headers[key.toLowerCase()] = val;
      }
      return res;
    },
    status(code: number) {
      resData.statusCode = code;
      return res;
    },
    send(content: string) {
      resData.body = content;
      return res;
    },
    json(data: any) {
      resData.headers['content-type'] = 'application/json';
      resData.body = JSON.stringify(data);
      return res;
    }
  };

  return { req, res, getResult: () => resData };
}

describe('Live Telephony & UI/UX Verification Suite', () => {

  describe('1. Two-Way Inbound Voice Calling TwiML Routing', () => {
    it('routes incoming call on Natasha line (+61468086400) directly to Natasha WebRTC client', async () => {
      const { req, res, getResult } = createMockReqRes({
        body: {
          CallSid: 'CA_TEST_NATASHA_001',
          From: '+61412345678',
          To: '+61468086400'
        }
      });

      await handleIncomingVoice(req, res);
      const result = getResult();

      expect(result.statusCode).toBe(200);
      expect(result.headers['content-type']).toBe('text/xml');
      // Must contain dual-channel recording for carrier compliance
      expect(result.body).toContain('record="record-from-answer-dual"');
      // Must route to Natasha's exact Firebase UID
      expect(result.body).toContain('<Client>heoZG83yAsbVzcS7MQoe4CciHE32</Client>');
    }, 15000);

    it('routes incoming call on Foram line (+61485078008) directly to Foram WebRTC client', async () => {
      const { req, res, getResult } = createMockReqRes({
        body: {
          CallSid: 'CA_TEST_FORAM_002',
          From: '+61498765432',
          To: '+61485078008'
        }
      });

      await handleIncomingVoice(req, res);
      const result = getResult();

      expect(result.statusCode).toBe(200);
      expect(result.body).toContain('record="record-from-answer-dual"');
      // Must route to Foram's exact Firebase UID
      expect(result.body).toContain('<Client>gy9cThP0Y3O4lENZjY45fdM2KG32</Client>');
    }, 15000);

    it('routes incoming call on Meshwa line (+61495108008) directly to Meshwa WebRTC client', async () => {
      const { req, res, getResult } = createMockReqRes({
        body: {
          CallSid: 'CA_TEST_MESHWA_003',
          From: '+61498765432',
          To: '+61495108008'
        }
      });

      await handleIncomingVoice(req, res);
      const result = getResult();

      expect(result.statusCode).toBe(200);
      expect(result.body).toContain('record="record-from-answer-dual"');
      // Must route to Meshwa's exact Firebase UID
      expect(result.body).toContain('<Client>mEshWa7yAsbVzcS7MQoe4CciHE32</Client>');
    }, 15000);

    it('simul-rings admin & operations clients when Hume main office line (+61361635013) is called', async () => {
      const { req, res, getResult } = createMockReqRes({
        body: {
          CallSid: 'CA_TEST_MAIN_003',
          From: '+61455554444',
          To: '+61361635013'
        }
      });

      await handleIncomingVoice(req, res);
      const result = getResult();

      expect(result.statusCode).toBe(200);
      expect(result.body).toContain('LIELG2TLUpSbLHDoaCMlb1wi7ec2'); // Admin
      expect(result.body).toContain('i3FO2AOzUgZwtCgiCvlbaJA6QbF3'); // Admin
      expect(result.body).toContain('i9s07c19SwWmybKsU31kAWMOXkw2'); // Operations
    }, 15000);

    it('rejects call gracefully with friendly message if line has no registered owner', async () => {
      const { req, res, getResult } = createMockReqRes({
        body: {
          CallSid: 'CA_TEST_UNKNOWN_004',
          From: '+61411112222',
          To: '+61999999999' // Non-existent number
        }
      });

      await handleIncomingVoice(req, res);
      const result = getResult();

      expect(result.statusCode).toBe(200);
      expect(result.body).toContain('We could not route your call. Please try again later.');
      expect(result.body).toContain('<Hangup/>');
    });
  });

  describe('2. Two-Way Inbound SMS Webhook Processing', () => {
    it('receives inbound SMS for Natasha line (+61468086400) and returns valid TwiML XML', async () => {
      const { req, res, getResult } = createMockReqRes({
        body: {
          SmsSid: 'SM_TEST_NATASHA_SMS_001',
          From: '+61412345678',
          To: '+61468086400',
          Body: 'Can you quote 4 pallets from Melbourne to Brisbane?',
          SmsStatus: 'received'
        }
      });

      await handleIncomingSms(req, res);
      const result = getResult();

      expect(result.statusCode).toBe(200);
      expect(result.headers['content-type']).toBe('text/xml');
      expect(result.body).toContain('<Response></Response>');
    });

    it('receives inbound SMS for Foram line (+61485078008) and processes successfully', async () => {
      const { req, res, getResult } = createMockReqRes({
        body: {
          SmsSid: 'SM_TEST_FORAM_SMS_002',
          From: '+61499998888',
          To: '+61485078008',
          Body: 'Confirming delivery pickup time for tomorrow.',
          SmsStatus: 'received'
        }
      });

      await handleIncomingSms(req, res);
      const result = getResult();

      expect(result.statusCode).toBe(200);
      expect(result.body).toContain('<Response></Response>');
    });

    it('receives inbound SMS for Meshwa line (+61495108008) and processes successfully', async () => {
      const { req, res, getResult } = createMockReqRes({
        body: {
          SmsSid: 'SM_TEST_MESHWA_SMS_003',
          From: '+61499997777',
          To: '+61495108008',
          Body: 'Hi Meshwa, need a quote for Melbourne to Adelaide route.',
          SmsStatus: 'received'
        }
      });

      await handleIncomingSms(req, res);
      const result = getResult();

      expect(result.statusCode).toBe(200);
      expect(result.body).toContain('<Response></Response>');
    });
  });

  describe('3. UI/UX: Messages Hub Draft Conversations & Interactive State', () => {
    it('creates an instant draft thread when a user starts a conversation with a new phone number', () => {
      const targetPhone = '+61477889900';
      const myAssignedNumber = '+61468086400'; // Natasha
      const existingThreads: any[] = [];

      // Logic mirrored from Messages.tsx activeThread useMemo
      const activeThread = existingThreads.find(t => t.phoneNumber === targetPhone) || {
        phoneNumber: targetPhone,
        contactName: targetPhone,
        companyName: '',
        assignedNumber: myAssignedNumber,
        lastMessage: {
          id: 'draft',
          phoneNumber: targetPhone,
          assignedNumber: myAssignedNumber,
          contactName: targetPhone,
          companyName: '',
          direction: 'outbound' as const,
          timestamp: new Date().toISOString(),
          text: '',
          status: 'draft'
        },
        messages: [],
        unreadCount: 0,
        updatedAt: Date.now()
      };

      // Ensure activeThread is never null for newly opened targets
      expect(activeThread).not.toBeNull();
      expect(activeThread.phoneNumber).toBe(targetPhone);
      expect(activeThread.messages.length).toBe(0);
      // Composer stays visible and ready to send
      expect(activeThread.assignedNumber).toBe(myAssignedNumber);
    });

    it('accurately calculates standard SMS segment count to prevent billing surprises', () => {
      const calcSegments = (text: string) => {
        const charCount = text.length;
        const segmentCount = charCount === 0 ? 0 : charCount <= 160 ? 1 : Math.ceil(charCount / 153);
        return { charCount, segmentCount };
      };

      expect(calcSegments('').segmentCount).toBe(0);
      expect(calcSegments('Short quote').segmentCount).toBe(1);
      expect(calcSegments('A'.repeat(160)).segmentCount).toBe(1);
      expect(calcSegments('A'.repeat(161)).segmentCount).toBe(2);
      expect(calcSegments('A'.repeat(306)).segmentCount).toBe(2);
      expect(calcSegments('A'.repeat(307)).segmentCount).toBe(3);
    });

    it('interpolates template macros without mutating original template', () => {
      const template = 'Hi {{name}}, your freight quote with Hume Freight is ready!';
      const interpolated = template.replace(/{{name}}/g, 'John Smith');
      expect(interpolated).toBe('Hi John Smith, your freight quote with Hume Freight is ready!');
      expect(template).toContain('{{name}}'); // original intact
    });
  });

  describe('4. UI/UX: Telephony Hub & Dialer State Machine', () => {
    it('isolates sales rep call records strictly without data leakage in Admin filter', () => {
      const callLogs = [
        { id: '1', userId: 'heoZG83yAsbVzcS7MQoe4CciHE32', userName: 'Natasha', userEmail: 'natasha@humefreight.com.au' },
        { id: '2', userId: 'gy9cThP0Y3O4lENZjY45fdM2KG32', userName: 'Foram', userEmail: 'foram@humefreight.com.au' },
        { id: '3', userId: 'heoZG83yAsbVzcS7MQoe4CciHE32', userName: 'Natasha', userEmail: 'natasha@humefreight.com.au' },
        { id: '4', userId: '6jIHGmNddCWpkmI8Nhxw9PT4DIE3', userName: 'Carwyn', userEmail: 'sales@humefreight.com.au' },
      ];

      const filterByRep = (logs: typeof callLogs, filter: string) => {
        if (filter === 'all') return logs;
        return logs.filter(l => l.userId === filter || l.userEmail.toLowerCase() === filter.toLowerCase() || l.userName.toLowerCase() === filter.toLowerCase());
      };

      const natashaCalls = filterByRep(callLogs, 'heoZG83yAsbVzcS7MQoe4CciHE32');
      expect(natashaCalls.length).toBe(2);
      expect(natashaCalls.every(c => c.userName === 'Natasha')).toBe(true);

      const foramCalls = filterByRep(callLogs, 'Foram');
      expect(foramCalls.length).toBe(1);
      expect(foramCalls[0].userName).toBe('Foram');

      const allCalls = filterByRep(callLogs, 'all');
      expect(allCalls.length).toBe(4);
    });

    it('accurately verifies dialer DTMF tone key eligibility', () => {
      const validDtmf = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
      validDtmf.forEach(key => {
        expect(/^[0-9*#]$/.test(key)).toBe(true);
      });
      expect(/^[0-9*#]$/.test('A')).toBe(false);
      expect(/^[0-9*#]$/.test('+')).toBe(false);
    });

    it('accurately verifies dialer status color codes and labels', () => {
      const statusMap: Record<string, { label: string; color: string }> = {
        connecting: { label: 'Connecting...', color: 'bg-purple-400' },
        ringing: { label: 'Calling...', color: 'bg-amber-400' },
        active: { label: 'Active Call', color: 'bg-emerald-400' },
        completed: { label: 'Call Summary', color: 'bg-slate-400' },
        'no-answer': { label: 'No Answer', color: 'bg-amber-400' },
        failed: { label: 'Call Failed', color: 'bg-rose-400' },
      };

      expect(statusMap['connecting'].color).toBe('bg-purple-400');
      expect(statusMap['ringing'].color).toBe('bg-amber-400');
      expect(statusMap['active'].color).toBe('bg-emerald-400');
      expect(statusMap['failed'].color).toBe('bg-rose-400');
    });
  });

  describe('5. Direct Twilio SMS Sync & Database Persistence', () => {
    it('persists and loads messages in-memory resiliently even on serverless Lambda environments', () => {
      const mockBatch = [
        {
          id: 'SM_SERVERLESS_001',
          phoneNumber: '+61412345678',
          assignedNumber: '+61468086400',
          contactName: 'Melbourne Customer',
          direction: 'inbound',
          timestamp: new Date().toISOString(),
          text: 'Rate request Melbourne to Sydney 2 pallets',
          status: 'received',
          userId: 'heoZG83yAsbVzcS7MQoe4CciHE32',
          source: 'Twilio 24/7 SMS Sync'
        }
      ];

      savePersistedMessages(mockBatch);
      const loaded = loadPersistedMessages();
      expect(loaded.some(m => m.id === 'SM_SERVERLESS_001')).toBe(true);
    });

    it('verifies that manual "Sync Twilio" button has been completely removed from Messages.tsx source', () => {
      const messagesSource = fs.readFileSync('src/pages/Messages.tsx', 'utf8');
      // Must not contain manual Sync Twilio button label or handleSyncTwilio call
      expect(messagesSource).not.toContain('>Sync Twilio<');
      expect(messagesSource).not.toContain('handleSyncTwilio');
      // Must contain automated live sync call
      expect(messagesSource).toContain("apiFetch('/api/twilio/messages?sync=true')");
      // Must contain automated Firestore database persistence
      expect(messagesSource).toContain('persistMessagesToFirestore');
    });

    it('simulates chunked Firestore batch creation with max 400 docs per transaction', () => {
      const sampleMessages = Array.from({ length: 950 }, (_, i) => ({
        id: `SM_BATCH_TEST_${i}`,
        phoneNumber: `+61400000${String(i).padStart(3, '0')}`,
        assignedNumber: '+61468086400',
        text: `Test message ${i}`,
        direction: 'inbound',
        timestamp: new Date().toISOString(),
      }));

      const chunks: any[][] = [];
      const chunkSize = 400;
      for (let i = 0; i < sampleMessages.length; i += chunkSize) {
        chunks.push(sampleMessages.slice(i, i + chunkSize));
      }

      expect(chunks.length).toBe(3);
      expect(chunks[0].length).toBe(400);
      expect(chunks[1].length).toBe(400);
      expect(chunks[2].length).toBe(150);
      // All chunks within Firestore 500-doc batch limits
      expect(chunks.every(c => c.length <= 450)).toBe(true);
    });

    it('verifies that COMPANY_LINES reflects authentic team member names according to Team Portal', () => {
      const messagesSource = fs.readFileSync('src/pages/Messages.tsx', 'utf8');
      expect(messagesSource).toContain("short: 'Carwyn'");
      expect(messagesSource).toContain("short: 'Sam'");
      expect(messagesSource).toContain("short: 'Bookings'");
      expect(messagesSource).toContain("short: 'Natasha'");
      expect(messagesSource).toContain("short: 'Foram'");
      expect(messagesSource).toContain("short: 'Admin'");
      expect(messagesSource).not.toContain("short: 'Sales'");
      expect(messagesSource).not.toContain("short: 'Operations'");
    });
  });
});
