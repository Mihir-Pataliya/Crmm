import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  calculateMargin,
  type MarginCalculationInput,
} from '../utils/marginCalculator';

export interface SavedMarginCalculation extends MarginCalculationInput {
  calculationId: string;
  marginAmount: number;
  finalSellingPrice: number;
  createdBy: string;
  createdAt: unknown;
}

const CALCULATIONS = 'margin_calculations';

export async function listMarginCalculations(): Promise<SavedMarginCalculation[]> {
  const result = await getDocs(
    query(collection(db, CALCULATIONS), orderBy('createdAt', 'desc')),
  );
  return result.docs.map((snapshot) => ({
    ...snapshot.data(),
    calculationId: snapshot.id,
  }) as SavedMarginCalculation);
}

export async function createMarginCalculation(
  input: MarginCalculationInput,
  employeeId: string,
): Promise<string> {
  if (!employeeId) throw new Error('Your employee account ID is missing.');
  const breakdown = calculateMargin(input);
  const calculationRef = doc(collection(db, CALCULATIONS));
  await setDoc(calculationRef, {
    ...input,
    carrierName: input.carrierName.trim(),
    calculationId: calculationRef.id,
    ...breakdown,
    createdBy: employeeId,
    createdAt: serverTimestamp(),
  });
  return calculationRef.id;
}

export async function deleteMarginCalculation(calculationId: string): Promise<void> {
  await deleteDoc(doc(db, CALCULATIONS, calculationId));
}
