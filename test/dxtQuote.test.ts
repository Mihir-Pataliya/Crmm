import { describe, it, expect } from 'vitest';
import { buildDxtPayload } from '../server/integrations/dxtQuote.js';
import { normalizeItemForApex } from '../server/integrations/apexQuote.js';

describe('DXT Freight Integration', () => {
  describe('buildDxtPayload (API payload builder)', () => {
    it('sets Weight to Total Weight(kgs) (Qty * per-item weight) matching DXT TransVirtual portal specification', () => {
      const row = {
        Pickup_Suburb: 'ST MARYS',
        Pickup_State: 'NSW',
        Pickup_Postcode: '2760',
        Delivery_Suburb: 'ALSTONVILLE',
        Delivery_State: 'NSW',
        Delivery_Postcode: '2477',
        _items: [
          { Qty: 3, Description: 'Pallet', Weight: 420, Length: 116, Width: 116, Height: 100 }
        ]
      };

      const payload = buildDxtPayload(row, 'Hume Freight');
      expect(payload.Rows[0].QtyDecimal).toBe(3);
      expect(payload.Rows[0].Weight).toBe(1260); // 3 * 420 kg
      expect(payload.Rows[0].Length).toBe(116);
      expect(payload.Rows[0].Width).toBe(116);
      expect(payload.Rows[0].Height).toBe(100);
    });

    it('handles tailgate and residential additional services', () => {
      const row = {
        Pickup_Suburb: 'ST MARYS',
        Pickup_State: 'NSW',
        Pickup_Postcode: '2760',
        Pickup_Loading: 'Tailgate',
        Delivery_Suburb: 'ALSTONVILLE',
        Delivery_State: 'NSW',
        Delivery_Postcode: '2477',
        Delivery_Address_Type: 'Residential',
        _items: [
          { Qty: 1, Description: 'Pallet', Weight: 100, Length: 120, Width: 120, Height: 120 }
        ]
      };

      const payload = buildDxtPayload(row, 'Hume Freight');
      expect(payload.ReceiverIsResidential).toBe('Y');
      expect(payload.AdditionalServiceList).toContain('TAILGATE REQUIRED');
    });
  });

  describe('normalizeItemForApex (Portal payload builder)', () => {
    it('formats dimensions in METERS and Weight as Total Weight(kgs) for DXT Freight matching TransVirtual portal grid', () => {
      const item = {
        Qty: 3,
        Type: 'Pallet',
        Weight: 420,
        Length: 116,
        Width: 116,
        Height: 100
      };

      const normalized = normalizeItemForApex(item, 'DXT Freight');
      expect(normalized.Qty).toBe('3');
      expect(normalized.Weight).toBe('1260'); // 3 * 420 kg
      expect(normalized.Length).toBe('1.160');
      expect(normalized.Width).toBe('1.160');
      expect(normalized.Height).toBe('1.000');
    });
  });
});
