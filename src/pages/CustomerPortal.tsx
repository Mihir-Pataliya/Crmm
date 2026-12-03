import { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CircleCheck,
  ClipboardList,
  FileClock,
  LayoutDashboard,
  LifeBuoy,
  LoaderCircle,
  LogOut,
  PackageCheck,
  PackageSearch,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import RateQuoting from './RateQuoting';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import {
  customerPortalApi,
  normalizeCustomerPortalBooking,
  normalizeCustomerPortalProfile,
  type CustomerPortalBooking,
  type CustomerPortalProfile,
  type CustomerPortalQuote,
} from '../lib/customerPortal';
import { customerQuotePath } from '../lib/customerQuoteRouting';
import { customerQuoteRequestKey, shareCustomerQuoteRequest } from '../lib/customerQuoteSearch';
import { extractShipmentFromPayload } from '../services/liveQuoteSearchHistory';
import { toast } from '../lib/toast';

function recordsFromResponse(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> =>
    Boolean(item && typeof item === 'object' && !Array.isArray(item)),
  );
  if (!value || typeof value !== 'object') return [];
  const root = value as Record<string, unknown>;
  for (const key of ['quotes', 'results', 'rates', 'data']) {
    if (Array.isArray(root[key])) return recordsFromResponse(root[key]);
  }
  return [];
}

function customerQuotesFromResponse(value: unknown): CustomerPortalQuote[] {
  return recordsFromResponse(value).flatMap((record) => {
    const quoteToken = typeof record.quoteToken === 'string' && record.quoteToken
      ? record.quoteToken
      : null;
    const priceEx = typeof record.priceEx === 'number' ? record.priceEx : null;
    const priceInc = typeof record.priceInc === 'number' ? record.priceInc : null;
    const priceAvailable = record.priceAvailable === true ||
      (Boolean(quoteToken) && (priceEx !== null || priceInc !== null));
    const carrier = typeof record.carrier === 'string' ? record.carrier : '';
    const service = typeof record.serviceName === 'string'
      ? record.serviceName
      : typeof record.service === 'string' ? record.service : '';
    if (!carrier || !service || (priceAvailable && priceEx === null && priceInc === null)) return [];
    return [{
      quoteToken,
      carrier,
      service,
      priceEx,
      priceInc,
      priceAvailable: priceAvailable && (priceEx !== null || priceInc !== null),
      transit: typeof record.transit === 'string' ? record.transit : '',
    }];
  });
}

function quoteApiUrl(input: RequestInfo | URL): URL | null {
  try {
    const url = new URL(
      input instanceof Request ? input.url : input instanceof URL ? input.toString() : input,
      window.location.href,
    );
    const rewrittenPath = customerQuotePath(url.pathname);
    if (!rewrittenPath) return null;
    url.pathname = rewrittenPath;
    return url;
  } catch {
    return null;
  }
}

function requestPayload(input: RequestInfo | URL, init?: RequestInit): Promise<Record<string, unknown> | null> {
  return (async () => {
    let raw: unknown = init?.body;
    if (typeof raw !== 'string' && input instanceof Request) {
      raw = await input.clone().text();
    }
    if (typeof raw !== 'string') return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : null;
    } catch {
      return null;
    }
  })();
}

function money(value: number): string {
  return new Intl.NumberFormat('en-AU', {
    style: 'currency',
    currency: 'AUD',
  }).format(value);
}

function formatBookingDate(value: unknown): string {
  let date: Date | null = null;
  if (typeof value === 'string') date = new Date(value);
  else if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    date = value.toDate();
  }
  return date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
    : 'Date unavailable';
}

function shipmentLocation(location: { suburb: string; state: string; postcode: string }): string {
  return [location.suburb, location.state, location.postcode].filter(Boolean).join(', ') || 'Not specified';
}

function retryLiveQuoteSearch(root: HTMLElement | null): boolean {
  if (!root) return false;
  const searchButton = Array.from(root.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
    'button, input[type="submit"]',
  )).find((button) => {
    const label = `${button.textContent || ''} ${button.getAttribute('aria-label') || ''} ${
      button instanceof HTMLInputElement ? button.value : ''
    }`.toLowerCase();
    return /get.*quotes|live.*quotes|search.*quotes|retry/i.test(label) &&
      !/\b(book|booking|dispatch)\b/.test(label);
  });
  searchButton?.click();
  return Boolean(searchButton);
}

const portalNavigation = [
  { label: 'Dashboard', icon: LayoutDashboard, view: 'quote' },
  { label: 'Get Quote', icon: Truck, view: 'quote' },
  { label: 'My Quotes', icon: FileClock, view: 'quotes' },
  { label: 'Bookings', icon: ClipboardList, view: 'bookings' },
  { label: 'Shipments', icon: PackageSearch, view: '' },
  { label: 'Invoices', icon: ReceiptText, view: '' },
  { label: 'Support', icon: LifeBuoy, view: '' },
];

export default function CustomerPortal() {
  const { user, loading, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [profile, setProfile] = useState<CustomerPortalProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [quotes, setQuotes] = useState<CustomerPortalQuote[]>([]);
  const [bookings, setBookings] = useState<CustomerPortalBooking[]>([]);
  const [bookingsLoading, setBookingsLoading] = useState(true);
  const [bookingsError, setBookingsError] = useState('');
  const [savingQuoteToken, setSavingQuoteToken] = useState('');
  const [quoteError, setQuoteError] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [activeView, setActiveView] = useState<'quote' | 'quotes' | 'bookings'>(() => {
    const state = location.state;
    if (state && typeof state === 'object' && 'view' in state &&
      (state.view === 'quotes' || state.view === 'bookings')) return state.view;
    return 'quote';
  });
  const [shipment, setShipment] = useState<ReturnType<typeof extractShipmentFromPayload> | null>(null);
  const [searchAttempted, setSearchAttempted] = useState(false);
  const [searching, setSearching] = useState(false);
  const [editingShipment, setEditingShipment] = useState(false);
  const quoteFormRef = useRef<HTMLDivElement>(null);
  const referenceNumberRef = useRef('');
  const quoteSearchInProgressRef = useRef(false);
  const quoteSearchRequestCountRef = useRef(0);
  const quoteSearchRequestsRef = useRef(new Map<string, Promise<Response>>());
  const quoteSearchResultsRef = useRef(new Map<string, CustomerPortalQuote[]>());

  useEffect(() => {
    if (!user) return;
    return onSnapshot(
      query(collection(db, 'customer_quote_requests'), where('userId', '==', user.uid)),
      (snapshot) => {
        const entries = snapshot.docs
          .map((entry) => normalizeCustomerPortalBooking(entry.id, entry.data()))
          .sort((left, right) => {
            const dateValue = (value: unknown) => {
              if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
                return value.toDate().getTime();
              }
              const date = typeof value === 'string' ? new Date(value).getTime() : 0;
              return Number.isFinite(date) ? date : 0;
            };
            return dateValue(right.createdAt) - dateValue(left.createdAt);
          });
        setBookings(entries);
        setBookingsError('');
        setBookingsLoading(false);
      },
      (error: unknown) => {
        console.error('[CustomerPortal] Unable to load customer bookings:', error);
        setBookingsError('Your bookings could not be loaded. Please refresh or contact Hume Freight.');
        setBookingsLoading(false);
      },
    );
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    customerPortalApi<unknown>('/api/customer/profile')
      .then((result) => {
        if (active) setProfile(normalizeCustomerPortalProfile(result));
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.error('[CustomerPortal] Unable to load customer profile:', error);
        setQuoteError(error instanceof Error ? error.message : 'Customer portal access is unavailable.');
      })
      .finally(() => {
        if (active) setProfileLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    if (!user || typeof window.fetch !== 'function') return;
    const originalFetch = window.fetch.bind(window);
    const wrappedFetch: typeof window.fetch = async (input, init) => {
      const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const customerUrl = method === 'POST' ? quoteApiUrl(input) : null;
      if (!customerUrl) return originalFetch(input, init);

      const reference = referenceNumberRef.current.trim();
      if (!reference) {
        setQuoteError('Enter your reference number before searching for live quotes.');
        toast.error('Enter your reference number before searching for live quotes.');
        return new Response(JSON.stringify({ error: 'A shipment reference number is required.' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (!quoteSearchInProgressRef.current) {
        quoteSearchInProgressRef.current = true;
        quoteSearchRequestCountRef.current = 0;
        quoteSearchRequestsRef.current.clear();
        quoteSearchResultsRef.current.clear();
        setQuoteError('');
        setQuotes([]);
        setSearchAttempted(true);
        setSearching(true);
        setEditingShipment(false);
      }

      quoteSearchRequestCountRef.current += 1;
      try {
        const payload = await requestPayload(input, init);
        if (payload) {
          const quoteShipment = { ...payload, referenceNumber: reference };
          setShipment(extractShipmentFromPayload(quoteShipment));
        }

        const requestKey = customerQuoteRequestKey(customerUrl.pathname, payload);
        const response = await shareCustomerQuoteRequest(
          quoteSearchRequestsRef.current,
          requestKey,
          async () => {
            const headers = new Headers(input instanceof Request ? input.headers : undefined);
            new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
            headers.set('Authorization', `Bearer ${await user.getIdToken()}`);
            const rewrittenInput = input instanceof Request
              ? new Request(customerUrl.toString(), input)
              : customerUrl.toString();
            const result = await originalFetch(rewrittenInput, {
              ...init,
              headers,
              ...(payload ? { body: JSON.stringify({ ...payload, referenceNumber: reference }) } : {}),
            });

            if (result.ok) {
              try {
                const data: unknown = await result.clone().json();
                const options = customerQuotesFromResponse(data);
                quoteSearchResultsRef.current.set(customerUrl.pathname, options);
                setQuotes(Array.from(quoteSearchResultsRef.current.values()).flat());
                if (!payload) {
                  setQuoteError('The quote search did not include valid shipment details.');
                }
              } catch (error) {
                console.error('[CustomerPortal] Could not read customer quote options:', error);
                setQuoteError('Unable to read quote results. Please run the search again.');
              }
            } else {
              try {
                const data: unknown = await result.clone().json();
                const message = data && typeof data === 'object' &&
                  'error' in data && typeof data.error === 'string'
                  ? data.error
                  : 'Unable to retrieve customer selling prices.';
                setQuoteError(message);
              } catch {
                setQuoteError('Unable to retrieve customer selling prices.');
              }
            }
            return result.clone();
          },
        );
        return response.clone();
      } catch (error) {
        console.error('[CustomerPortal] Customer quote search request failed:', error);
        setQuoteError('The live quote search could not connect. Please try again.');
        throw error;
      } finally {
        quoteSearchRequestCountRef.current -= 1;
        if (quoteSearchRequestCountRef.current === 0) {
          quoteSearchInProgressRef.current = false;
          quoteSearchRequestsRef.current.clear();
          setSearching(false);
        }
      }
    };

    window.fetch = wrappedFetch;
    return () => {
      window.fetch = originalFetch;
    };
  }, [user]);

  useEffect(() => {
    const root = quoteFormRef.current;
    if (!root) return;

    const hideBookingControls = () => {
      root.querySelectorAll<HTMLElement>('button, a, input[type="submit"]').forEach((control) => {
        const label = `${control.textContent || ''} ${control.getAttribute('aria-label') || ''}`.toLowerCase();
        if (/\b(book|booking|dispatch)\b/.test(label)) {
          control.hidden = true;
          control.setAttribute('aria-hidden', 'true');
        }
      });
    };

    hideBookingControls();
    const observer = new MutationObserver(hideBookingControls);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [profileLoading, profile]);

  if (!loading && !user) return <Navigate to="/customer/login" replace />;

  const saveQuote = async (quote: CustomerPortalQuote) => {
    if (!quote.quoteToken || savingQuoteToken) return;
    setSavingQuoteToken(quote.quoteToken);
    try {
      await customerPortalApi('/api/customer/quote-requests', {
        method: 'POST',
        body: JSON.stringify({
          action: 'save',
          quoteToken: quote.quoteToken,
        }),
      });
      toast.success('Quote saved to My Quotes.');
    } catch (error) {
      console.error('[CustomerPortal] Failed to save customer quote:', error);
      toast.error(error instanceof Error ? error.message : 'Unable to save this quote.');
    } finally {
      setSavingQuoteToken('');
    }
  };

  const signOut = async () => {
    await logout();
    navigate('/customer/login', { replace: true });
  };

  const pricedQuotes = quotes.filter((quote) =>
    quote.priceAvailable && (quote.priceInc !== null || quote.priceEx !== null),
  );
  const bestQuote = pricedQuotes.reduce<CustomerPortalQuote | null>((best, quote) => {
    if (!best) return quote;
    const amount = quote.priceInc ?? quote.priceEx;
    const bestAmount = best.priceInc ?? best.priceEx;
    return amount !== null && bestAmount !== null && amount < bestAmount ? quote : best;
  }, null);
  const savedQuoteTokens = new Set(
    bookings.filter((booking) => booking.status === 'saved').map((booking) => booking.quoteToken),
  );
  const savedQuotes = bookings.filter((booking) => booking.status === 'saved');
  const bookingRequests = bookings.filter((booking) => booking.status !== 'saved');
  const allQuotesUnavailable = searchAttempted && pricedQuotes.length === 0;

  const retrySearch = () => {
    if (retryLiveQuoteSearch(quoteFormRef.current)) return;
    setQuoteError('The quote form could not be restarted. Please edit the shipment and run a new search.');
    setEditingShipment(true);
  };

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 md:flex">
      <aside className="flex shrink-0 flex-col border-b border-slate-200 bg-white md:min-h-screen md:w-60 md:border-b-0 md:border-r">
        <div className="flex items-center gap-3 px-5 py-5 md:px-6">
          <div className="rounded-xl bg-orange-100 p-2.5 text-orange-700"><Truck size={21} /></div>
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-orange-700">Hume Freight</p>
            <p className="text-sm font-black text-slate-900">Customer Portal</p>
          </div>
        </div>
        <nav aria-label="Customer portal" className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:overflow-visible md:px-3 md:py-5">
          {portalNavigation.map(({ label, icon: Icon, view }) => (
            <button
              key={label}
              type="button"
              disabled={!view}
              aria-current={view === activeView ? 'page' : undefined}
              title={!view ? `${label} is not available in the portal yet` : undefined}
              onClick={() => view && setActiveView(view as 'quote' | 'quotes' | 'bookings')}
              className={`inline-flex shrink-0 items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition md:w-full ${
                view === activeView && (label === 'Get Quote' || label === 'My Quotes' || label === 'Bookings')
                  ? 'bg-orange-50 text-orange-800'
                  : view
                    ? 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    : 'cursor-not-allowed text-slate-400'
              }`}
            >
              <Icon size={17} />
              {label}
            </button>
          ))}
        </nav>
        <div className="hidden border-t border-slate-100 p-4 md:block">
          <p className="truncate text-sm font-bold text-slate-800">{profile?.customerName || 'Customer account'}</p>
          <p className="mt-0.5 truncate text-xs text-slate-500">{profile?.companyName || profile?.email || ''}</p>
          <button
            type="button"
            onClick={() => void signOut()}
            className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-slate-500 hover:text-slate-900"
          >
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-4 sm:px-6 lg:px-8">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-slate-400">Customer workspace</p>
            <h1 className="mt-0.5 text-xl font-black tracking-tight text-slate-900">
              {activeView === 'bookings' ? 'My Bookings' : activeView === 'quotes' ? 'My Quotes' : 'Freight quotes'}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 md:hidden"
          >
            <LogOut size={15} /><span>Sign out</span>
          </button>
        </header>

        <div className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6 sm:py-7 lg:px-8">
          {profileLoading ? (
            <div className="flex min-h-40 items-center justify-center gap-2 text-sm text-slate-500">
              <LoaderCircle size={18} className="animate-spin" /> Checking your customer account…
            </div>
          ) : profile ? (
            <>
              {activeView === 'bookings' ? (
                <section>
                  <div className="mb-5">
                    <p className="text-[11px] font-black uppercase tracking-[0.14em] text-orange-700">Booking activity</p>
                    <h2 className="mt-1 text-xl font-black text-slate-900">My Bookings</h2>
                    <p className="mt-1 text-sm text-slate-500">Track your booking requests and status updates from Hume Freight.</p>
                  </div>
                  {bookingsError && (
                    <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{bookingsError}</div>
                  )}
                  {bookingsLoading ? (
                    <div className="flex min-h-40 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white text-sm text-slate-500">
                      <LoaderCircle size={18} className="animate-spin" /> Loading your bookings…
                    </div>
                  ) : bookingRequests.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
                      <ClipboardList size={28} className="mx-auto mb-3 text-slate-400" />
                      <h3 className="font-bold text-slate-800">No bookings yet</h3>
                      <p className="mt-1 text-sm text-slate-500">Book a live carrier quote and your request will appear here.</p>
                      <button
                        type="button"
                        onClick={() => setActiveView('quote')}
                        className="mt-4 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-orange-700"
                      >
                        Get a quote
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {bookingRequests.map((booking) => {
                        const pickup = booking.shipment.pickup && typeof booking.shipment.pickup === 'object'
                          ? booking.shipment.pickup as Record<string, unknown>
                          : {};
                        const delivery = booking.shipment.delivery && typeof booking.shipment.delivery === 'object'
                          ? booking.shipment.delivery as Record<string, unknown>
                          : {};
                        const statusLabel = booking.status.charAt(0).toUpperCase() + booking.status.slice(1);
                        return (
                          <article key={booking.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div>
                                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                                  Reference {booking.referenceNumber || '—'}
                                </p>
                                <h3 className="mt-1 font-black text-slate-900">
                                  {booking.selectedQuote.carrier} · {booking.selectedQuote.service}
                                </h3>
                                <p className="mt-1 text-xs text-slate-500">{formatBookingDate(booking.submittedAt || booking.createdAt)}</p>
                              </div>
                              <span className={`rounded-full px-3 py-1 text-xs font-bold capitalize ${
                                booking.status === 'confirmed' || booking.status === 'completed'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : booking.status === 'rejected'
                                    ? 'bg-red-50 text-red-700'
                                    : 'bg-amber-50 text-amber-800'
                              }`}>
                                {statusLabel}
                              </span>
                            </div>
                            <div className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-3">
                              <div>
                                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Route</p>
                                <p className="mt-1 text-sm text-slate-700">
                                  {shipmentLocation({
                                    suburb: String(pickup.suburb || ''),
                                    state: String(pickup.state || ''),
                                    postcode: String(pickup.postcode || ''),
                                  })}
                                  <ArrowRight size={13} className="mx-1 inline text-orange-600" />
                                  {shipmentLocation({
                                    suburb: String(delivery.suburb || ''),
                                    state: String(delivery.state || ''),
                                    postcode: String(delivery.postcode || ''),
                                  })}
                                </p>
                              </div>
                              <div>
                                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Quoted price ex GST</p>
                                <p className="mt-1 text-sm font-bold text-slate-800">
                                  {booking.selectedQuote.priceEx === null ? '—' : money(booking.selectedQuote.priceEx)}
                                </p>
                              </div>
                              <div>
                                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Quoted price inc GST</p>
                                <p className="mt-1 text-sm font-bold text-slate-800">
                                  {booking.selectedQuote.priceInc === null ? '—' : money(booking.selectedQuote.priceInc)}
                                </p>
                              </div>
                            </div>
                            <details className="mt-4 border-t border-slate-100 pt-3">
                              <summary className="cursor-pointer text-sm font-bold text-slate-600">Sender and receiver details</summary>
                              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                                {(['sender', 'receiver'] as const).map((side) => {
                                  const party = booking[side];
                                  return (
                                    <div key={side} className="rounded-xl bg-slate-50 p-3">
                                      <p className="text-xs font-black uppercase tracking-wide text-slate-500">{side}</p>
                                      <p className="mt-2 text-sm font-bold text-slate-800">{party.contactName} · {party.businessName}</p>
                                      <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{party.address}</p>
                                      <p className="mt-1 text-xs text-slate-500">{party.phone} · {party.email}</p>
                                      {party.specialInstructions && <p className="mt-2 text-xs text-slate-500">Instructions: {party.specialInstructions}</p>}
                                    </div>
                                  );
                                })}
                              </div>
                            </details>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              ) : activeView === 'quotes' ? (
                <section>
                  <div className="mb-5">
                    <p className="text-[11px] font-black uppercase tracking-[0.14em] text-orange-700">Saved services</p>
                    <h2 className="mt-1 text-xl font-black text-slate-900">My Quotes</h2>
                    <p className="mt-1 text-sm text-slate-500">Saved live prices stay here until you submit a booking request.</p>
                  </div>
                  {bookingsError && (
                    <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{bookingsError}</div>
                  )}
                  {bookingsLoading ? (
                    <div className="flex min-h-40 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white text-sm text-slate-500">
                      <LoaderCircle size={18} className="animate-spin" /> Loading your saved quotes…
                    </div>
                  ) : savedQuotes.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
                      <FileClock size={28} className="mx-auto mb-3 text-slate-400" />
                      <h3 className="font-bold text-slate-800">No saved quotes yet</h3>
                      <p className="mt-1 text-sm text-slate-500">Get live carrier prices, then save a service to find it here.</p>
                      <button
                        type="button"
                        onClick={() => setActiveView('quote')}
                        className="mt-4 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-orange-700"
                      >
                        Get a live quote
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {savedQuotes.map((quote) => {
                        const pickup = quote.shipment.pickup && typeof quote.shipment.pickup === 'object'
                          ? quote.shipment.pickup as Record<string, unknown>
                          : {};
                        const delivery = quote.shipment.delivery && typeof quote.shipment.delivery === 'object'
                          ? quote.shipment.delivery as Record<string, unknown>
                          : {};
                        const items = Array.isArray(quote.shipment.items) ? quote.shipment.items : [];
                        const pickupLocation = [pickup.address, pickup.suburb, pickup.state, pickup.postcode].map((part) => String(part || '')).filter(Boolean).join(', ') || 'Not specified';
                        const deliveryLocation = [delivery.address, delivery.suburb, delivery.state, delivery.postcode].map((part) => String(part || '')).filter(Boolean).join(', ') || 'Not specified';
                        return (
                          <article key={quote.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                            <div className="flex flex-wrap items-start justify-between gap-4">
                              <div className="min-w-0">
                                <p className="text-xs font-bold uppercase tracking-wide text-orange-700">
                                  Reference {quote.referenceNumber || '—'}
                                </p>
                                <h3 className="mt-1 font-black text-slate-900">
                                  {quote.selectedQuote.carrier} · {quote.selectedQuote.service}
                                </h3>
                                <p className="mt-1 text-xs text-slate-500">Quote date: {formatBookingDate(quote.createdAt)}</p>
                              </div>
                              <button
                                type="button"
                                onClick={() => navigate(`/customer/booking/${quote.id}`)}
                                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-orange-700"
                              >
                                Want to book? Book Now <ArrowRight size={16} />
                              </button>
                            </div>
                            <div className="mt-4 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-4">
                              <div className="sm:col-span-2">
                                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Pickup → Delivery</p>
                                <p className="mt-1 text-sm text-slate-700">
                                  {pickupLocation}
                                  <ArrowRight size={13} className="mx-1 inline text-orange-600" />
                                  {deliveryLocation}
                                </p>
                              </div>
                              <div>
                                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Customer price ex GST</p>
                                <p className="mt-1 text-sm font-bold text-slate-800">
                                  {quote.selectedQuote.priceEx === null ? '—' : money(quote.selectedQuote.priceEx)}
                                </p>
                              </div>
                              <div>
                                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Customer price inc GST</p>
                                <p className="mt-1 text-sm font-bold text-slate-800">
                                  {quote.selectedQuote.priceInc === null ? '—' : money(quote.selectedQuote.priceInc)}
                                </p>
                              </div>
                            </div>
                            <div className="mt-3 border-t border-slate-100 pt-3">
                              <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                                {String(quote.shipment.freightType || 'General Freight')} · {items.length} shipment line{items.length === 1 ? '' : 's'}
                              </p>
                              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                                {items.map((value, index) => {
                                  const item = value && typeof value === 'object' && !Array.isArray(value)
                                    ? value as Record<string, unknown>
                                    : {};
                                  return (
                                    <span key={`${quote.id}-${index}`} className="text-xs text-slate-600">
                                      {String(item.quantity ?? item.qty ?? 1)} × {String(item.type || 'Item')} · {String(item.weight ?? 0)} kg
                                    </span>
                                  );
                                })}
                              </div>
                              {quote.selectedQuote.transit && (
                                <p className="mt-2 text-xs text-slate-500">Estimated transit: {quote.selectedQuote.transit}</p>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              ) : (
                <>
              <section className="mb-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                <div className="flex items-center gap-2">
                  <ShieldCheck size={17} className="text-orange-600" />
                  <h2 className="font-bold text-slate-900">Your saved carrier margins</h2>
                </div>
                {profile.carrierMargins === null ? (
                  <p role="alert" className="mt-3 text-sm text-amber-800">
                    Saved margins could not be loaded. Refresh the portal or contact Hume Freight.
                  </p>
                ) : profile.carrierMargins.length ? (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {profile.carrierMargins.map((margin, index) => (
                      <div key={`${margin.carrierName}-${margin.serviceName}-${index}`} className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-slate-800">{margin.carrierName}</p>
                          <p className="truncate text-xs text-slate-500">{margin.serviceName}</p>
                        </div>
                        <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-xs font-black text-slate-700">{margin.marginPercentage}%</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-slate-500">No carrier margins have been configured for your account.</p>
                )}
              </section>

              {!searchAttempted && (
                <section id="dashboard" className="mb-5 flex items-start gap-3 rounded-2xl border border-orange-100 bg-orange-50 p-4 sm:p-5">
                  <ShieldCheck size={20} className="mt-0.5 shrink-0 text-orange-700" />
                  <div>
                    <h2 className="font-bold text-slate-900">Compare live freight services</h2>
                    <p className="mt-1 text-sm leading-6 text-slate-600">
                      Enter your shipment details to compare live carrier prices for your account. Quote requests are reviewed by the Hume Freight team; nothing is booked or dispatched automatically.
                    </p>
                  </div>
                </section>
              )}

              {searchAttempted && shipment && (
                <section id="dashboard" className="mb-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:px-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-black uppercase tracking-[0.12em] text-slate-400">Shipment details</p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold text-slate-800">
                        <span>{shipmentLocation(shipment.pickup)}</span>
                        <ArrowRight size={15} className="text-orange-600" />
                        <span>{shipmentLocation(shipment.delivery)}</span>
                      </div>
                      <p className="mt-1.5 text-xs text-slate-500">
                        Ref: {referenceNumber || '—'} · {shipment.freightType} · {shipment.items.length} item line{shipment.items.length === 1 ? '' : 's'}
                        {shipment.items.length > 0 && ` · ${shipment.items.reduce((weight, item) => weight + item.qty * item.weight, 0).toLocaleString('en-AU')} kg total`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingShipment((editing) => !editing)}
                      className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:border-orange-300 hover:text-orange-700"
                    >
                      {editingShipment ? 'Hide shipment form' : 'Edit shipment'}
                    </button>
                  </div>
                </section>
              )}

              <section id="get-quote" className={`overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm ${searchAttempted && !editingShipment ? 'hidden' : ''}`}>
                <div className="border-b border-slate-100 px-4 py-4 sm:px-6">
                  <h2 className="text-lg font-black text-slate-900">{searchAttempted ? 'Update your shipment' : 'Shipment details'}</h2>
                  <p className="mt-1 text-sm text-slate-500">Search current carrier availability and customer pricing.</p>
                </div>
                <div className="border-b border-slate-100 px-4 py-4 sm:px-6">
                  <label htmlFor="customer-reference-number" className="block text-sm font-bold text-slate-700">
                    Your reference number <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="customer-reference-number"
                    type="text"
                    required
                    maxLength={100}
                    value={referenceNumber}
                    onChange={(event) => {
                      const nextReference = event.target.value;
                      setReferenceNumber(nextReference);
                      referenceNumberRef.current = nextReference;
                      if (searchAttempted) {
                        setSearchAttempted(false);
                        setShipment(null);
                        setQuotes([]);
                        setQuoteError('');
                      }
                    }}
                    placeholder="Enter your purchase order or shipment reference"
                    className="mt-1.5 w-full max-w-xl rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:ring-4 focus:ring-orange-100"
                  />
                </div>
                <div
                  ref={quoteFormRef}
                  className="customer-portal-quote-form min-w-0"
                  onChangeCapture={() => {
                    if (searchAttempted) setEditingShipment(true);
                    setQuotes([]);
                    setQuoteError('');
                  }}
                  onClickCapture={(event) => {
                    const target = event.target instanceof Element ? event.target.closest('button, a') : null;
                    if (!target) return;
                    const label = `${target.textContent || ''} ${target.getAttribute('aria-label') || ''}`.toLowerCase();
                    if (/\b(book|booking|dispatch)\b/.test(label)) {
                      event.preventDefault();
                      event.stopPropagation();
                      setActiveView('quotes');
                      toast.error('Save this service first. Book Now from My Quotes opens the booking details form.');
                    } else if (
                      quoteSearchInProgressRef.current &&
                      /\b(get|search|calculate|retry)\b/.test(label) &&
                      /\b(quote|quotes|rate|rates|price|prices)\b/.test(label)
                    ) {
                      event.preventDefault();
                      event.stopPropagation();
                    }
                  }}
                  onSubmitCapture={(event) => {
                    if (quoteSearchInProgressRef.current) {
                      event.preventDefault();
                      event.stopPropagation();
                    }
                  }}
                >
                  <RateQuoting />
                </div>
              </section>

              {quoteError && !allQuotesUnavailable && (
                <div role="status" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  {quoteError}
                </div>
              )}

              {searchAttempted && !editingShipment && (
                <section id="my-quotes" className="mt-5">
                  <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-black uppercase tracking-[0.14em] text-orange-700">Live carrier results</p>
                      <h2 className="mt-1 text-xl font-black text-slate-900">Available services</h2>
                    </div>
                    <p className="text-xs text-slate-500">{pricedQuotes.length} priced service{pricedQuotes.length === 1 ? '' : 's'}</p>
                  </div>

                  {searching ? (
                    <div className="flex min-h-40 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white text-sm text-slate-500">
                      <LoaderCircle size={18} className="animate-spin" /> Checking live carrier prices…
                    </div>
                  ) : allQuotesUnavailable ? (
                    <div role="status" className="rounded-2xl border border-amber-200 bg-white p-6 text-center shadow-sm sm:p-8">
                      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-amber-50 text-amber-700">
                        <Truck size={21} />
                      </div>
                      <h3 className="mt-3 text-lg font-black text-slate-900">No carrier prices available</h3>
                      <p className="mx-auto mt-1 max-w-lg text-sm leading-6 text-slate-600">
                        {quoteError || 'None of the carriers returned a price for this shipment. Try searching again or contact our team for help.'}
                      </p>
                      <button
                        type="button"
                        onClick={retrySearch}
                        className="mt-4 inline-flex items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-orange-700"
                      >
                        <RefreshCw size={15} /> Retry search
                      </button>
                      {quotes.length > 0 && (
                        <div className="mx-auto mt-5 grid w-full max-w-4xl gap-3 text-left sm:grid-cols-2 lg:grid-cols-3">
                          {quotes.map((quote, index) => (
                            <article
                              key={`${quote.quoteToken || `${quote.carrier}-${quote.service}`}-${index}`}
                              className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                            >
                              <p className="truncate font-bold text-slate-900">{quote.carrier}</p>
                              <p className="mt-1 truncate text-sm text-slate-500">{quote.service}</p>
                              <span className="mt-3 inline-flex rounded-full bg-white px-2.5 py-1 text-xs font-bold text-slate-600 ring-1 ring-slate-200">
                                No Quote
                              </span>
                            </article>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                        {quotes.map((quote, index) => {
                          const priceAvailable = quote.priceAvailable &&
                            (quote.priceInc !== null || quote.priceEx !== null);
                          const isBest = Boolean(priceAvailable && bestQuote === quote);
                          return (
                            <article
                              key={`${quote.quoteToken || `${quote.carrier}-${quote.service}`}-${index}`}
                              className={`relative rounded-2xl border bg-white p-4 shadow-sm transition ${isBest ? 'border-emerald-300' : 'border-slate-200'}`}
                            >
                              {isBest && (
                                <span className="absolute right-3 top-3 rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-emerald-700">
                                  Best price
                                </span>
                              )}
                              <div className="min-w-0 pr-2">
                                <p className="truncate font-bold text-slate-900">{quote.carrier}</p>
                                <p className="mt-1 truncate text-sm text-slate-500">{quote.service}</p>
                              </div>
                              {priceAvailable ? (
                                <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
                                  <div className="flex items-baseline justify-between gap-2">
                                    <span className="text-xs text-slate-500">Ex GST</span>
                                    <span className="text-lg font-black tracking-tight text-slate-900">
                                      {quote.priceEx === null ? '—' : money(quote.priceEx)}
                                    </span>
                                  </div>
                                  <div className="flex items-baseline justify-between gap-2">
                                    <span className="text-xs text-slate-500">Inc GST</span>
                                    <span className="text-base font-bold text-slate-800">
                                      {quote.priceInc === null ? '—' : money(quote.priceInc)}
                                    </span>
                                  </div>
                                  <p className="flex items-center gap-1.5 pt-1 text-xs text-slate-500">
                                    <PackageCheck size={14} className="text-slate-400" />
                                    ETA: {quote.transit || 'Not provided'}
                                  </p>
                                  <button
                                    type="button"
                                    disabled={!quote.quoteToken || !shipment || savedQuoteTokens.has(quote.quoteToken) || Boolean(savingQuoteToken)}
                                    onClick={() => void saveQuote(quote)}
                                    className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2.5 text-sm font-bold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    {savingQuoteToken === quote.quoteToken
                                      ? <LoaderCircle size={15} className="animate-spin" />
                                      : <CircleCheck size={15} />}
                                    {savedQuoteTokens.has(quote.quoteToken || '') ? 'Saved to My Quotes' : 'Save Quote'}
                                  </button>
                                </div>
                              ) : (
                                <div className="mt-4 border-t border-slate-100 pt-3">
                                  <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">No Quote</span>
                                  {quote.transit && <p className="mt-3 text-xs text-slate-500">ETA: {quote.transit}</p>}
                                </div>
                              )}
                            </article>
                          );
                        })}
                    </div>
                  )}
                </section>
              )}
                </>
              )}
            </>
          ) : (
            <section className="rounded-2xl border border-red-200 bg-white p-6 text-center">
              <h2 className="font-bold text-slate-900">Customer account unavailable</h2>
              <p className="mt-2 text-sm text-slate-600">{quoteError || 'Contact Hume Freight to restore your portal access.'}</p>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
