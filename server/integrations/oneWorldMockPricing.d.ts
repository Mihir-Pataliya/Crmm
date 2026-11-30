export interface OneWorldMockPriceDraft {
  declaredQuoteAmount?: unknown;
  quotedPriceCurrency?: unknown;
  serviceName?: unknown;
  items?: Array<{
    quantity?: unknown;
    weight?: unknown;
    length?: unknown;
    width?: unknown;
    height?: unknown;
  }>;
  pickup?: {
    state?: unknown;
    postcode?: unknown;
  };
  delivery?: {
    state?: unknown;
    postcode?: unknown;
  };
}

export interface OneWorldMockPrice {
  amount: number;
  currency: string;
  source: 'existing-quote' | 'mock-estimate';
}

export function getOneWorldMockPrice(
  draft?: OneWorldMockPriceDraft
): OneWorldMockPrice | null;

export const ONE_WORLD_MOCK_PRICE_LABEL: string;
