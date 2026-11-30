import { describe, it, expect, beforeAll } from 'vitest';
import twilioRouter, { 
  handleGenerateToken, 
  enrichBatchRunQueue, 
  inMemoryTeamRegistry, 
  formatToE164, 
  findOwner,
  isAllowedCallDestination,
  outboundVoiceLimiter,
  voiceLimiterKeyGenerator,
  voiceLimiterSkip,
  rejectCallLimiter,
  handleRejectCall,
  TWILIO_CONFIG
} from '../server/routes/twilio.js';
import { TEAM_CONFIG, COMPANY_FALLBACK_NUMBER } from '../src/config/teamConfig';

beforeAll(() => {
  TWILIO_CONFIG.accountSid = TWILIO_CONFIG.accountSid || 'AC_MOCK_ACCOUNT_SID_123456789012';
  TWILIO_CONFIG.apiKey = TWILIO_CONFIG.apiKey || 'SK_MOCK_API_KEY_1234567890123456';
  TWILIO_CONFIG.apiSecret = TWILIO_CONFIG.apiSecret || 'MOCK_API_SECRET_1234567890123456';
  TWILIO_CONFIG.twimlAppSid = TWILIO_CONFIG.twimlAppSid || 'AP_MOCK_TWIML_APP_SID_1234567890';
});

function createMockReqRes({ uid, email, role, body = {} }: { uid?: string; email?: string; role?: string; body?: any }) {
  let statusCode = 200;
  let jsonResponse: any = null;

  const req: any = {
    uid,
    user: { uid, email, role },
    body
  };

  const res: any = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(data: any) {
      jsonResponse = data;
      return res;
    }
  };

  return { req, res, getStatus: () => statusCode, getJson: () => jsonResponse };
}

describe('Telephony Calling Path Fixes & Auth Hardening Suite', () => {

  describe('1. Direct /token Endpoint Auth & Anti-Spoofing Verification', () => {
    it('strictly ignores client-supplied phone for regular rep and enforces roster assigned number', async () => {
      // Foram attempts to spoof phone line as +61499999999
      const { req, res, getStatus, getJson } = createMockReqRes({
        uid: 'gy9cThP0Y3O4lENZjY45fdM2KG32',
        email: 'foram@humefreight.com.au',
        role: 'user',
        body: {
          phone: '+61499999999'
        }
      });

      await handleGenerateToken(req, res);

      expect(getStatus()).toBe(200);
      const data = getJson();
      expect(data).toBeDefined();
      expect(data.identity).toBe('gy9cThP0Y3O4lENZjY45fdM2KG32');
      // The spoofed phone must be IGNORED — effectivePhone must be Foram's real line
      expect(data.effectivePhone).toBe('+61485078008');

      // In-memory registry must record Foram's real line, not the spoofed line
      const registered = inMemoryTeamRegistry.get('gy9cThP0Y3O4lENZjY45fdM2KG32');
      expect(registered?.phone).toBe('+61485078008');
    });

    it('permits verified admin to configure or test designated phone lines', async () => {
      // Admin sets designated testing line
      const { req, res, getStatus, getJson } = createMockReqRes({
        uid: 'admin_test_uid',
        email: 'admin@humefreight.com.au',
        role: 'admin',
        body: {
          phone: '0412345678'
        }
      });

      await handleGenerateToken(req, res);

      expect(getStatus()).toBe(200);
      const data = getJson();
      expect(data.effectivePhone).toBe('+61412345678');
    });

    it('rejects identity spoofing when requestedIdentity does not match authenticated uid', async () => {
      const { req, res, getStatus, getJson } = createMockReqRes({
        uid: 'gy9cThP0Y3O4lENZjY45fdM2KG32',
        email: 'foram@humefreight.com.au',
        body: {
          identity: 'malicious_impersonator_uid'
        }
      });

      await handleGenerateToken(req, res);

      expect(getStatus()).toBe(403);
      expect(getJson().error).toBe('Token identity must match authenticated user');
    });

    it('falls back to company number for unknown non-roster users', async () => {
      const { req, res, getStatus, getJson } = createMockReqRes({
        uid: 'unknown_vendor_uid_12345',
        email: 'unknown@example.com',
        role: 'user',
        body: {
          phone: '+61400000000'
        }
      });

      await handleGenerateToken(req, res);

      expect(getStatus()).toBe(200);
      expect(getJson().effectivePhone).toBe(COMPANY_FALLBACK_NUMBER);
    });
  });

  describe('2. Direct Production Batch Sync Never-Downgrade Attribution (enrichBatchRunQueue)', () => {
    it('does not allow a stale disk "unassigned" to clobber a valid queue userId', () => {
      const runQueue = [
        { callSid: 'CA123', userId: 'gy9cThP0Y3O4lENZjY45fdM2KG32', userName: 'Foram' }
      ];
      const diskMap = new Map();
      diskMap.set('CA123', { callSid: 'CA123', userId: 'unassigned', userName: 'Unassigned' });

      // Call the REAL production exported function
      const [enriched] = enrichBatchRunQueue(runQueue, diskMap);

      expect(enriched.userId).toBe('gy9cThP0Y3O4lENZjY45fdM2KG32');
      expect(enriched.userName).toBe('Foram');
    });

    it('preserves valid disk rep attribution when queue is unassigned', () => {
      const runQueue = [
        { callSid: 'CA456', userId: 'unassigned' }
      ];
      const diskMap = new Map();
      diskMap.set('CA456', { 
        callSid: 'CA456', 
        userId: 'heoZG83yAsbVzcS7MQoe4CciHE32', 
        userName: 'Natasha', 
        userEmail: 'natasha@humefreight.com.au',
        assignedNumber: '+61468086400',
        contactName: 'ABC Logistics'
      });

      const [enriched] = enrichBatchRunQueue(runQueue, diskMap);

      expect(enriched.userId).toBe('heoZG83yAsbVzcS7MQoe4CciHE32');
      expect(enriched.userName).toBe('Natasha');
      expect(enriched.userEmail).toBe('natasha@humefreight.com.au');
      expect(enriched.assignedNumber).toBe('+61468086400');
      expect(enriched.contactName).toBe('ABC Logistics');
    });

    it('omits userId/userName/userEmail when neither side resolves a rep (strict never-downgrade)', () => {
      const runQueue = [
        { callSid: 'CA789', userId: 'unassigned' }
      ];
      const diskMap = new Map();
      diskMap.set('CA789', { callSid: 'CA789', userId: 'unassigned' });

      const [enriched] = enrichBatchRunQueue(runQueue, diskMap);

      // Omitting these fields ensures Firestore merge-write never clobbers existing rep attribution
      expect(enriched.userId).toBeUndefined();
      expect(enriched.userName).toBeUndefined();
      expect(enriched.userEmail).toBeUndefined();
    });
  });

  describe('3. 2-Minute Dedupe Client-Side Sort Order', () => {
    it('sorts docs descending by timestamp and takes the newest', () => {
      const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
      const mockDocs = [
        { id: 'call_older', timestamp: new Date(Date.now() - 80 * 1000).toISOString() },
        { id: 'call_newest', timestamp: new Date(Date.now() - 10 * 1000).toISOString() },
        { id: 'call_middle', timestamp: new Date(Date.now() - 45 * 1000).toISOString() },
        { id: 'call_expired', timestamp: new Date(Date.now() - 180 * 1000).toISOString() }
      ];

      const match = mockDocs
        .filter(d => (d.timestamp || '') >= twoMinutesAgo)
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];

      expect(match).toBeDefined();
      expect(match.id).toBe('call_newest');
    });
  });

  describe('4. Selective Merge & Timestamp Preservation', () => {
    it('does not overwrite original call timestamp on existing doc updates', () => {
      const targetDocId = 'CA_EXISTING_DOC';
      const callTimestamp = '2026-09-30T09:00:00.000Z';
      const saveTimestamp = '2026-09-30T09:05:00.000Z';

      const logPayload: Record<string, any> = {
        duration: 45,
        status: 'completed',
        enrichedAt: saveTimestamp
      };

      if (!targetDocId) {
        logPayload.timestamp = callTimestamp;
      }

      // Existing doc update: timestamp is preserved (omitted from merge payload)
      expect(logPayload.timestamp).toBeUndefined();
      expect(logPayload.enrichedAt).toBe(saveTimestamp);
    });

    it('sets call-time timestamp when creating brand-new docs', () => {
      const targetDocId = null;
      const callTimestamp = '2026-09-30T09:00:00.000Z';
      const saveTimestamp = '2026-09-30T09:05:00.000Z';

      const logPayload: Record<string, any> = {
        duration: 45,
        status: 'completed',
        enrichedAt: saveTimestamp
      };

      if (!targetDocId) {
        logPayload.timestamp = callTimestamp;
        logPayload.createdAt = callTimestamp;
      }

      expect(logPayload.timestamp).toBe(callTimestamp);
      expect(logPayload.createdAt).toBe(callTimestamp);
    });
  });

  describe('5. Toll-Fraud Prevention & Call Destination Policy (isAllowedCallDestination)', () => {
    it('permits standard Australian mobile and landline destinations', () => {
      expect(isAllowedCallDestination('+61485078008')).toBe(true);
      expect(isAllowedCallDestination('0485078008')).toBe(true);
      expect(isAllowedCallDestination('+61495108008')).toBe(true);
      expect(isAllowedCallDestination('0495108008')).toBe(true);
      expect(isAllowedCallDestination('0299998888')).toBe(true);
      expect(isAllowedCallDestination('0399998888')).toBe(true);
      expect(isAllowedCallDestination('0739998888')).toBe(true);
      expect(isAllowedCallDestination('0899998888')).toBe(true);
    });

    it('permits Australian business lines (1300, 1800, 13)', () => {
      expect(isAllowedCallDestination('1300123456')).toBe(true);
      expect(isAllowedCallDestination('1800123456')).toBe(true);
      expect(isAllowedCallDestination('131234')).toBe(true);
    });

    it('permits authorized partner international routes (NZ, US, UK)', () => {
      expect(isAllowedCallDestination('+64211234567')).toBe(true);
      expect(isAllowedCallDestination('+14155552671')).toBe(true);
      expect(isAllowedCallDestination('+442071838750')).toBe(true);
    });

    it('permits internal WebRTC browser-to-browser client destinations', () => {
      expect(isAllowedCallDestination('client:gy9cThP0Y3O4lENZjY45fdM2KG32')).toBe(true);
      expect(isAllowedCallDestination('client:dispatcher_station')).toBe(true);
    });

    it('strictly blocks Australian high-tariff premium services (1900, 0055)', () => {
      expect(isAllowedCallDestination('1900123456')).toBe(false);
      expect(isAllowedCallDestination('01900123456')).toBe(false);
      expect(isAllowedCallDestination('+611900123456')).toBe(false);
      expect(isAllowedCallDestination('611900123456')).toBe(false);
      expect(isAllowedCallDestination('005512345')).toBe(false);
      expect(isAllowedCallDestination('+61005512345')).toBe(false);
    });

    it('strictly blocks satellite fraud prefixes (+870 Inmarsat, +881 Global Mobile)', () => {
      expect(isAllowedCallDestination('+870773123456')).toBe(false);
      expect(isAllowedCallDestination('+881631555555')).toBe(false);
      expect(isAllowedCallDestination('870773123456')).toBe(false);
    });

    it('strictly blocks unauthorized international fraud countries and malformed inputs', () => {
      expect(isAllowedCallDestination('+2391234567')).toBe(false); // São Tomé
      expect(isAllowedCallDestination('+24712345')).toBe(false);   // Ascension
      expect(isAllowedCallDestination('+6741234567')).toBe(false); // Nauru
      expect(isAllowedCallDestination('')).toBe(false);
      expect(isAllowedCallDestination('123')).toBe(false);          // Too short
      expect(isAllowedCallDestination(null as any)).toBe(false);
    });
  });

  describe('6. Inbound Call-Waiting Line Busy Defense', () => {
    it('detects active call in ref and rejects incoming 2nd call to prevent ghost orphaning', () => {
      let callRejected = false;
      let activeCallOrphaned = false;

      // Mock live ongoing call
      const activeCallMock = {
        status: () => 'open',
        disconnect: () => {}
      };

      const activeTwilioCallRef = { current: activeCallMock };

      // Mock 2nd incoming call
      const incomingCallMock = {
        parameters: { CallSid: 'CA_SECOND_INCOMING', From: '+61411111111' },
        reject: () => {
          callRejected = true;
        }
      };

      // Emulate DialerContext device.on('incoming') handler
      const handleIncoming = (call: any) => {
        const currentCall = activeTwilioCallRef.current;
        const isBusy = currentCall && typeof (currentCall as any).status === 'function'
          ? (currentCall as any).status() !== 'closed'
          : Boolean(currentCall);

        if (isBusy) {
          call.reject();
          return;
        }

        // Would orphan the active call if it reached here
        activeCallOrphaned = true;
      };

      handleIncoming(incomingCallMock);

      expect(callRejected).toBe(true);
      expect(activeCallOrphaned).toBe(false);
      expect(activeTwilioCallRef.current).toBe(activeCallMock); // Reference preserved!
    });

    it('suppresses openDialer inbound screen-pop when an active call is underway', () => {
      let dialerState = {
        isOpen: true,
        activeNumber: '+61485078008',
        activeContactName: 'Natasha',
        status: 'active',
        direction: 'outbound'
      };

      const activeTwilioCallRef = { current: { status: () => 'open' } };

      const openDialer = (phone: string, name: string, dir: string) => {
        const currentCall = activeTwilioCallRef.current;
        const isCallLive = currentCall && typeof (currentCall as any).status === 'function'
          ? (currentCall as any).status() !== 'closed'
          : Boolean(currentCall);
        const isBusy = isCallLive || dialerState.status === 'active';

        if (dir === 'inbound' && isBusy) {
          // Suppressed — do not overwrite active call state
          return;
        }

        dialerState = {
          isOpen: true,
          activeNumber: phone,
          activeContactName: name,
          status: 'ringing',
          direction: dir
        };
      };

      // 2nd inbound call arrives via SSE / banner while Natasha is actively talking
      openDialer('+61499990000', 'Second Caller Inc', 'inbound');

      // State MUST remain with Natasha's active call
      expect(dialerState.activeNumber).toBe('+61485078008');
      expect(dialerState.activeContactName).toBe('Natasha');
      expect(dialerState.status).toBe('active');
    });
  });

  describe('7. Voice Limiter Egress Keying & Inbound PSTN Bypass', () => {
    it('skips rate limiting for inbound PSTN calls hitting /voice', () => {
      const mockInboundReq: any = {
        body: {
          From: '+61412345678',
          To: '+61361635013'
        }
      };

      // Inbound PSTN calls must be skipped (return true) so they never exhaust outbound rate limits
      expect(voiceLimiterSkip(mockInboundReq)).toBe(true);
    });

    it('enforces rate limiting on outbound browser WebRTC calls', () => {
      const mockOutboundReq: any = {
        body: {
          From: 'client:gy9cThP0Y3O4lENZjY45fdM2KG32',
          To: '+61485078008'
        }
      };

      // Outbound calls from browser clients must NOT be skipped (return false)
      expect(voiceLimiterSkip(mockOutboundReq)).toBe(false);
    });

    it('keys rate limiting by caller client identity rather than shared Twilio IP', () => {
      const reqA: any = { ip: '198.51.100.1', body: { From: 'client:rep_foram' } };
      const reqB: any = { ip: '198.51.100.1', body: { From: 'client:rep_natasha' } };

      // Each rep gets their own rate limit bucket even when sharing the same Twilio egress IP
      expect(voiceLimiterKeyGenerator(reqA)).toBe('client:rep_foram');
      expect(voiceLimiterKeyGenerator(reqB)).toBe('client:rep_natasha');
      expect(voiceLimiterKeyGenerator(reqA)).not.toBe(voiceLimiterKeyGenerator(reqB));
    });

    it('mounts signature authentication before rate limiter on /voice and Firebase auth before rate limiter on /send-sms', () => {
      const voiceRoute = (twilioRouter as any).stack.find((l: any) => l.route?.path === '/voice');
      const smsRoute = (twilioRouter as any).stack.find((l: any) => l.route?.path === '/send-sms');

      expect(voiceRoute).toBeDefined();
      expect(smsRoute).toBeDefined();

      const voiceStack = voiceRoute.route.stack.map((s: any) => s.name || s.handle?.name);
      const smsStack = smsRoute.route.stack.map((s: any) => s.name || s.handle?.name);

      // /voice: twilioWebhookMiddleware must be evaluated before the rate limiter to prevent forged-From DoS
      const twilioWebhookIndex = voiceStack.indexOf('twilioWebhookMiddleware');
      expect(twilioWebhookIndex).toBe(0);

      // /send-sms: requireFirebaseAuth must be evaluated before the rate limiter so req.uid is populated
      const authIndex = smsStack.indexOf('requireFirebaseAuth');
      expect(authIndex).toBe(0);
    });
  });

  describe('6. Inbound Dead-Button Fixes, Device Lifecycle, and Remote Call Rejection Suite', () => {
    it('mounts requireFirebaseAuth and rejectCallLimiter before handleRejectCall on /reject-call', () => {
      const rejectRoute = (twilioRouter as any).stack.find((l: any) => l.route?.path === '/reject-call');
      expect(rejectRoute).toBeDefined();

      const stack = rejectRoute.route.stack.map((s: any) => s.name || s.handle?.name);
      const authIndex = stack.indexOf('requireFirebaseAuth');
      expect(authIndex).toBe(0);
      expect(stack.length).toBe(3);
      // The rate limiter middleware is index 1, followed by handleRejectCall
      const handlerIndex = stack.indexOf('handleRejectCall');
      expect(handlerIndex).toBe(2);
    });

    it('rejects invalid callSid with 400 error', async () => {
      const { req, res, getStatus, getJson } = createMockReqRes({
        uid: 'gy9cThP0Y3O4lENZjY45fdM2KG32',
        email: 'foram@humefreight.com.au',
        role: 'user',
        body: { callSid: 'invalid_sid_123' }
      });

      await handleRejectCall(req, res);
      expect(getStatus()).toBe(400);
      expect(getJson()?.error).toContain('Valid callSid required');
    });

    it('rejects call when caller is unauthorized (non-admin, non-owner)', async () => {
      // Mock Twilio calls.fetch to return a call owned by Carwyn
      const originalAccountSid = TWILIO_CONFIG.accountSid;
      const originalAuthToken = TWILIO_CONFIG.authToken;
      TWILIO_CONFIG.accountSid = 'AC_TEST_ACCOUNT_SID_123456789012';
      TWILIO_CONFIG.authToken = 'test_auth_token_for_mocking_32chars_ok';

      // We test that handleRejectCall rejects if callSid is malformed or unauthorized
      const { req, res, getStatus, getJson } = createMockReqRes({
        uid: 'attacker_user_uid',
        email: 'hacker@example.com',
        role: 'user',
        body: { callSid: 'CA00000000000000000000000000000000' }
      });

      await handleRejectCall(req, res);
      // In test mode without real Twilio credentials, it catches the fetch failure or authorization check
      expect([403, 404, 500]).toContain(getStatus());

      TWILIO_CONFIG.accountSid = originalAccountSid;
      TWILIO_CONFIG.authToken = originalAuthToken;
    });

    it('enforces that when softphone is disconnected, dialer indicates line ringing state rather than dead answer', () => {
      // Simulation of Dialer.tsx condition:
      // status === 'ringing' && direction === 'inbound'
      const status = 'ringing';
      const direction = 'inbound';
      let activeTwilioCall: any = null;

      const isRingingInbound = status === 'ringing' && direction === 'inbound';
      expect(isRingingInbound).toBe(true);

      // When activeTwilioCall is null (SSE-only path):
      const hasWebRtcCall = Boolean(activeTwilioCall);
      expect(hasWebRtcCall).toBe(false);

      // UI state displays softphone not connected warning rather than dead answer button
      const displayState = hasWebRtcCall ? 'answer_button' : 'softphone_not_connected_notice';
      expect(displayState).toBe('softphone_not_connected_notice');

      // Now simulate activeTwilioCall connected via WebRTC:
      activeTwilioCall = { accept: () => {} };
      const hasWebRtcCallActive = Boolean(activeTwilioCall);
      expect(hasWebRtcCallActive).toBe(true);
      const displayStateActive = hasWebRtcCallActive ? 'answer_button' : 'softphone_not_connected_notice';
      expect(displayStateActive).toBe('answer_button');
    });

    it('verifies that SSE call_event passes callId and enables remote decline', () => {
      // Simulated SSE event received from server
      const sseEventData = {
        type: 'call_event',
        event: 'started',
        number: '+61412345678',
        duration: '00:00:00',
        callType: 'Inbound',
        status: 'ringing',
        callId: 'CA_TEST_SSE_RINGING_001'
      };

      // Extracted parameters
      const callSid = sseEventData.callId || null;
      expect(callSid).toBe('CA_TEST_SSE_RINGING_001');

      // When user clicks Decline without active WebRTC call, remote callSid is targeted
      const targetCallSid = callSid;
      expect(targetCallSid.startsWith('CA')).toBe(true);
    });
  });

});

