import { ArrowLeft, Truck } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { OneWorldBookNowAction } from '../components/quotes/OneWorldBookNowAction';

interface OneWorldBookingRouteState {
  quote: Record<string, unknown>;
  shipment: Record<string, unknown>;
  items: Record<string, unknown>[];
  quoteIdentity: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export default function OneWorldBookingPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as Partial<OneWorldBookingRouteState> | null;

  if (
    !state ||
    !isRecord(state.quote) ||
    !isRecord(state.shipment) ||
    !Array.isArray(state.items) ||
    typeof state.quoteIdentity !== 'string'
  ) {
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-slate-50 p-4">
        <section className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-orange-100 text-orange-700">
            <Truck size={20} />
          </div>
          <h1 className="mt-4 text-xl font-black text-slate-900">Booking details unavailable</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Open Book Now from a selected One World quote so its shipment details can be carried into this page.
          </p>
          <button
            type="button"
            onClick={() => navigate('/quotes', { replace: true })}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white"
          >
            <ArrowLeft size={16} /> Return to Quotes
          </button>
        </section>
      </main>
    );
  }

  return (
    <OneWorldBookNowAction
      quote={state.quote}
      shipment={state.shipment}
      items={state.items}
      quoteIdentity={state.quoteIdentity}
      isBookingPage
      onBack={() => navigate(-1)}
    />
  );
}
