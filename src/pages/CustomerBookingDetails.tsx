import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, LoaderCircle, PackageCheck, Truck } from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import {
  customerPortalApi,
  normalizeCustomerPortalBooking,
  type CustomerBookingParty,
  type CustomerPortalBooking,
} from '../lib/customerPortal';
import { db } from '../lib/firebase';
import { toast } from '../lib/toast';

type PartySide = 'sender' | 'receiver';
type PartyField = keyof CustomerBookingParty;

const partyFields: Array<{ key: PartyField; label: string; multiline?: boolean }> = [
  { key: 'contactName', label: 'Contact person name' },
  { key: 'businessName', label: 'Business name' },
  { key: 'address', label: 'Full address', multiline: true },
  { key: 'phone', label: 'Contact number' },
  { key: 'email', label: 'Email address' },
  { key: 'specialInstructions', label: 'Special instructions', multiline: true },
];

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function money(value: number | null): string {
  return value === null
    ? '—'
    : new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(value);
}

function formatDate(value: unknown): string {
  let date: Date | null = null;
  if (typeof value === 'string') date = new Date(value);
  else if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    date = value.toDate();
  }
  return date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
    : 'Date unavailable';
}

function partyFromShipment(value: unknown): CustomerBookingParty {
  const location = toRecord(value);
  const address = [
    text(location.address),
    text(location.suburb),
    text(location.state),
    text(location.postcode),
  ].filter(Boolean).join(', ');
  return {
    contactName: text(location.contactName),
    businessName: text(location.companyName),
    address,
    phone: text(location.phone),
    email: text(location.email),
    specialInstructions: text(location.specialInstructions),
  };
}

function partyFromRecord(value: unknown): CustomerBookingParty {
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

export default function CustomerBookingDetails() {
  const { quoteId = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [quote, setQuote] = useState<CustomerPortalBooking | null>(null);
  const [parties, setParties] = useState<Record<PartySide, CustomerBookingParty>>({
    sender: partyFromShipment(null),
    receiver: partyFromShipment(null),
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!user || !quoteId) return;
    let active = true;
    getDoc(doc(db, 'customer_quote_requests', quoteId))
      .then((snapshot) => {
        if (!active) return;
        const data = snapshot.data();
        if (!snapshot.exists() || !data || data.userId !== user.uid || data.status !== 'saved') {
          setError('This saved quote is unavailable or has already been submitted.');
          return;
        }
        const savedQuote = normalizeCustomerPortalBooking(snapshot.id, data);
        const shipment = toRecord(savedQuote.shipment);
        const savedSender = partyFromRecord(savedQuote.sender);
        const savedReceiver = partyFromRecord(savedQuote.receiver);
        setQuote(savedQuote);
        setParties({
          sender: Object.values(savedSender).some(Boolean) ? savedSender : partyFromShipment(shipment.pickup),
          receiver: Object.values(savedReceiver).some(Boolean) ? savedReceiver : partyFromShipment(shipment.delivery),
        });
        setError('');
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        console.error('[CustomerBookingDetails] Failed to load saved quote:', loadError);
        setError('Unable to load this saved quote. Please return to My Quotes and try again.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [quoteId, user]);

  const updateParty = (side: PartySide, field: PartyField, value: string) => {
    setParties((previous) => ({
      ...previous,
      [side]: { ...previous[side], [field]: value },
    }));
  };

  const submitBooking = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!quote || submitting || submitted) return;
    setSubmitting(true);
    setError('');
    try {
      await customerPortalApi('/api/customer/quote-requests', {
        method: 'POST',
        body: JSON.stringify({
          quoteRequestId: quote.id,
          bookingDetails: parties,
        }),
      });
      setSubmitted(true);
      toast.success('Booking request submitted successfully.');
    } catch (submitError) {
      console.error('[CustomerBookingDetails] Failed to submit booking request:', submitError);
      const message = submitError instanceof Error
        ? submitError.message
        : 'Unable to submit this booking request. Please try again.';
      setError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const backToQuotes = () => navigate('/customer/dashboard', { state: { view: 'quotes' } });

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        <LoaderCircle size={18} className="mr-2 animate-spin" /> Loading saved quote…
      </main>
    );
  }

  if (!quote) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <section className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-xl font-black text-slate-900">Booking details unavailable</h1>
          <p role="alert" className="mt-2 text-sm leading-6 text-slate-600">{error || 'Return to My Quotes to select a saved quote.'}</p>
          <button type="button" onClick={backToQuotes} className="mt-5 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white">
            <ArrowLeft size={16} /> Return to My Quotes
          </button>
        </section>
      </main>
    );
  }

  const pickup = toRecord(quote.shipment.pickup);
  const delivery = toRecord(quote.shipment.delivery);
  const items = Array.isArray(quote.shipment.items) ? quote.shipment.items : [];

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900 sm:px-6 sm:py-9">
      <div className="mx-auto max-w-5xl">
        <button type="button" onClick={backToQuotes} className="mb-5 inline-flex items-center gap-2 text-sm font-bold text-slate-600 hover:text-slate-900">
          <ArrowLeft size={16} /> Back to My Quotes
        </button>
        <header className="mb-5">
          <p className="text-xs font-black uppercase tracking-[0.14em] text-orange-700">Customer booking request</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight sm:text-3xl">Booking Details</h1>
          <p className="mt-2 text-sm text-slate-500">Review the saved quote, complete the pickup and delivery contacts, then submit your request.</p>
        </header>

        <section className="mb-5 rounded-2xl border border-orange-100 bg-white p-5 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-orange-50 p-2.5 text-orange-700"><Truck size={19} /></div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Saved quote · Ref {quote.referenceNumber || '—'}</p>
              <h2 className="mt-1 font-black text-slate-900">{quote.selectedQuote.carrier} · {quote.selectedQuote.service}</h2>
              <p className="mt-1 text-xs text-slate-500">Quote date: {formatDate(quote.createdAt)}</p>
            </div>
          </div>
          <div className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Pickup → Delivery</p>
              <p className="mt-1 text-sm text-slate-700">
                {[text(pickup.address), text(pickup.suburb), text(pickup.state), text(pickup.postcode)].filter(Boolean).join(', ') || 'Not specified'}
                <ArrowRight size={13} className="mx-1 inline text-orange-600" />
                {[text(delivery.address), text(delivery.suburb), text(delivery.state), text(delivery.postcode)].filter(Boolean).join(', ') || 'Not specified'}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Price ex GST</p>
                <p className="mt-1 text-sm font-bold">{money(quote.selectedQuote.priceEx)}</p>
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Price inc GST</p>
                <p className="mt-1 text-sm font-bold">{money(quote.selectedQuote.priceInc)}</p>
              </div>
            </div>
          </div>
          <div className="mt-3 border-t border-slate-100 pt-3">
            <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-400"><PackageCheck size={14} /> {text(quote.shipment.freightType) || 'General Freight'} · {items.length} shipment line{items.length === 1 ? '' : 's'}</p>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {items.map((value, index) => {
                const item = toRecord(value);
                return <span key={index} className="text-xs text-slate-600">{text(item.quantity ?? item.qty ?? 1)} × {text(item.type) || 'Item'} · {text(item.weight) || '0'} kg</span>;
              })}
            </div>
          </div>
        </section>

        {submitted ? (
          <section role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-emerald-900 shadow-sm">
            <CheckCircle2 size={26} />
            <h2 className="mt-3 text-xl font-black">Booking request submitted</h2>
            <p className="mt-1 text-sm leading-6">Your request for reference {quote.referenceNumber} has been sent to Hume Freight. You can track its status in My Bookings.</p>
            <button type="button" onClick={() => navigate('/customer/dashboard', { state: { view: 'bookings' } })} className="mt-4 rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-900">
              View My Bookings
            </button>
          </section>
        ) : (
          <form onSubmit={(event) => void submitBooking(event)} className="space-y-5">
            {(['sender', 'receiver'] as const).map((side) => (
              <fieldset key={side} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
                <legend className="px-2 text-lg font-black capitalize">{side === 'sender' ? 'Sender / Pickup Details' : 'Receiver / Delivery Details'}</legend>
                <div className="grid gap-4 sm:grid-cols-2">
                  {partyFields.map((field) => (
                    <label key={`${side}-${field.key}`} className={`text-xs font-bold text-slate-600 ${field.multiline ? 'sm:col-span-2' : ''}`}>
                      {field.label}{field.key !== 'specialInstructions' && <span className="ml-1 text-red-600">*</span>}
                      {field.multiline ? (
                        <textarea
                          required={field.key !== 'specialInstructions'}
                          maxLength={field.key === 'address' ? 500 : 1000}
                          rows={field.key === 'address' ? 3 : 2}
                          value={parties[side][field.key]}
                          onChange={(event) => updateParty(side, field.key, event.target.value)}
                          className="mt-1.5 block w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-medium outline-none focus:border-orange-400 focus:ring-4 focus:ring-orange-100"
                        />
                      ) : (
                        <input
                          required
                          maxLength={field.key === 'contactName' ? 120 : field.key === 'businessName' ? 150 : field.key === 'email' ? 254 : 50}
                          type={field.key === 'email' ? 'email' : field.key === 'phone' ? 'tel' : 'text'}
                          value={parties[side][field.key]}
                          onChange={(event) => updateParty(side, field.key, event.target.value)}
                          className="mt-1.5 block w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-medium outline-none focus:border-orange-400 focus:ring-4 focus:ring-orange-100"
                        />
                      )}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}

            {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
            <div className="flex justify-end">
              <button type="submit" disabled={submitting} className="inline-flex items-center justify-center gap-2 rounded-xl bg-orange-600 px-5 py-3 text-sm font-bold text-white hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50">
                {submitting ? <LoaderCircle size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                Submit Booking Request
              </button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
