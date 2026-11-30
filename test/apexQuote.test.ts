import { describe, it, expect } from 'vitest';
import { normalizeItemForApex, buildAccessorialPlan } from '../server/integrations/apexQuote.js';

describe('normalizeItemForApex dimension rules', () => {
  const samplePallet = {
    Qty: 1,
    Type: 'Pallet',
    Weight: 350,
    Length: 120,
    Width: 120,
    Height: 150
  };

  it('formats dimensions in METERS strictly for Black Transport', () => {
    const item = normalizeItemForApex(samplePallet, 'Black Transport');
    expect(item.Length).toBe('1.200');
    expect(item.Width).toBe('1.200');
    expect(item.Height).toBe('1.500');
    expect(item.Weight).toBe('350');
  });

  it('formats dimensions in METERS strictly for Farlow Transport', () => {
    const item = normalizeItemForApex(samplePallet, 'Farlow Transport');
    expect(item.Length).toBe('1.200');
    expect(item.Width).toBe('1.200');
    expect(item.Height).toBe('1.500');
    expect(item.Weight).toBe('350');
  });

  it('formats dimensions in CENTIMETERS for Apex', () => {
    const item = normalizeItemForApex(samplePallet, 'Apex');
    expect(item.Length).toBe('120');
    expect(item.Width).toBe('120');
    expect(item.Height).toBe('150');
    expect(item.Weight).toBe('350');
  });

  it('formats dimensions in METERS for DXT Freight', () => {
    const item = normalizeItemForApex(samplePallet, 'DXT Freight');
    expect(item.Length).toBe('1.200');
    expect(item.Width).toBe('1.200');
    expect(item.Height).toBe('1.500');
    expect(item.Weight).toBe('350');
  });

  it('formats dimensions in METERS and Weight as Total Weight(kgs) for Localfreight matching TransVirtual portal grid', () => {
    const item = normalizeItemForApex(samplePallet, 'Localfreight');
    expect(item.Length).toBe('1.200');
    expect(item.Width).toBe('1.200');
    expect(item.Height).toBe('1.500');
    expect(item.Weight).toBe('350');

    // Also verify multi-pallet calculates total line weight
    const multiPallet = { ...samplePallet, Qty: 3, Weight: 420 };
    const multiItem = normalizeItemForApex(multiPallet, 'Localfreight');
    expect(multiItem.Qty).toBe('3');
    expect(multiItem.Weight).toBe('1260'); // 3 * 420 kg
    expect(multiItem.Length).toBe('1.200');
    expect(multiItem.Width).toBe('1.200');
    expect(multiItem.Height).toBe('1.500');
  });

  it('formats dimensions in CENTIMETERS for Hunter Express', () => {
    const item = normalizeItemForApex(samplePallet, 'Hunter Express');
    expect(item.Length).toBe('120');
    expect(item.Width).toBe('120');
    expect(item.Height).toBe('150');
    expect(item.Weight).toBe('350');
  });

  it('formats dimensions in CENTIMETERS for CRL Freight', () => {
    const item = normalizeItemForApex(samplePallet, 'CRL');
    expect(item.Length).toBe('120');
    expect(item.Width).toBe('120');
    expect(item.Height).toBe('150');
    expect(item.Weight).toBe('350');
  });

  it('formats dimensions in CENTIMETERS for P&C', () => {
    const item = normalizeItemForApex(samplePallet, 'P&C');
    expect(item.Length).toBe('120');
    expect(item.Width).toBe('120');
    expect(item.Height).toBe('150');
    expect(item.Weight).toBe('350');
  });
});

describe('buildAccessorialPlan for Apex Transport', () => {
  const items = [{ Qty: 1, Type: 'Pallet', Weight: 120, Length: 224, Width: 142, Height: 35 }];

  it('charges BOTH Residential Delivery and Tail Gate Delivery when delivery is residential with tailgate', () => {
    const plan = buildAccessorialPlan({
      Pickup_Address_Type: 'Commercial',
      Pickup_Loading: 'Forklift',
      Delivery_Address_Type: 'Residential',
      Delivery_Unloading: 'Tailgate',
      Dangerous_Goods: 'No',
      _items: items
    }, 'Apex');

    expect(plan.supported).toBe(true);
    expect(plan.appliedCharges).toContain('Residential Delivery');
    expect(plan.appliedCharges).toContain('Tail Gate Delivery');
    expect(plan.appliedCharges).not.toContain('Residential Pickup');
    expect(plan.appliedCharges).not.toContain('Tail Gate Pickup');
  });

  it('charges all four accessorials when pickup and delivery are both residential with tailgate', () => {
    const plan = buildAccessorialPlan({
      Pickup_Address_Type: 'Residential',
      Pickup_Loading: 'Tailgate',
      Delivery_Address_Type: 'Residential',
      Delivery_Unloading: 'Tailgate',
      Dangerous_Goods: 'No',
      _items: items
    }, 'Apex');

    expect(plan.supported).toBe(true);
    expect(plan.appliedCharges).toEqual(expect.arrayContaining([
      'Residential Delivery',
      'Residential Pickup',
      'Tail Gate Delivery',
      'Tail Gate Pickup'
    ]));
  });

  it('applies no accessorials for standard commercial forklift to commercial forklift', () => {
    const plan = buildAccessorialPlan({
      Pickup_Address_Type: 'Commercial',
      Pickup_Loading: 'Forklift',
      Delivery_Address_Type: 'Commercial',
      Delivery_Unloading: 'Forklift',
      Dangerous_Goods: 'No',
      _items: items
    }, 'Apex');

    expect(plan.supported).toBe(true);
    expect(plan.appliedCharges).toHaveLength(0);
  });

  it('rejects hand unload for more than 4 pallets', () => {
    const multiPallets = [{ Qty: 5, Type: 'Pallet', Weight: 500, Length: 120, Width: 120, Height: 120 }];
    const plan = buildAccessorialPlan({
      Pickup_Address_Type: 'Commercial',
      Pickup_Loading: 'Hand Unload',
      Delivery_Address_Type: 'Commercial',
      Delivery_Unloading: 'Forklift',
      _items: multiPallets
    }, 'Apex');

    expect(plan.supported).toBe(false);
    expect(plan.message).toContain('Apex supports "Hand Unload Up To 4 Pallets" only');
  });
});
