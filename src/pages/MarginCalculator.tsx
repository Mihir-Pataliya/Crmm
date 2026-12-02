import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Calculator, Eye, LoaderCircle, Save, Trash2, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { toast } from '../lib/toast';
import {
  createMarginCalculation,
  deleteMarginCalculation,
  listMarginCalculations,
  type SavedMarginCalculation,
} from '../services/marginCalculations';
import {
  calculateMargin,
  type MarginCalculationInput,
} from '../utils/marginCalculator';

const EMPTY_FORM = {
  carrierName: '',
  carrierPrice: '',
  marginPercentage: '',
};

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-AU', {
    style: 'currency',
    currency: 'AUD',
  }).format(value);
}

function formatDate(value: unknown): string {
  if (!value) return '—';
  const date = typeof value === 'object' && value !== null && 'toDate' in value &&
    typeof value.toDate === 'function'
    ? value.toDate()
    : new Date(value as string | number);
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.';
}

export default function MarginCalculator() {
  const { user } = useAuth();
  const [form, setForm] = useState(EMPTY_FORM);
  const [calculations, setCalculations] = useState<SavedMarginCalculation[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [viewing, setViewing] = useState<SavedMarginCalculation | null>(null);

  const numericInput: MarginCalculationInput = {
    carrierName: form.carrierName,
    carrierPrice: Number(form.carrierPrice),
    marginPercentage: Number(form.marginPercentage),
  };
  const canCalculate = Boolean(
    form.carrierName.trim() && form.carrierPrice.trim() && form.marginPercentage.trim(),
  ) &&
    numericInput.carrierPrice > 0 &&
    numericInput.marginPercentage >= 0;
  const breakdown = canCalculate ? calculateMargin(numericInput) : null;

  const refreshHistory = useCallback(async () => {
    try {
      setCalculations(await listMarginCalculations());
      setHistoryError('');
    } catch (error) {
      console.error('[MarginCalculator] Failed to load history:', error);
      setHistoryError(`Calculation history could not be loaded: ${errorMessage(error)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    void listMarginCalculations()
      .then((history) => {
        if (!active) return;
        setCalculations(history);
        setHistoryError('');
      })
      .catch((error: unknown) => {
        console.error('[MarginCalculator] Failed to load history:', error);
        if (active) setHistoryError(`Calculation history could not be loaded: ${errorMessage(error)}`);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [user]);

  function setField(key: keyof typeof EMPTY_FORM, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || saving) return;

    const input: MarginCalculationInput = {
      carrierName: form.carrierName.trim(),
      carrierPrice: Number(form.carrierPrice),
      marginPercentage: Number(form.marginPercentage),
    };
    if (!form.carrierPrice.trim() || !form.marginPercentage.trim()) {
      toast.error('Enter both the carrier price and margin percentage.');
      return;
    }

    setSaving(true);
    try {
      await createMarginCalculation(input, user.uid);
      setForm(EMPTY_FORM);
      await refreshHistory();
      toast.success('Saved Successfully');
    } catch (error) {
      console.error('[MarginCalculator] Failed to save calculation:', error);
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(calculation: SavedMarginCalculation) {
    if (!window.confirm(`Delete the calculation for ${calculation.carrierName}?`)) return;
    try {
      await deleteMarginCalculation(calculation.calculationId);
      await refreshHistory();
      toast.success('Calculation deleted.');
    } catch (error) {
      console.error('[MarginCalculator] Failed to delete calculation:', error);
      toast.error(errorMessage(error));
    }
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
      <header className="mb-6">
        <div className="mb-2 flex items-center gap-2 text-sm font-bold text-blue-700">
          <Calculator size={17} /> Freight pricing
        </div>
        <h1 className="text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">Margin Calculator</h1>
        <p className="mt-1 text-sm text-slate-500">Add your profit margin to a carrier price, excluding GST.</p>
      </header>

      <form onSubmit={handleSave} className="mb-8 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-600">Carrier Name *</span>
            <input
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
              value={form.carrierName}
              onChange={(event) => setField('carrierName', event.target.value)}
              placeholder="e.g. Northline"
              required
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-600">Carrier Price (excluding GST) *</span>
            <input
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
              type="number"
              min="0.01"
              step="0.01"
              value={form.carrierPrice}
              onChange={(event) => setField('carrierPrice', event.target.value)}
              placeholder="1000.00"
              required
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-slate-600">Margin Percentage (%) *</span>
            <input
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
              type="number"
              min="0"
              step="0.01"
              value={form.marginPercentage}
              onChange={(event) => setField('marginPercentage', event.target.value)}
              placeholder="20"
              required
            />
          </label>
        </div>

        <div className="mt-5 grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-3">
          <div>
            <div className="text-xs font-bold text-slate-500">Margin Amount</div>
            <div className="mt-1 text-lg font-bold text-slate-900">
              {formatCurrency(breakdown?.marginAmount ?? 0)}
            </div>
          </div>
          <div className="sm:col-span-2">
            <div className="text-xs font-bold uppercase tracking-wide text-emerald-700">Final Selling Price (excluding GST)</div>
            <div className="mt-1 text-3xl font-black tracking-tight text-emerald-700">
              {formatCurrency(breakdown?.finalSellingPrice ?? 0)}
            </div>
          </div>
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-extrabold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saving ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
            {saving ? 'Saving…' : 'Save Calculation'}
          </button>
        </div>
      </form>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 p-4 sm:p-5">
          <h2 className="text-lg font-extrabold text-slate-900">Calculation History</h2>
        </div>
        {historyError && (
          <div role="alert" className="m-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {historyError}
          </div>
        )}
        {loading ? (
          <div className="flex min-h-40 items-center justify-center gap-2 text-sm font-semibold text-slate-500">
            <LoaderCircle size={18} className="animate-spin" /> Loading calculations…
          </div>
        ) : calculations.length === 0 ? (
          <div className="flex min-h-40 items-center justify-center px-6 text-center text-sm text-slate-500">
            No saved calculations yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[850px] text-left text-sm">
              <thead className="bg-slate-50 text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Carrier</th>
                  <th className="px-4 py-3 text-right">Carrier Price</th>
                  <th className="px-4 py-3 text-right">Margin %</th>
                  <th className="px-4 py-3 text-right">Margin Amount</th>
                  <th className="px-4 py-3 text-right">Selling Price</th>
                  <th className="px-4 py-3">Calculation Date</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {calculations.map((calculation) => (
                  <tr key={calculation.calculationId}>
                    <td className="px-4 py-3 font-bold text-slate-900">{calculation.carrierName}</td>
                    <td className="px-4 py-3 text-right">{formatCurrency(calculation.carrierPrice)}</td>
                    <td className="px-4 py-3 text-right">{calculation.marginPercentage}%</td>
                    <td className="px-4 py-3 text-right">{formatCurrency(calculation.marginAmount)}</td>
                    <td className="px-4 py-3 text-right font-extrabold text-emerald-700">{formatCurrency(calculation.finalSellingPrice)}</td>
                    <td className="px-4 py-3">{formatDate(calculation.createdAt)}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          aria-label={`View ${calculation.carrierName} calculation`}
                          onClick={() => setViewing(calculation)}
                          className="rounded-lg p-2 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                        >
                          <Eye size={16} />
                        </button>
                        {calculation.createdBy === user?.uid && (
                          <button
                            type="button"
                            aria-label={`Delete ${calculation.carrierName} calculation`}
                            onClick={() => void handleDelete(calculation)}
                            className="rounded-lg p-2 text-red-500 hover:bg-red-50"
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {viewing && (
        <div
          className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-950/50 p-4"
          role="presentation"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setViewing(null); }}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="margin-calculation-title" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <div className="mb-4 flex items-start justify-between">
              <div>
                <h2 id="margin-calculation-title" className="text-lg font-black text-slate-900">Calculation Details</h2>
                <p className="text-sm text-slate-500">{viewing.carrierName}</p>
              </div>
              <button type="button" aria-label="Close details" onClick={() => setViewing(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">
                <X size={18} />
              </button>
            </div>
            <dl className="space-y-3 text-sm">
              <Detail label="Carrier Price" value={formatCurrency(viewing.carrierPrice)} />
              <Detail label="Margin Percentage" value={`${viewing.marginPercentage}%`} />
              <Detail label="Margin Amount" value={formatCurrency(viewing.marginAmount)} />
              <Detail label="Final Selling Price" value={formatCurrency(viewing.finalSellingPrice)} />
              <Detail label="Calculation Date" value={formatDate(viewing.createdAt)} />
            </dl>
          </div>
        </div>
      )}
    </main>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 border-b border-slate-100 pb-2">
      <dt className="font-semibold text-slate-500">{label}</dt>
      <dd className="text-right font-bold text-slate-900">{value}</dd>
    </div>
  );
}
