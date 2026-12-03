import { auth } from './firebase';
import { getBackendUrl } from './backendUrl';

function parseResponseBody(body: string): unknown {
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

export async function customerPortalApi<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in to your customer portal account.');

  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(`${getBackendUrl()}${path}`, {
    ...init,
    headers,
  });
  const responseBody = await response.text();
  const result = parseResponseBody(responseBody);
  if (!response.ok) {
    const apiMessage = result && typeof result === 'object' &&
      'error' in result && typeof result.error === 'string'
      ? result.error
      : '';
    const isHtmlResponse = response.headers.get('content-type')?.includes('text/html');
    const message = apiMessage ||
      (response.status === 404 && isHtmlResponse
        ? 'The customer account API route is unavailable. Restart the CRM API server and try again.'
        : `The customer portal API returned HTTP ${response.status}. Check the server logs if this continues.`);
    throw new Error(message);
  }
  if (responseBody && result === null) {
    throw new Error(`The customer portal API returned an invalid response (HTTP ${response.status}).`);
  }
  return result as T;
}

export interface CustomerPortalProfile {
  customerName: string;
  companyName: string;
  email: string;
  carrierMargins: CustomerPortalMargin[] | null;
}

export interface CustomerPortalMargin {
  carrierName: string;
  serviceName: string;
  marginPercentage: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseCustomerPortalMargins(value: unknown): CustomerPortalMargin[] | null {
  if (!Array.isArray(value)) return null;
  const margins: CustomerPortalMargin[] = [];
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      typeof entry.carrierName !== 'string' ||
      typeof entry.serviceName !== 'string' ||
      typeof entry.marginPercentage !== 'number' ||
      !Number.isFinite(entry.marginPercentage) ||
      entry.marginPercentage < 0
    ) return null;
    margins.push({
      carrierName: entry.carrierName,
      serviceName: entry.serviceName,
      marginPercentage: entry.marginPercentage,
    });
  }
  return margins;
}

export function normalizeCustomerPortalProfile(value: unknown): CustomerPortalProfile {
  if (!isRecord(value) || typeof value.customerName !== 'string') {
    throw new Error('The customer portal returned an invalid customer profile.');
  }

  return {
    customerName: value.customerName,
    companyName: typeof value.companyName === 'string' ? value.companyName : '',
    email: typeof value.email === 'string' ? value.email : '',
    carrierMargins: parseCustomerPortalMargins(value.carrierMargins),
  };
}

export interface CustomerPortalQuote {
  carrier: string;
  service: string;
  priceEx: number | null;
  priceInc: number | null;
  priceAvailable: boolean;
  transit: string;
  quoteToken: string | null;
}

export type CustomerBookingStatus = 'saved' | 'pending' | 'confirmed' | 'rejected' | 'completed';

export interface CustomerBookingParty {
  contactName: string;
  businessName: string;
  address: string;
  phone: string;
  email: string;
  specialInstructions: string;
}

export interface CustomerPortalBooking {
  id: string;
  customerName: string;
  customerEmail: string;
  customerCompanyName: string;
  referenceNumber: string;
  quoteToken: string;
  shipment: Record<string, unknown>;
  sender: CustomerBookingParty;
  receiver: CustomerBookingParty;
  selectedQuote: {
    carrier: string;
    service: string;
    priceEx: number | null;
    priceInc: number | null;
    transit: string;
  };
  status: CustomerBookingStatus;
  createdAt: unknown;
  submittedAt: unknown;
}

export function customerBookingStatus(value: unknown): CustomerBookingStatus {
  if (value === 'saved') return 'saved';
  if (value === 'confirmed' || value === 'rejected' || value === 'completed') return value;
  return 'pending';
}

function portalRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function portalText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

function bookingParty(value: unknown): CustomerBookingParty {
  const party = portalRecord(value);
  return {
    contactName: portalText(party.contactName),
    businessName: portalText(party.businessName),
    address: portalText(party.address),
    phone: portalText(party.phone),
    email: portalText(party.email),
    specialInstructions: portalText(party.specialInstructions),
  };
}

export function normalizeCustomerPortalBooking(id: string, value: unknown): CustomerPortalBooking {
  const data = portalRecord(value);
  const selectedQuote = portalRecord(data.selectedQuote);
  const shipment = portalRecord(data.shipment);
  const price = (amount: unknown): number | null =>
    typeof amount === 'number' && Number.isFinite(amount) ? amount : null;
  return {
    id,
    customerName: portalText(data.customerName),
    customerEmail: portalText(data.customerEmail),
    customerCompanyName: portalText(data.customerCompanyName),
    referenceNumber: portalText(data.referenceNumber) || portalText(shipment.referenceNumber),
    quoteToken: portalText(data.quoteToken) || id,
    shipment,
    sender: bookingParty(data.sender),
    receiver: bookingParty(data.receiver),
    selectedQuote: {
      carrier: portalText(selectedQuote.carrier),
      service: portalText(selectedQuote.service),
      priceEx: price(selectedQuote.priceEx),
      priceInc: price(selectedQuote.priceInc),
      transit: portalText(selectedQuote.transit),
    },
    status: customerBookingStatus(data.status),
    createdAt: data.createdAt,
    submittedAt: data.submittedAt,
  };
}
