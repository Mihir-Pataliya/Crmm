import { useEffect, useMemo, useState } from 'react';
import { collection, doc, onSnapshot, orderBy, query, serverTimestamp, updateDoc } from 'firebase/firestore';
import { LoaderCircle, MessageSquareText, PackageCheck, RefreshCw, Truck } from 'lucide-react';
import { db } from '../lib/firebase';
import { toast } from '../lib/toast';

type QuoteRequestStatus = 'pending' | 'confirmed' | 'rejected' | 'completed';

interface BookingParty {
  contactName: string;
  businessName: string;
  address: string;
  phone: string;
  email: string;
  specialInstructions: string;
}

interface CustomerQuoteRequest {
  id: string;
  customerName: string;
  customerEmail: string;
  customerCompanyName: string;
  customerPhone: string;
  referenceNumber: string;
  status: QuoteRequestStatus;
  adminNotes: string;
  shipment: Record<string, unknown>;
  sender: BookingParty;
  receiver: BookingParty;
  selectedQuote: {
    carrier: string;
    service: string;
    priceEx: number | null;
    priceInc: number | null;
    transit: string;
  };
  createdAt: unknown;
  submittedAt: unknown;
}

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return '';
}

function createdDate(value: unknown): string {
  let date: Date | null = null;
  if (typeof value === 'string') date = new Date(value);
  else if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    date = value.toDate();
  }
  return date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
    : 'Date unavailable';
}

function money(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(value)
    : '—';
}

function additionalDetailEntries(value: unknown, path = '', depth = 0): Array<[string, string]> {
  if (depth > 3 || value === null || value === undefined) return [];
  if (typeof value !== 'object') return path ? [[path, String(value)]] : [];
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => additionalDetailEntries(entry, `${path} ${index + 1}`, depth + 1));
  }
  return Object.entries(value as Record<string, unknown>).flatMap(([key, entry]) =>
    additionalDetailEntries(entry, path ? `${path} · ${key}` : key, depth + 1),
  );
}

const statusOptions: QuoteRequestStatus[] = ['pending', 'confirmed', 'rejected', 'completed'];

function bookingParty(value: unknown): BookingParty {
  const party = toRecord(value);
  return {
    contactName: text(party.contactName),
    businessName: text(party.businessName),
    address: text(party.address),
    phone: text(party.phone),
    email: text(party.email),
    specialInstructions: text(party.specialInstructions),
  };
}

function currentStatus(value: unknown): QuoteRequestStatus {
  if (value === 'confirmed' || value === 'rejected' || value === 'completed') return value;
  return 'pending';
}

export default function CustomerQuoteRequests() {
  const [requests, setRequests] = useState<CustomerQuoteRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingId, setSavingId] = useState('');
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

  useEffect(() => onSnapshot(
    query(collection(db, 'customer_quote_requests'), orderBy('createdAt', 'desc')),
    (snapshot) => {
      const entries = snapshot.docs.filter((entry) => entry.data().status !== 'saved').map((entry) => {
        const data = entry.data();
        return {
          id: entry.id,
          customerName: text(data.customerName) || 'Customer',
          customerEmail: text(data.customerEmail),
          customerCompanyName: text(data.customerCompanyName),
          customerPhone: text(data.customerPhone),
          referenceNumber: text(data.referenceNumber) || text(toRecord(data.shipment).referenceNumber),
          status: currentStatus(data.status),
          adminNotes: text(data.adminNotes),
          shipment: toRecord(data.shipment),
          sender: bookingParty(data.sender),
          receiver: bookingParty(data.receiver),
          selectedQuote: {
            carrier: text(toRecord(data.selectedQuote).carrier),
            service: text(toRecord(data.selectedQuote).service),
            priceEx: typeof toRecord(data.selectedQuote).priceEx === 'number'
              ? toRecord(data.selectedQuote).priceEx as number
              : null,
            priceInc: typeof toRecord(data.selectedQuote).priceInc === 'number'
              ? toRecord(data.selectedQuote).priceInc as number
              : null,
            transit: text(toRecord(data.selectedQuote).transit),
          },
          createdAt: data.createdAt,
          submittedAt: data.submittedAt,
        } satisfies CustomerQuoteRequest;
      });
      setRequests(entries);
      setNoteDrafts((existing) => Object.fromEntries(entries.map((entry) => [
        entry.id,
        existing[entry.id] ?? entry.adminNotes,
      ])));
      setError('');
      setLoading(false);
    },
    (snapshotError) => {
      console.error('[CustomerQuoteRequests] Failed to load quote requests:', snapshotError);
      setError('Unable to load customer quote requests. Check your access and try again.');
      setLoading(false);
    },
  ), []);

  const counts = useMemo(() => ({
    total: requests.length,
    open: requests.filter((request) => request.status === 'pending').length,
    responded: requests.filter((request) => request.status === 'confirmed').length,
  }), [requests]);

  const updateRequest = async (request: CustomerQuoteRequest, changes: Partial<Pick<CustomerQuoteRequest, 'status' | 'adminNotes'>>) => {
    if (savingId) return;
    setSavingId(request.id);
    try {
      await updateDoc(doc(db, 'customer_quote_requests', request.id), {
        ...changes,
        updatedAt: serverTimestamp(),
      });
      toast.success('Quote request updated.');
    } catch (saveError) {
      console.error('[CustomerQuoteRequests] Failed to update request:', saveError);
      toast.error('Unable to update this quote request.');
    } finally {
      setSavingId('');
    }
  };

  return (
    <div className="min-h-full bg-slate-50/70">
      <div className="mx-auto max-w-[1500px] px-4 py-6 sm:px-7 sm:py-8">
        <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-[0.16em] text-orange-600">CRM / Customer Portal</p>
            <h1 className="text-2xl font-black tracking-tight text-slate-900 sm:text-3xl">Customer Quotes</h1>
            <p className="mt-1 text-sm text-slate-500">Review submitted booking requests and manage follow-up in the CRM.</p>
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw size={15} /> Refresh
          </button>
        </div>

        <div className="mb-5 grid gap-3 sm:grid-cols-3">
          {[
            { label: 'Total requests', value: counts.total },
            { label: 'Pending', value: counts.open },
            { label: 'Confirmed', value: counts.responded },
          ].map((item) => (
            <div key={item.label} className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
              <p className="text-2xl font-black text-slate-900">{item.value}</p>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{item.label}</p>
            </div>
          ))}
        </div>

        {error && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
        {loading ? (
          <div className="flex min-h-48 items-center justify-center gap-2 text-sm text-slate-500">
            <LoaderCircle size={18} className="animate-spin" /> Loading quote requests…
          </div>
        ) : requests.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
            <MessageSquareText size={28} className="mx-auto mb-3 text-slate-400" />
            <h2 className="font-bold text-slate-800">No quote requests yet</h2>
            <p className="mt-1 text-sm text-slate-500">Customer portal submissions will appear here.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {requests.map((request) => {
              const pickup = toRecord(request.shipment.pickup);
              const delivery = toRecord(request.shipment.delivery);
              const items = Array.isArray(request.shipment.items) ? request.shipment.items : [];
              const additionalDetails = additionalDetailEntries(request.shipment.additionalDetails).slice(0, 12);
              return (
                <article key={request.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="flex flex-col gap-4 border-b border-slate-100 p-4 sm:flex-row sm:items-start sm:justify-between sm:px-6 sm:py-5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-black text-slate-900">{request.customerName}</h2>
                        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold uppercase text-slate-600">{request.status}</span>
                      </div>
                      <p className="mt-1 break-all text-sm text-slate-500">{request.customerEmail}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        {[request.customerCompanyName, request.customerPhone].filter(Boolean).join(' · ')}
                      </p>
                      <p className="mt-1 text-xs text-slate-400">Submitted {createdDate(request.submittedAt || request.createdAt)}</p>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <span className="font-semibold text-slate-500">Status</span>
                      <select
                        value={request.status}
                        disabled={savingId === request.id}
                        onChange={(event) => void updateRequest(request, { status: event.target.value as QuoteRequestStatus })}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-semibold text-slate-700 outline-none focus:border-orange-400"
                      >
                        {statusOptions.map((status) => (
                          <option key={status} value={status}>
                            {status.charAt(0).toUpperCase() + status.slice(1)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="grid gap-5 p-4 sm:grid-cols-2 sm:px-6 sm:py-5 lg:grid-cols-3">
                    <section>
                      <h3 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500"><Truck size={15} /> Shipment route</h3>
                      <p className="mb-3 text-xs font-bold text-orange-800">Reference: {request.referenceNumber || '—'}</p>
                      <p className="text-sm font-bold text-slate-800">Pickup</p>
                      <p className="text-sm text-slate-600">{[pickup.address, pickup.suburb, pickup.state, pickup.postcode].map(text).filter(Boolean).join(', ') || 'Not specified'}</p>
                      <p className="mt-3 text-sm font-bold text-slate-800">Delivery</p>
                      <p className="text-sm text-slate-600">{[delivery.address, delivery.suburb, delivery.state, delivery.postcode].map(text).filter(Boolean).join(', ') || 'Not specified'}</p>
                    </section>

                    <section>
                      <h3 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500"><PackageCheck size={15} /> Shipment details</h3>
                      <p className="text-sm text-slate-700">{text(request.shipment.freightType) || 'General Freight'}</p>
                      <div className="mt-2 space-y-1">
                        {items.slice(0, 8).map((value, index) => {
                          const item = toRecord(value);
                          return (
                            <p key={`${index}-${text(item.type)}`} className="text-xs text-slate-500">
                              {text(item.quantity) || '1'} × {text(item.type) || 'Item'} — {text(item.weight) || '0'} kg
                              {item.length || item.width || item.height
                                ? ` (${text(item.length)} × ${text(item.width)} × ${text(item.height)} cm)`
                                : ''}
                            </p>
                          );
                        })}
                        {items.length > 8 && <p className="text-xs text-slate-400">and {items.length - 8} more item types</p>}
                      </div>
                      {additionalDetails.length > 0 && (
                        <div className="mt-3 border-t border-slate-100 pt-2">
                          <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">Other details</p>
                          {additionalDetails.map(([label, value]) => (
                            <p key={label} className="text-xs text-slate-500">
                              <span className="font-semibold text-slate-600">{label}:</span> {value}
                            </p>
                          ))}
                        </div>
                      )}
                    </section>

                    <section className="rounded-xl border border-orange-100 bg-orange-50/70 p-3.5">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-orange-800">Customer selection</h3>
                      <p className="mt-2 font-bold text-slate-900">{request.selectedQuote.carrier}</p>
                      <p className="text-sm text-slate-600">{request.selectedQuote.service}</p>
                      <p className="mt-3 text-xs text-slate-500">Quoted price ex GST</p>
                      <p className="text-sm font-bold text-slate-800">{money(request.selectedQuote.priceEx)}</p>
                      <p className="mt-2 text-xs text-slate-500">Quoted price inc GST</p>
                      <p className="text-lg font-black text-slate-900">{money(request.selectedQuote.priceInc)}</p>
                      {request.selectedQuote.transit && (
                        <p className="mt-2 text-xs text-slate-500">ETA: {request.selectedQuote.transit}</p>
                      )}
                    </section>
                  </div>

                  <div className="grid gap-4 border-t border-slate-100 p-4 sm:grid-cols-2 sm:px-6 sm:py-5">
                    {([
                      ['Sender', request.sender],
                      ['Receiver', request.receiver],
                    ] as const).map(([label, party]) => (
                      <section key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                        <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">{label} details</h3>
                        <p className="text-sm font-bold text-slate-800">
                          {[party.contactName, party.businessName].filter(Boolean).join(' · ') || 'Not provided'}
                        </p>
                        <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{party.address || 'Address not provided'}</p>
                        <p className="mt-1 text-xs text-slate-500">{[party.phone, party.email].filter(Boolean).join(' · ')}</p>
                        {party.specialInstructions && (
                          <p className="mt-2 text-xs text-slate-600">
                            <span className="font-semibold">Special instructions:</span> {party.specialInstructions}
                          </p>
                        )}
                      </section>
                    ))}
                  </div>

                  <div className="border-t border-slate-100 bg-slate-50/70 p-4 sm:px-6">
                    <label className="block">
                      <span className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Admin notes</span>
                      <textarea
                        value={noteDrafts[request.id] ?? ''}
                        maxLength={2000}
                        rows={2}
                        onChange={(event) => setNoteDrafts((previous) => ({ ...previous, [request.id]: event.target.value }))}
                        className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-orange-300 focus:ring-4 focus:ring-orange-100"
                        placeholder="Internal follow-up notes"
                      />
                    </label>
                    <div className="mt-2 flex justify-end">
                      <button
                        type="button"
                        disabled={savingId === request.id || (noteDrafts[request.id] ?? '') === request.adminNotes}
                        onClick={() => void updateRequest(request, { adminNotes: noteDrafts[request.id] ?? '' })}
                        className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {savingId === request.id && <LoaderCircle size={14} className="animate-spin" />}
                        Save notes
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
