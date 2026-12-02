export interface MarginCalculationInput {
  carrierName: string;
  carrierPrice: number;
  marginPercentage: number;
}

export interface MarginCalculationResult {
  marginAmount: number;
  finalSellingPrice: number;
}

export function validateMarginCalculationInput(input: MarginCalculationInput): void {
  if (!input.carrierName.trim()) {
    throw new Error('Enter a carrier name.');
  }
  if (!Number.isFinite(input.carrierPrice) || input.carrierPrice <= 0) {
    throw new Error('Enter a carrier price greater than zero.');
  }
  if (!Number.isFinite(input.marginPercentage) || input.marginPercentage < 0) {
    throw new Error('Enter a valid non-negative margin percentage.');
  }
}

export function calculateMargin(input: MarginCalculationInput): MarginCalculationResult {
  validateMarginCalculationInput(input);
  const marginAmount = roundCurrency(input.carrierPrice * input.marginPercentage / 100);
  return {
    marginAmount,
    finalSellingPrice: roundCurrency(input.carrierPrice + marginAmount),
  };
}

function roundCurrency(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}
