import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from '../lib/firebase';

type QuoteRecord = Record<string, unknown>;
type ShipmentForm = Record<string, unknown>;
type ShipmentItem = Record<string, unknown>;

export interface LiveQuoteBookingInput {
  userId: string;
  userName: string;
  quoteIdentity: string;
  quote: QuoteRecord;
  shipment: ShipmentForm;
  items: ShipmentItem[];
  bookingReference: string;
  trackingNumber: string;
  trackingLink: string;
}

export class DuplicateLiveQuoteBookingError extends Error {
  constructor() {
    super('This quote has already been saved as a freight job.');
    this.name = 'DuplicateLiveQuoteBookingError';
  }
}

function numberValue(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function address(suburb: unknown, state: unknown, postcode: unknown): string {
  return [suburb, state, postcode]
    .map(stringValue)
    .filter(Boolean)
    .join(', ');
}

function normalizeItems(items: ShipmentItem[]) {
  return items.map((item) => ({
    id: stringValue(item.id),
    quantity: numberValue(item.qty ?? item.Qty),
    packageType: stringValue(item.type ?? item.Type) || 'Carton',
    weight: numberValue(item.weight ?? item.Weight),
    length: numberValue(item.length ?? item.Length),
    width: numberValue(item.width ?? item.Width),
    height: numberValue(item.height ?? item.Height)
  }));
}

export function getLiveQuoteBookingDocumentId(input: Pick<
  LiveQuoteBookingInput,
  'userId' | 'quoteIdentity' | 'shipment' | 'items'
>): string {
  const fingerprint = JSON.stringify({
    userId: input.userId,
    quoteIdentity: input.quoteIdentity,
    route: [
      input.shipment.originSuburb,
      input.shipment.originState,
      input.shipment.originPostcode,
      input.shipment.destSuburb,
      input.shipment.destState,
      input.shipment.destPostcode,
      input.shipment.reference
    ],
    items: normalizeItems(input.items)
  });
  let hash = 14695981039346656037n;
  for (const byte of new TextEncoder().encode(fingerprint)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 1099511628211n);
  }
  return `livequote-${hash.toString(16).padStart(16, '0')}`;
}

export function buildLiveQuoteBookingRecord(input: LiveQuoteBookingInput, now = new Date()) {
  const shipmentItems = normalizeItems(input.items);
  const carrierName = stringValue(input.quote.provider ?? input.quote.carrier ?? input.quote.portal) || 'Carrier';
  const serviceName = stringValue(
    input.quote.serviceName ?? input.quote.service ?? input.quote.carrierServiceName
  );
  const quotedPrice = numberValue(
    input.quote.priceInc ??
    input.quote.price_inc ??
    input.quote.priceEx ??
    input.quote.price_ex ??
    input.quote.cost
  );
  const totalWeight = shipmentItems.reduce(
    (total, item) => total + item.quantity * item.weight,
    0
  );
  const jobRef = `LQ-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${getLiveQuoteBookingDocumentId(input).slice(-8).toUpperCase()}`;
  const pickupAddress = address(
    input.shipment.originSuburb,
    input.shipment.originState,
    input.shipment.originPostcode
  );
  const deliveryAddress = address(
    input.shipment.destSuburb,
    input.shipment.destState,
    input.shipment.destPostcode
  );

  return {
    jobRef,
    platform: 'Live Quoting',
    shipper: '',
    shipperContact: '',
    carrier: carrierName,
    carrierContact: '',
    pickupAddress,
    pickupDate: stringValue(input.quote.pickupDate ?? input.quote.pickup_date),
    deliveryAddress,
    deliveryDate: stringValue(
      input.quote.deliveryDate ?? input.quote.delivery_date ?? input.quote.eta
    ),
    etaDate: stringValue(input.quote.eta ?? input.quote.delivery_date),
    bookedDate: now.toISOString().slice(0, 10),
    goodsDescription: shipmentItems
      .filter((item) => item.quantity > 0)
      .map((item) => `${item.quantity} x ${item.packageType}`)
      .join(', '),
    weight: totalWeight > 0 ? `${totalWeight} kg` : '',
    status: 'booked',
    assignedTo: input.userName || 'Unassigned',
    assignedToId: input.userId,
    userId: input.userId,
    notes: `Carrier booking completed outside the CRM. Quote reference: ${stringValue(input.shipment.reference) || 'Not provided'}.`,
    customerPrice: quotedPrice,
    carrierCost: quotedPrice,
    profit: 0,
    bookingReference: input.bookingReference.trim(),
    trackingNumber: input.trackingNumber.trim(),
    trackingLink: input.trackingLink.trim(),
    portalLink: '',
    quoteReference: stringValue(input.shipment.reference),
    shipmentItems,
    shipmentDetails: {
      pickup: {
        suburb: stringValue(input.shipment.originSuburb),
        state: stringValue(input.shipment.originState),
        postcode: stringValue(input.shipment.originPostcode),
        addressType: stringValue(input.shipment.originType),
        equipment: stringValue(input.shipment.originEquipment)
      },
      delivery: {
        suburb: stringValue(input.shipment.destSuburb),
        state: stringValue(input.shipment.destState),
        postcode: stringValue(input.shipment.destPostcode),
        addressType: stringValue(input.shipment.destType),
        equipment: stringValue(input.shipment.destEquipment)
      },
      reference: stringValue(input.shipment.reference),
      items: shipmentItems
    },
    bookingDetails: {
      method: 'manual',
      apiBooking: false,
      carrierName,
      serviceName,
      quoteIdentity: input.quoteIdentity,
      quotedPrice,
      bookingReference: input.bookingReference.trim(),
      trackingNumber: input.trackingNumber.trim(),
      trackingLink: input.trackingLink.trim()
    }
  };
}

export async function saveLiveQuoteBooking(
  documentId: string,
  record: ReturnType<typeof buildLiveQuoteBookingRecord>
): Promise<void> {
  const jobRef = doc(db, 'freight_jobs', documentId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(jobRef);
    if (snapshot.exists()) throw new DuplicateLiveQuoteBookingError();

    transaction.set(jobRef, {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  });
}
