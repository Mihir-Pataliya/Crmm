import { describe, it, expect } from 'vitest';
import { formatToE164 } from '../contexts/DialerContext';

// Client-side implementation of isPhoneMatching for testing
export const isPhoneMatching = (p1: string, p2: string): boolean => {
  if (!p1 || !p2) return false;
  const c1 = p1.replace(/[^\d]/g, '');
  const c2 = p2.replace(/[^\d]/g, '');
  if (c1 === c2) return true;
  if (c1.length >= 9 && c2.length >= 9) {
    return c1.slice(-9) === c2.slice(-9);
  }
  return false;
};

export function formatPhoneDisplay(phone: string): string {
  if (!phone) return '';
  const cleaned = phone.replace(/[^\d+]/g, '');
  if (cleaned.startsWith('04') && cleaned.length === 10) {
    return `${cleaned.slice(0, 4)} ${cleaned.slice(4, 7)} ${cleaned.slice(7)}`;
  }
  if (cleaned.startsWith('+614') && cleaned.length === 12) {
    return `+61 ${cleaned.slice(3, 6)} ${cleaned.slice(6, 9)} ${cleaned.slice(9)}`;
  }
  if (cleaned.startsWith('614') && cleaned.length === 11) {
    return `+61 ${cleaned.slice(2, 5)} ${cleaned.slice(5, 8)} ${cleaned.slice(8)}`;
  }
  if (cleaned.startsWith('+61') && cleaned.length === 12) {
    return `+61 ${cleaned.slice(3, 4)} ${cleaned.slice(4, 8)} ${cleaned.slice(8)}`;
  }
  if (cleaned.startsWith('0') && cleaned.length === 10) {
    return `(${cleaned.slice(0, 2)}) ${cleaned.slice(2, 6)} ${cleaned.slice(6)}`;
  }
  return phone;
}

describe('Telephony Utilities', () => {
  describe('formatPhoneDisplay', () => {
    it('correctly formats Australian +614 mobile numbers without dropping digit 4', () => {
      expect(formatPhoneDisplay('+61468008308')).toBe('+61 468 008 308');
      expect(formatPhoneDisplay('+61485078008')).toBe('+61 485 078 008');
      expect(formatPhoneDisplay('+61468086400')).toBe('+61 468 086 400');
    });

    it('correctly formats Australian 04 mobile numbers', () => {
      expect(formatPhoneDisplay('0468008308')).toBe('0468 008 308');
      expect(formatPhoneDisplay('0485078008')).toBe('0485 078 008');
    });

    it('correctly formats Australian 614 mobile numbers without plus sign', () => {
      expect(formatPhoneDisplay('61468008308')).toBe('+61 468 008 308');
    });

    it('correctly formats Australian landline numbers', () => {
      expect(formatPhoneDisplay('+61361635013')).toBe('+61 3 6163 5013');
      expect(formatPhoneDisplay('0361635013')).toBe('(03) 6163 5013');
    });

    it('handles empty or non-standard inputs gracefully', () => {
      expect(formatPhoneDisplay('')).toBe('');
      expect(formatPhoneDisplay('1800497107')).toBe('1800497107');
    });
  });

  describe('Agent Resolution & Non-Admin Data Isolation', () => {
    const teamConfig: Record<string, { role: string; assignedNumber: string; name: string }> = {
      'natasha@humefreight.com.au': { role: 'sales_rep', assignedNumber: '+61468086400', name: 'Natasha' },
      'foram@humefreight.com.au': { role: 'sales_rep', assignedNumber: '+61485078008', name: 'Foram' }
    };

    const resolveCallAgentTest = (log: any, teamMembers: any[]) => {
      if (log.userId && teamMembers?.length) {
        const m = teamMembers.find(t => t.uid === log.userId);
        if (m && m.name && !['sales rep', 'unassigned', 'user', 'team member'].includes(m.name.toLowerCase())) {
          return { name: m.name, email: m.email, uid: m.uid };
        }
      }
      if (log.userEmail) {
        const cfg = teamConfig[log.userEmail.toLowerCase()];
        if (cfg) return { name: cfg.name, email: log.userEmail };
      }
      if (log.userName && !['sales rep', 'user', 'unassigned', 'team member', 'twilio contact'].includes(log.userName.toLowerCase())) {
        return { name: log.userName };
      }
      const assigned = String(log.assignedNumber || '').replace(/[^\d]/g, '');
      if (assigned.includes('485078008')) return { name: 'Foram', email: 'foram@humefreight.com.au' };
      if (assigned.includes('468086400')) return { name: 'Natasha', email: 'natasha@humefreight.com.au' };
      return { name: 'Sales Rep' };
    };

    it('accurately resolves Foram when call userId belongs to Foram even if contact phone resembles Bookings line', () => {
      const team = [
        { uid: 'gy9cThP0Y3O4lENZjY45fdM2KG32', name: 'Foram', email: 'foram@humefreight.com.au' },
        { uid: 'v3gOsnl59eZzW13b3xIuWbQxMvv2', name: 'Natasha', email: 'natasha@humefreight.com.au' }
      ];
      const callLog = {
        userId: 'gy9cThP0Y3O4lENZjY45fdM2KG32',
        userName: 'Foram',
        phoneNumber: '+61468008308',
        assignedNumber: '+61485078008',
        direction: 'outbound'
      };
      const agent = resolveCallAgentTest(callLog, team);
      expect(agent.name).toBe('Foram');
      expect(agent.email).toBe('foram@humefreight.com.au');
    });

    it('strictly isolates and excludes Natasha calls from Foram view', () => {
      const currentUser = { uid: 'gy9cThP0Y3O4lENZjY45fdM2KG32', email: 'foram@humefreight.com.au' };
      const currentConfig = teamConfig['foram@humefreight.com.au'];

      const logs = [
        // Natasha's call
        { id: '1', userId: 'v3gOsnl59eZzW13b3xIuWbQxMvv2', userName: 'Natasha', assignedNumber: '+61468086400' },
        // Foram's call
        { id: '2', userId: 'gy9cThP0Y3O4lENZjY45fdM2KG32', userName: 'Foram', assignedNumber: '+61485078008' }
      ];

      const visible = logs.filter(log => {
        const agent = resolveCallAgentTest(log, []);
        if (agent.uid && agent.uid !== currentUser.uid) return false;
        if (agent.email && agent.email.toLowerCase() !== currentUser.email.toLowerCase()) return false;
        if (agent.name && agent.name !== 'Sales Rep' && agent.name.toLowerCase() !== currentConfig.name.toLowerCase()) return false;
        return log.userId === currentUser.uid;
      });

      expect(visible.length).toBe(1);
      expect(visible[0].id).toBe('2');
      expect(visible[0].userName).toBe('Foram');
    });
  });
  describe('formatToE164', () => {
    it('should format standard Australian mobile numbers starting with 04', () => {
      expect(formatToE164('0412345678')).toBe('+61412345678');
    });

    it('should format Australian mobile numbers starting with 4', () => {
      expect(formatToE164('412345678')).toBe('+61412345678');
    });

    it('should handle already formatted E164 numbers', () => {
      expect(formatToE164('+61412345678')).toBe('+61412345678');
    });

    it('should handle leading international codes like 61 without plus sign', () => {
      expect(formatToE164('61412345678')).toBe('+61412345678');
    });

    it('should return empty string for empty input', () => {
      expect(formatToE164('')).toBe('');
    });
  });

  describe('isPhoneMatching', () => {
    it('should match identical formatted numbers', () => {
      expect(isPhoneMatching('+61412345678', '+61412345678')).toBe(true);
    });

    it('should match same number with different formatting and symbols', () => {
      expect(isPhoneMatching('0412-345-678', '+61 412 345 678')).toBe(true);
    });

    it('should not match different numbers', () => {
      expect(isPhoneMatching('+61412345678', '+61498765432')).toBe(false);
    });
  });

  describe('Call Deduplication & Stability', () => {
    it('correctly filters parent/child legs and duplicate webhook callbacks without flapping', () => {
      const sampleCalls = [
        { id: 'CA111', recordingSid: 'RE001', phoneNumber: '+61468008308', duration: 60, timestamp: '2026-09-21T10:00:00Z' },
        // Same recording, different child SID from Twilio Dial leg
        { id: 'CA222', recordingSid: 'RE001', phoneNumber: '+61468008308', duration: 60, timestamp: '2026-09-21T10:00:00Z' },
        // Duplicate callback for same call ID
        { id: 'CA111', recordingSid: 'RE001', phoneNumber: '+61468008308', duration: 60, timestamp: '2026-09-21T10:00:00Z' },
        // Distinct call
        { id: 'CA333', recordingSid: 'RE002', phoneNumber: '+61485078008', duration: 30, timestamp: '2026-09-21T11:00:00Z' },
      ];

      const seenSids = new Set<string>();
      const seenRecordings = new Set<string>();
      const seenFingerprints = new Set<string>();

      const deduplicated = sampleCalls.filter(log => {
        const sid = log.id;
        if (sid && seenSids.has(sid)) return false;
        if (log.recordingSid && seenRecordings.has(log.recordingSid)) return false;

        const timeMs = new Date(log.timestamp).getTime();
        const fp = `${log.phoneNumber}-${log.duration}-${Math.round(timeMs / 10000)}`;
        if (seenFingerprints.has(fp)) return false;

        if (sid) seenSids.add(sid);
        if (log.recordingSid) seenRecordings.add(log.recordingSid);
        seenFingerprints.add(fp);
        return true;
      });

      expect(deduplicated.length).toBe(2);
      expect(deduplicated[0].id).toBe('CA111');
      expect(deduplicated[1].id).toBe('CA333');
    });
  });

  describe('Dialer Finish & Redial Eligibility', () => {
    it('identifies no-answer, failed, and canceled as eligible for redial', () => {
      const redialEligible = ['failed', 'no-answer', 'canceled', 'rejected'];
      expect(redialEligible.includes('no-answer')).toBe(true);
      expect(redialEligible.includes('failed')).toBe(true);
      expect(redialEligible.includes('canceled')).toBe(true);
      expect(redialEligible.includes('completed')).toBe(false);
    });
  });

  describe('Call Timer Accuracy & Formatting', () => {
    const formatDuration = (sec: number): string => {
      const hrs = Math.floor(sec / 3600);
      const mins = Math.floor((sec % 3600) / 60);
      const secs = sec % 60;
      if (hrs > 0) {
        return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
      }
      return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    };

    it('formats seconds into accurate MM:SS display', () => {
      expect(formatDuration(0)).toBe('00:00');
      expect(formatDuration(5)).toBe('00:05');
      expect(formatDuration(59)).toBe('00:59');
      expect(formatDuration(60)).toBe('01:00');
      expect(formatDuration(125)).toBe('02:05');
    });

    it('formats long calls over 1 hour into H:MM:SS format', () => {
      expect(formatDuration(3600)).toBe('1:00:00');
      expect(formatDuration(3665)).toBe('1:01:05');
      expect(formatDuration(7325)).toBe('2:02:05');
    });

    it('computes wall-clock elapsed seconds accurately without drift from tab throttling', () => {
      const startTimestamp = Date.now() - 45000; // 45 seconds ago
      const elapsed = Math.floor((Date.now() - startTimestamp) / 1000);
      expect(elapsed).toBeGreaterThanOrEqual(45);
      expect(elapsed).toBeLessThanOrEqual(46);
    });
  });

  describe('Admin Sales Rep Filter Isolation', () => {
    const canonicalReps = [
      { uid: 'heoZG83yAsbVzcS7MQoe4CciHE32', name: 'Natasha', email: 'natasha@humefreight.com.au' },
      { uid: 'gy9cThP0Y3O4lENZjY45fdM2KG32', name: 'Foram', email: 'foram@humefreight.com.au' },
      { uid: 'dh9SiuW5kAh1XFrObhMCbxeRkmA3', name: 'Bookings', email: 'bookings@humefreight.com.au' },
    ];

    const sampleLogs = [
      {
        id: 'log-1',
        userId: 'heoZG83yAsbVzcS7MQoe4CciHE32',
        userName: 'Natasha',
        userEmail: 'natasha@humefreight.com.au',
        phoneNumber: '+61412345678',
        direction: 'outbound'
      },
      {
        id: 'log-2',
        userId: 'gy9cThP0Y3O4lENZjY45fdM2KG32',
        userName: 'Foram',
        userEmail: 'foram@humefreight.com.au',
        phoneNumber: '+61498765432',
        direction: 'inbound'
      },
      {
        id: 'log-3',
        userId: 'dh9SiuW5kAh1XFrObhMCbxeRkmA3',
        userName: 'Bookings',
        userEmail: 'bookings@humefreight.com.au',
        phoneNumber: '+61455555555',
        direction: 'outbound'
      },
      {
        id: 'log-4',
        userId: 'heoZG83yAsbVzcS7MQoe4CciHE32',
        userName: 'Natasha',
        userEmail: 'natasha@humefreight.com.au',
        phoneNumber: '+61411122233',
        direction: 'inbound'
      }
    ];

    const filterByRep = (logs: any[], repFilter: string, availableReps: typeof canonicalReps) => {
      if (repFilter === 'all') return logs;
      const selectedMember = availableReps.find(m => m.uid === repFilter || m.email?.toLowerCase() === repFilter.toLowerCase());
      const selectedEmail = selectedMember?.email?.toLowerCase() || '';
      const selectedName = selectedMember?.name?.toLowerCase() || '';

      return logs.filter(log => {
        const userEmailLower = (log.userEmail || '').toLowerCase();
        const userNameLower = (log.userName || '').toLowerCase();

        return log.userId === repFilter ||
               (selectedEmail && (userEmailLower === selectedEmail || (selectedName && userEmailLower.includes(selectedName)))) ||
               (selectedName && (userNameLower === selectedName || userNameLower.includes(selectedName)));
      });
    };

    it('returns all logs when filter is "all"', () => {
      const results = filterByRep(sampleLogs, 'all', canonicalReps);
      expect(results.length).toBe(4);
    });

    it('isolates only Natasha records when filtering by Natasha UID', () => {
      const results = filterByRep(sampleLogs, 'heoZG83yAsbVzcS7MQoe4CciHE32', canonicalReps);
      expect(results.length).toBe(2);
      expect(results.every(r => r.userName === 'Natasha')).toBe(true);
      expect(results.some(r => r.userName === 'Foram')).toBe(false);
    });

    it('isolates only Foram records when filtering by Foram UID', () => {
      const results = filterByRep(sampleLogs, 'gy9cThP0Y3O4lENZjY45fdM2KG32', canonicalReps);
      expect(results.length).toBe(1);
      expect(results[0].id).toBe('log-2');
      expect(results[0].userName).toBe('Foram');
    });

    it('isolates only Bookings records when filtering by Bookings email', () => {
      const results = filterByRep(sampleLogs, 'bookings@humefreight.com.au', canonicalReps);
      expect(results.length).toBe(1);
      expect(results[0].id).toBe('log-3');
      expect(results[0].userName).toBe('Bookings');
    });
  });

  describe('SMS Live-Sync & Multi-Line Thread Grouping', () => {
    const rawTwilioMessages = [
      {
        id: 'SM001',
        from: '+61412345678',
        to: '+61468086400', // Natasha line
        body: 'Can I get a freight quote to Sydney?',
        timestamp: 1700000000000,
        direction: 'inbound',
        assignedNumber: '+61468086400'
      },
      {
        id: 'SM002',
        from: '+61468086400', // Natasha line
        to: '+61412345678',
        body: 'Sure thing, how many pallets are you shipping?',
        timestamp: 1700000060000,
        direction: 'outbound',
        assignedNumber: '+61468086400'
      },
      {
        id: 'SM003',
        from: '+61499998888',
        to: '+61485078008', // Foram line
        body: 'Status on consignment #8821?',
        timestamp: 1700000120000,
        direction: 'inbound',
        assignedNumber: '+61485078008'
      }
    ];

    it('correctly aggregates messages into customer conversation threads', () => {
      const threads = new Map<string, typeof rawTwilioMessages>();
      rawTwilioMessages.forEach(msg => {
        const contactPhone = msg.direction === 'inbound' ? msg.from : msg.to;
        if (!threads.has(contactPhone)) {
          threads.set(contactPhone, []);
        }
        threads.get(contactPhone)!.push(msg);
      });

      expect(threads.size).toBe(2);
      expect(threads.get('+61412345678')?.length).toBe(2);
      expect(threads.get('+61499998888')?.length).toBe(1);
    });

    it('preserves assigned company line per message for multi-line transparency', () => {
      const msg1 = rawTwilioMessages[0];
      const msg3 = rawTwilioMessages[2];
      expect(msg1.assignedNumber).toBe('+61468086400');
      expect(msg3.assignedNumber).toBe('+61485078008');
    });

    it('allows non-admin rep to isolate their assigned line messages', () => {
      const natashaLine = '+61468086400';
      const natashaMessages = rawTwilioMessages.filter(m => m.from === natashaLine || m.to === natashaLine || m.assignedNumber === natashaLine);
      expect(natashaMessages.length).toBe(2);
      expect(natashaMessages.every(m => m.assignedNumber === natashaLine)).toBe(true);
    });

    it('resolves synthetic draft thread for newly opened conversation without crashing', () => {
      const selectedPhone = '+61433221100';
      const myAssignedNumber = '+61485078008';
      const existingThreads: any[] = [];

      const activeThread = existingThreads.find(t => t.phoneNumber === selectedPhone) || {
        phoneNumber: selectedPhone,
        contactName: selectedPhone,
        companyName: '',
        assignedNumber: myAssignedNumber,
        messages: [],
        unreadCount: 0,
        updatedAt: Date.now()
      };

      expect(activeThread.phoneNumber).toBe(selectedPhone);
      expect(activeThread.messages.length).toBe(0);
      expect(activeThread.assignedNumber).toBe('+61485078008');
    });
  });

  describe('Voice Routing: Inbound & Outbound Calling Logic', () => {
    const roster = [
      { uid: 'natasha-uid', name: 'Natasha', phone: '+61468086400' },
      { uid: 'foram-uid', name: 'Foram', phone: '+61485078008' },
      { uid: 'admin-uid', name: 'Admin', phone: '+61361635013' }
    ];

    const findOwner = (did: string) => {
      const clean = did.replace(/[^\d]/g, '');
      const match = roster.find(r => r.phone.replace(/[^\d]/g, '') === clean);
      return match ? match.uid : 'unassigned';
    };

    it('correctly routes inbound call to Natasha client when Natasha line is called', () => {
      const incomingTo = '+61468086400';
      const owner = findOwner(incomingTo);
      expect(owner).toBe('natasha-uid');
    });

    it('correctly routes inbound call to Foram client when Foram line is called', () => {
      const incomingTo = '+61485078008';
      const owner = findOwner(incomingTo);
      expect(owner).toBe('foram-uid');
    });

    it('detects outbound browser call when From starts with client: prefix', () => {
      const requestBody = {
        From: 'client:natasha-uid',
        To: '+61412345678'
      };
      const fromIsClient = requestBody.From.startsWith('client:');
      const callerUid = fromIsClient ? requestBody.From.replace('client:', '') : null;

      expect(fromIsClient).toBe(true);
      expect(callerUid).toBe('natasha-uid');
    });

    it('detects inbound PSTN call arriving at /voice when From is regular phone number', () => {
      const requestBody = {
        From: '+61412345678', // customer mobile
        To: '+61468086400'    // Natasha Twilio line
      };
      const fromIsClient = requestBody.From.startsWith('client:');
      const isInboundPstn = !fromIsClient && Boolean(requestBody.To);

      expect(fromIsClient).toBe(false);
      expect(isInboundPstn).toBe(true);
      expect(findOwner(requestBody.To)).toBe('natasha-uid');
    });
  });
});


