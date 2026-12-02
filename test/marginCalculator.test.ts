import { beforeEach, describe, expect, it, vi } from 'vitest';
import { calculateMargin } from '../src/utils/marginCalculator';
import {
  createMarginCalculation,
  deleteMarginCalculation,
  listMarginCalculations,
} from '../src/services/marginCalculations';

const firestore = vi.hoisted(() => ({
  db: {},
  collection: vi.fn(),
  deleteDoc: vi.fn(),
  doc: vi.fn(),
  getDocs: vi.fn(),
  orderBy: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(),
  setDoc: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  collection: firestore.collection,
  deleteDoc: firestore.deleteDoc,
  doc: firestore.doc,
  getDocs: firestore.getDocs,
  orderBy: firestore.orderBy,
  query: firestore.query,
  serverTimestamp: firestore.serverTimestamp,
  setDoc: firestore.setDoc,
}));

vi.mock('../src/lib/firebase', () => ({ db: firestore.db }));

const calculationInput = {
  carrierName: 'Northline',
  carrierPrice: 1000,
  marginPercentage: 20,
};

describe('margin calculator', () => {
  it('calculates margin and selling price from the carrier price', () => {
    expect(calculateMargin({
      carrierName: 'Northline',
      carrierPrice: 1000,
      marginPercentage: 20,
    })).toEqual({
      marginAmount: 200,
      finalSellingPrice: 1200,
    });
  });

  it('rounds the margin and selling price to cents', () => {
    expect(calculateMargin({
      carrierName: 'Northline',
      carrierPrice: 125.5,
      marginPercentage: 12.5,
    })).toEqual({
      marginAmount: 15.69,
      finalSellingPrice: 141.19,
    });
  });

  it('rejects missing carrier name, non-positive price, and invalid margin', () => {
    expect(() => calculateMargin({
      carrierName: ' ',
      carrierPrice: 100,
      marginPercentage: 10,
    })).toThrow('Enter a carrier name.');
    expect(() => calculateMargin({
      carrierName: 'Carrier',
      carrierPrice: 0,
      marginPercentage: 10,
    })).toThrow('Enter a carrier price greater than zero.');
    expect(() => calculateMargin({
      carrierName: 'Carrier',
      carrierPrice: 100,
      marginPercentage: -1,
    })).toThrow('Enter a valid non-negative margin percentage.');
  });
});

describe('margin calculation Firestore service', () => {
  const collectionRef = { path: 'margin_calculations' };
  const calculationRef = { id: 'calculation-1' };
  const timestamp = { serverTimestamp: true };

  beforeEach(() => {
    vi.clearAllMocks();
    firestore.collection.mockReturnValue(collectionRef);
    firestore.doc.mockReturnValue(calculationRef);
    firestore.serverTimestamp.mockReturnValue(timestamp);
    firestore.setDoc.mockResolvedValue(undefined);
    firestore.deleteDoc.mockResolvedValue(undefined);
    firestore.orderBy.mockReturnValue('createdAt-desc');
    firestore.query.mockReturnValue('ordered-calculations');
  });

  it('saves the full calculation with server time and employee UID', async () => {
    await expect(createMarginCalculation(calculationInput, 'employee-1'))
      .resolves.toBe('calculation-1');

    expect(firestore.collection).toHaveBeenCalledWith(firestore.db, 'margin_calculations');
    expect(firestore.setDoc).toHaveBeenCalledWith(calculationRef, {
      ...calculationInput,
      calculationId: 'calculation-1',
      marginAmount: 200,
      finalSellingPrice: 1200,
      createdBy: 'employee-1',
      createdAt: timestamp,
    });
  });

  it('loads history ordered by calculation date and maps the Firestore document ID', async () => {
    firestore.getDocs.mockResolvedValue({
      docs: [{
        id: 'stored-id',
        data: () => ({ ...calculationInput, calculationId: 'stale-id' }),
      }],
    });

    const history = await listMarginCalculations();

    expect(firestore.orderBy).toHaveBeenCalledWith('createdAt', 'desc');
    expect(history[0]).toMatchObject({
      calculationId: 'stored-id',
      carrierName: 'Northline',
    });
  });

  it('deletes by Firestore document ID', async () => {
    await deleteMarginCalculation('calculation-1');

    expect(firestore.doc).toHaveBeenCalledWith(firestore.db, 'margin_calculations', 'calculation-1');
    expect(firestore.deleteDoc).toHaveBeenCalledWith(calculationRef);
  });
});
