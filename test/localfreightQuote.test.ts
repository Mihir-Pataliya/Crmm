import { describe, it, expect } from 'vitest';
import { normalizeItemForApex, ApexClient } from '../server/integrations/apexQuote.js';

describe('Localfreight Integration', () => {
  describe('normalizeItemForApex for Localfreight', () => {
    it('formats dimensions in METERS matching TransVirtual portal grid Length(m), Width(m), Height(m)', () => {
      const item = {
        Qty: 1,
        Type: 'Pallet',
        Weight: 350,
        Length: 120,
        Width: 100,
        Height: 140
      };

      const normalized = normalizeItemForApex(item, 'Localfreight');
      expect(normalized.Qty).toBe('1');
      expect(normalized.Weight).toBe('350');
      expect(normalized.Length).toBe('1.200');
      expect(normalized.Width).toBe('1.000');
      expect(normalized.Height).toBe('1.400');
    });

    it('sets Weight to Total Weight(kgs) (Qty * per-item weight) matching TransVirtual portal grid', () => {
      const item = {
        Qty: 3,
        Type: 'Pallet',
        Weight: 420,
        Length: 116,
        Width: 116,
        Height: 100
      };

      const normalized = normalizeItemForApex(item, 'Localfreight');
      expect(normalized.Qty).toBe('3');
      expect(normalized.Weight).toBe('1260');
      expect(normalized.Length).toBe('1.160');
      expect(normalized.Width).toBe('1.160');
      expect(normalized.Height).toBe('1.000');
    });

    it('preserves decimals already given in meters', () => {
      const item = {
        Qty: 2,
        Type: 'Skid',
        Weight: 150,
        Length: 1.2,
        Width: 0.8,
        Height: 0.9
      };

      const normalized = normalizeItemForApex(item, 'Localfreight');
      expect(normalized.Qty).toBe('2');
      expect(normalized.Weight).toBe('300');
      expect(normalized.Length).toBe('1.200');
      expect(normalized.Width).toBe('0.800');
      expect(normalized.Height).toBe('0.900');
    });
  });

  describe('Localfreight Accessorials Plan', () => {
    const client = new ApexClient({
      carrierLabel: 'Localfreight',
      username: 'test@local',
      password: 'testpassword'
    });

    it('configures client with carrierLabel Localfreight', () => {
      expect(client.carrierLabel).toBe('Localfreight');
    });
  });
});
