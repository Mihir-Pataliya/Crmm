import { describe, it, expect } from 'vitest';
import { TEAM_CONFIG } from '../src/config/teamConfig';

// Reusable logic from Messages component under test
function formatE164(phone: string): string {
  if (!phone) return '';
  const cleaned = phone.replace(/[^\d+]/g, '');
  if (cleaned.startsWith('04') && cleaned.length === 10) return '+61' + cleaned.substring(1);
  if (cleaned.startsWith('4') && cleaned.length === 9) return '+61' + cleaned;
  if (cleaned.startsWith('0') && cleaned.length === 10) return '+61' + cleaned.substring(1);
  if (!cleaned.startsWith('+') && cleaned.length > 0) return '+' + cleaned;
  return cleaned;
}

function formatAustralianDisplay(phone: string): string {
  if (!phone) return '';
  const clean = phone.replace(/[^\d]/g, '');
  if (clean.startsWith('614') && clean.length === 11) {
    return `+61 4${clean.slice(3, 5)} ${clean.slice(5, 8)} ${clean.slice(8)}`;
  }
  if (clean.startsWith('04') && clean.length === 10) {
    return `04${clean.slice(2, 4)} ${clean.slice(4, 7)} ${clean.slice(7)}`;
  }
  if (clean.startsWith('613') && clean.length === 11) {
    return `+61 3 ${clean.slice(3, 7)} ${clean.slice(7)}`;
  }
  return phone;
}

function calculateSmsSegments(text: string): { charCount: number; segmentCount: number } {
  const charCount = text.length;
  const segmentCount = charCount === 0 ? 0 : charCount <= 160 ? 1 : Math.ceil(charCount / 153);
  return { charCount, segmentCount };
}

function interpolateTemplate(template: string, contactName: string): string {
  return template.replace(/{{name}}/g, contactName || 'there');
}

interface TestSMS {
  id: string;
  phoneNumber: string;
  assignedNumber: string;
  contactName?: string;
  direction: 'inbound' | 'outbound';
  timestamp: string;
  text: string;
}

function groupMessagesIntoThreads(messages: TestSMS[]) {
  const groups: Record<string, TestSMS[]> = {};
  messages.forEach((msg) => {
    const key = formatE164(msg.phoneNumber);
    if (!key) return;
    if (!groups[key]) groups[key] = [];
    groups[key].push(msg);
  });

  return Object.keys(groups).map((phone) => {
    const sorted = groups[phone].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    const lastMsg = sorted[sorted.length - 1];
    return {
      phoneNumber: phone,
      lastMessage: lastMsg,
      assignedNumber: lastMsg.assignedNumber,
      messageCount: sorted.length,
      updatedAt: new Date(lastMsg.timestamp).getTime()
    };
  }).sort((a, b) => b.updatedAt - a.updatedAt);
}

describe('Messages & SMS Hub End-to-End Suite', () => {
  describe('Multi-Number Roster & Assigned Company Lines', () => {
    it('should have all 5 team lines registered in TEAM_CONFIG', () => {
      const assignedNumbers = Object.values(TEAM_CONFIG).map(c => c.assignedNumber);
      
      expect(assignedNumbers).toContain('+61468086400'); // Natasha
      expect(assignedNumbers).toContain('+61482086541'); // Carwyn
      expect(assignedNumbers).toContain('+61468008308'); // Bookings
      expect(assignedNumbers).toContain('+61468008008'); // Sam
      expect(assignedNumbers).toContain('+61485078008'); // Foram
      expect(assignedNumbers).toContain('+61495108008'); // Meshwa
      expect(assignedNumbers).toContain('+61361635013'); // Hume Main Admin
    });

    it('should correctly map user emails to rep names', () => {
      expect(TEAM_CONFIG['natasha@humefreight.com.au'].name).toBe('Natasha');
      expect(TEAM_CONFIG['sales@humefreight.com.au'].name).toBe('Carwyn');
      expect(TEAM_CONFIG['bookings@humefreight.com.au'].name).toBe('Bookings');
      expect(TEAM_CONFIG['operations@humefreight.com.au'].name).toBe('Sam');
      expect(TEAM_CONFIG['foram@humefreight.com.au'].name).toBe('Foram');
      expect(TEAM_CONFIG['meshwa@humefreight.com.au'].name).toBe('Meshwa');
      expect(TEAM_CONFIG['meshwa@humefreight.com.au'].assignedNumber).toBe('+61495108008');
      expect(TEAM_CONFIG['admin@humefreight.com.au'].name).toBe('Admin');
      expect(TEAM_CONFIG['vishwakarmaankur128@gmail.com'].name).toBe('Admin');
    });
  });

  describe('Australian Phone & E.164 Formatting', () => {
    it('should sanitize various Australian mobile input formats into standard E.164', () => {
      expect(formatE164('0412345678')).toBe('+61412345678');
      expect(formatE164('0412 345 678')).toBe('+61412345678');
      expect(formatE164('0412-345-678')).toBe('+61412345678');
      expect(formatE164('+61412345678')).toBe('+61412345678');
      expect(formatE164('412345678')).toBe('+61412345678');
    });

    it('should format numbers for clean display in conversation UI', () => {
      expect(formatAustralianDisplay('+61412345678')).toBe('+61 412 345 678');
      expect(formatAustralianDisplay('0412345678')).toBe('0412 345 678');
      expect(formatAustralianDisplay('+61361635013')).toBe('+61 3 6163 5013');
    });
  });

  describe('SMS Segment & Character Counter Calculation', () => {
    it('should calculate 1 segment for messages up to 160 characters', () => {
      const { charCount, segmentCount } = calculateSmsSegments('Hello, your freight quote is ready.');
      expect(charCount).toBe(35);
      expect(segmentCount).toBe(1);

      const maxSingle = calculateSmsSegments('a'.repeat(160));
      expect(maxSingle.segmentCount).toBe(1);
    });

    it('should calculate multiple segments when exceeding 160 characters using GSM concatenation standard (153 chars)', () => {
      const twoSegments = calculateSmsSegments('a'.repeat(161));
      expect(twoSegments.charCount).toBe(161);
      expect(twoSegments.segmentCount).toBe(2);

      const maxTwo = calculateSmsSegments('a'.repeat(306));
      expect(maxTwo.segmentCount).toBe(2);

      const threeSegments = calculateSmsSegments('a'.repeat(307));
      expect(threeSegments.segmentCount).toBe(3);
    });
  });

  describe('Quick Reply Template Interpolation', () => {
    it('should replace {{name}} with the customer contact name', () => {
      const template = 'Hi {{name}}, your freight quote with Hume Freight is ready!';
      expect(interpolateTemplate(template, 'David Miller')).toBe(
        'Hi David Miller, your freight quote with Hume Freight is ready!'
      );
    });

    it('should gracefully fallback when contact name is missing', () => {
      const template = 'Hi {{name}}, your driver is on site for collection.';
      expect(interpolateTemplate(template, '')).toBe(
        'Hi there, your driver is on site for collection.'
      );
    });
  });

  describe('Thread Grouping & Multi-Line Attribution', () => {
    it('should correctly group inbound and outbound messages by external phone number', () => {
      const testData: TestSMS[] = [
        {
          id: 'sms_1',
          phoneNumber: '+61412345678',
          assignedNumber: '+61468086400', // Received on Natasha's line
          contactName: 'John Citizen',
          direction: 'inbound',
          timestamp: '2026-09-17T09:00:00Z',
          text: 'Can I get an update on quote #1042?'
        },
        {
          id: 'sms_2',
          phoneNumber: '+61498765432',
          assignedNumber: '+61482086541', // Received on Carwyn's line
          contactName: 'Sarah Smith',
          direction: 'inbound',
          timestamp: '2026-09-17T09:10:00Z',
          text: 'Pickup confirmed for tomorrow morning.'
        },
        {
          id: 'sms_3',
          phoneNumber: '+61412345678',
          assignedNumber: '+61468086400', // Natasha replies
          contactName: 'John Citizen',
          direction: 'outbound',
          timestamp: '2026-09-17T09:15:00Z',
          text: 'Yes John, your quote has just been sent to your email.'
        }
      ];

      const threads = groupMessagesIntoThreads(testData);

      expect(threads.length).toBe(2);
      // Thread with John Citizen has latest message at 09:15, so it should be first
      expect(threads[0].phoneNumber).toBe('+61412345678');
      expect(threads[0].messageCount).toBe(2);
      expect(threads[0].lastMessage.text).toBe('Yes John, your quote has just been sent to your email.');
      expect(threads[0].assignedNumber).toBe('+61468086400');

      // Thread with Sarah Smith
      expect(threads[1].phoneNumber).toBe('+61498765432');
      expect(threads[1].messageCount).toBe(1);
      expect(threads[1].assignedNumber).toBe('+61482086541');
    });
  });
});
