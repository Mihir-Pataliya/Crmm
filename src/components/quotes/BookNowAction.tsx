import { useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, Truck, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { toast } from '../../lib/toast';
import { OneWorldBookNowAction } from './OneWorldBookNowAction';
import {
  buildLiveQuoteBookingRecord,
  DuplicateLiveQuoteBookingError,
  getLiveQuoteBookingDocumentId,
  saveLiveQuoteBooking
} from '../../services/liveQuoteBooking';

interface BookNowActionProps {
  quote: Record<string, unknown>;
  shipment: Record<string, unknown>;
  items: Record<string, unknown>[];
  quoteIdentity: string;
}

function displayText(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && value.trim() ? value.trim() : 'Not provided';
}

function shipmentAddress(shipment: Record<string, unknown>, prefix: 'origin' | 'dest'): string {
  const parts = [
    shipment[`${prefix}Suburb`],
    shipment[`${prefix}State`],
    shipment[`${prefix}Postcode`]
  ].filter((part) => typeof part === 'string' && part.trim());
  return parts.length ? parts.join(', ') : 'Not provided';
}

function getCarrierName(quote: Record<string, unknown>): string {
  const carrier = quote.provider ?? quote.carrier ?? quote.portal;
  return typeof carrier === 'string' && carrier.trim() ? carrier.trim() : 'Carrier';
}

function hasSecureTrackingUrl(value: string): boolean {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function BookNowAction(props: BookNowActionProps) {
  const carrierName = getCarrierName(props.quote);
  if (/one[\s-]*world|owc/i.test(carrierName)) {
    return <OneWorldBookNowAction {...props} />;
  }
  return <ManualCarrierBookNowAction {...props} />;
}

function ManualCarrierBookNowAction({ quote, shipment, items, quoteIdentity }: BookNowActionProps) {
  const { user } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [bookingReference, setBookingReference] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingLink, setTrackingLink] = useState('');
  const [confirmedExternally, setConfirmedExternally] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [savedJobRef, setSavedJobRef] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const submissionLock = useRef(false);

  const carrierName = getCarrierName(quote);
  const serviceName = displayText(quote.serviceName ?? quote.service ?? quote.carrierServiceName);
  const quotePriceValue = Number(
    quote.priceInc ?? quote.price_inc ?? quote.priceEx ?? quote.price_ex ?? quote.cost
  );
  const quotePrice = Number.isFinite(quotePriceValue) && quotePriceValue > 0
    ? `$${quotePriceValue.toFixed(2)}`
    : 'Not provided';
  const quoteIdentityValue = quoteIdentity || `${carrierName}:${serviceName}`;
  const canBook = Boolean(carrierName && quoteIdentityValue);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionLock.current || isSaving || savedJobRef) return;
    if (!user?.uid) {
      setErrorMessage('Sign in before saving a booked shipment.');
      return;
    }
    if (!confirmedExternally) {
      setErrorMessage('Confirm that you completed the booking with the carrier outside the CRM.');
      return;
    }
    if (!bookingReference.trim()) {
      setErrorMessage('Enter the booking reference supplied by the carrier.');
      return;
    }
    if (!hasSecureTrackingUrl(trackingLink.trim())) {
      setErrorMessage('Tracking links must use http:// or https://.');
      return;
    }

    submissionLock.current = true;
    setIsSaving(true);
    setErrorMessage('');

    const input = {
      userId: user.uid,
      userName: user.displayName || user.email?.split('@')[0] || '',
      quoteIdentity: quoteIdentityValue,
      quote,
      shipment,
      items,
      bookingReference: bookingReference.trim(),
      trackingNumber: trackingNumber.trim(),
      trackingLink: trackingLink.trim()
    };

    try {
      const documentId = getLiveQuoteBookingDocumentId(input);
      const record = buildLiveQuoteBookingRecord(input);
      await saveLiveQuoteBooking(documentId, record);
      setSavedJobRef(record.jobRef);
      toast.success(`Booked shipment ${record.jobRef} saved to My Jobs and Job Tracking.`);
    } catch (error) {
      console.error('[Live Quoting] Failed to save carrier booking:', error);
      const message = error instanceof DuplicateLiveQuoteBookingError
        ? 'This quote has already been saved as a freight job.'
        : 'Could not save this booking. Check your connection and try again.';
      setErrorMessage(message);
      toast.error(message);
    } finally {
      submissionLock.current = false;
      setIsSaving(false);
    }
  }

  if (!canBook) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setErrorMessage('');
          setIsOpen(true);
        }}
        disabled={Boolean(savedJobRef)}
        className="mt-2 w-full inline-flex items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-orange-700 disabled:cursor-not-allowed disabled:bg-emerald-600"
      >
        {savedJobRef ? <CheckCircle2 size={16} /> : <Truck size={16} />}
        {savedJobRef ? 'Booking saved' : 'Book Now'}
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !isSaving) setIsOpen(false);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="book-now-title"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl"
          >
            <header className="flex items-start justify-between border-b border-slate-100 p-5">
              <div>
                <h2 id="book-now-title" className="text-xl font-black text-slate-900">
                  Confirm {carrierName} booking
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Review the shipment, complete booking with the carrier, then record its reference here.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close booking confirmation"
                onClick={() => setIsOpen(false)}
                disabled={isSaving}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
              >
                <X size={18} />
              </button>
            </header>

            {savedJobRef ? (
              <div className="p-6">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
                  <p className="font-bold">Shipment recorded as booked.</p>
                  <p className="mt-1 text-sm">
                    Job {savedJobRef} is now available in My Jobs and Job Tracking. The booking itself was completed outside the CRM.
                  </p>
                </div>
                <div className="mt-5 flex flex-wrap gap-3">
                  <a className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white" href="/freight-jobs">
                    Go to My Jobs
                  </a>
                  <a className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700" href="/tracking">
                    View Job Tracking
                  </a>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5 p-5">
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                  <p className="font-bold">Manual carrier booking required</p>
                  <p className="mt-1">
                    No live booking API is configured for this carrier in the CRM. This screen will not place a carrier booking.
                    Complete it through the carrier&apos;s normal booking channel, then enter the reference below.
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 p-4">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Carrier</p>
                    <p className="mt-1 font-bold text-slate-900">{carrierName}</p>
                    <p className="text-sm text-slate-600">Service: {serviceName}</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-4">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Quote</p>
                    <p className="mt-1 font-bold text-slate-900">{quotePrice}</p>
                    <p className="text-sm text-slate-600">
                      Quote reference: {displayText(shipment.reference)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-4">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Pickup</p>
                    <p className="mt-1 font-bold text-slate-900">{shipmentAddress(shipment, 'origin')}</p>
                    <p className="text-sm text-slate-600">Type: {displayText(shipment.originType)}</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-4">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Delivery</p>
                    <p className="mt-1 font-bold text-slate-900">{shipmentAddress(shipment, 'dest')}</p>
                    <p className="text-sm text-slate-600">Type: {displayText(shipment.destType)}</p>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 p-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Shipment items</p>
                  {items.map((item, index) => (
                    <p key={String(item.id ?? index)} className="mt-1 text-sm text-slate-700">
                      {displayText(item.qty ?? item.Qty)} x {displayText(item.type ?? item.Type)}
                      {' · '}{displayText(item.weight ?? item.Weight)} kg each
                      {' · '}{displayText(item.length ?? item.Length)} x {displayText(item.width ?? item.Width)} x {displayText(item.height ?? item.Height)} cm
                    </p>
                  ))}
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-sm font-semibold text-slate-700">
                    Carrier booking reference <span className="text-red-500">*</span>
                    <input
                      required
                      value={bookingReference}
                      onChange={(event) => setBookingReference(event.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                    />
                  </label>
                  <label className="block text-sm font-semibold text-slate-700">
                    Tracking number (if supplied)
                    <input
                      value={trackingNumber}
                      onChange={(event) => setTrackingNumber(event.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                    />
                  </label>
                  <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
                    Tracking link (optional)
                    <input
                      type="url"
                      value={trackingLink}
                      onChange={(event) => setTrackingLink(event.target.value)}
                      placeholder="https://..."
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                    />
                  </label>
                </div>

                <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-4 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={confirmedExternally}
                    onChange={(event) => setConfirmedExternally(event.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-orange-600"
                  />
                  <span>
                    I have completed this booking directly with {carrierName}; the reference above was issued by the carrier.
                  </span>
                </label>

                {errorMessage && (
                  <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
                    {errorMessage}
                  </p>
                )}

                <footer className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    disabled={isSaving}
                    className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving || !bookingReference.trim() || !confirmedExternally}
                    className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isSaving && <Loader2 size={16} className="animate-spin" />}
                    Confirm and save booked job
                  </button>
                </footer>
              </form>
            )}
          </section>
        </div>
      )}
    </>
  );
}
