export const ONE_WORLD_MOCK_PRICE_LABEL = 'Mock Price – Not a Real Carrier Quote';

function text(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function positiveNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function getOneWorldMockPrice(draft = {}) {
  const currency = (text(draft.quotedPriceCurrency) || 'AUD').toUpperCase();
  const quotedPrice = draft.declaredQuoteAmount;
  const parsedQuotedPrice = Number(quotedPrice);
  if (
    quotedPrice !== null &&
    quotedPrice !== undefined &&
    quotedPrice !== '' &&
    Number.isFinite(parsedQuotedPrice) &&
    parsedQuotedPrice >= 0
  ) {
    return { amount: parsedQuotedPrice, currency, source: 'existing-quote' };
  }

  const items = Array.isArray(draft.items) ? draft.items : [];
  if (!items.length) return null;

  let actualWeight = 0;
  let volumetricWeight = 0;
  let oversizeCharge = 0;
  let hasDimensions = false;

  for (const item of items) {
    const quantity = positiveNumber(item?.quantity);
    const weight = positiveNumber(item?.weight);
    const length = positiveNumber(item?.length);
    const width = positiveNumber(item?.width);
    const height = positiveNumber(item?.height);
    if (!quantity || (!weight && !(length && width && height))) continue;

    actualWeight += quantity * weight;
    if (length && width && height) {
      hasDimensions = true;
      volumetricWeight += quantity * length * width * height / 5000;
      oversizeCharge += quantity * Math.max(0, Math.max(length, width, height) - 120) * 0.08;
    }
  }

  const chargeableWeight = Math.max(actualWeight, volumetricWeight);
  if (!chargeableWeight) return null;

  const pickupState = text(draft.pickup?.state).toUpperCase();
  const deliveryState = text(draft.delivery?.state).toUpperCase();
  const pickupPostcode = text(draft.pickup?.postcode);
  const deliveryPostcode = text(draft.delivery?.postcode);
  const pickupBand = Number(pickupPostcode.charAt(0));
  const deliveryBand = Number(deliveryPostcode.charAt(0));
  const postcodeDistanceFactor = Number.isFinite(pickupBand) && Number.isFinite(deliveryBand)
    ? Math.abs(pickupBand - deliveryBand) * 0.045
    : 0.12;
  const interstateFactor = pickupState && deliveryState && pickupState !== deliveryState ? 0.25 : 0;
  const remoteStates = ['NT', 'TAS', 'WA'];
  const remoteFactor = remoteStates.some((state) => pickupState === state || deliveryState === state)
    ? 0.18
    : 0;
  const routeFactor = 1 + postcodeDistanceFactor + interstateFactor + remoteFactor;

  const serviceName = text(draft.serviceName).toLowerCase();
  const serviceFactor = /express|priority|overnight|air/.test(serviceName)
    ? 1.45
    : /economy|saver/.test(serviceName)
      ? 0.88
      : 1;
  const baseCharge = 16;
  const chargePerKg = 0.78;
  const gstFactor = 1.1;
  const amount = Math.round(
    (baseCharge + chargeableWeight * chargePerKg + (hasDimensions ? oversizeCharge : 0)) *
    routeFactor *
    serviceFactor *
    gstFactor *
    100
  ) / 100;

  return { amount, currency, source: 'mock-estimate' };
}
