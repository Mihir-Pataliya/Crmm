import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Clock3,
  FilePlus2,
  History,
  LoaderCircle,
  MapPin,
  Package,
  RefreshCw,
  Search,
  Trash2,
  Truck,
  X
} from 'lucide-react';
import { collection, db, limit, onSnapshot, query, where } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { toast } from '../../lib/toast';
import {
  createDraftQuoteFromHistory,
  deleteLiveQuoteSearch,
  formatLocation,
  type LiveQuoteSearchRecord,
  type SearchHistoryQuoteSnapshot
} from '../../services/liveQuoteSearchHistory';

interface LiveQuoteSearchHistoryModalProps {
  open: boolean;
  onClose: () => void;
  onSearchAgain: (record: LiveQuoteSearchRecord) => void;
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Just now';
  return date.toLocaleString('en-AU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function formatMoney(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `$${value.toFixed(2)}`;
}

export function LiveQuoteSearchHistoryModal({ open, onClose, onSearchAgain }: LiveQuoteSearchHistoryModalProps) {
  const { user } = useAuth();
  const [records, setRecords] = useState<LiveQuoteSearchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [selectedQuoteIdx, setSelectedQuoteIdx] = useState(0);

  const [creatingDraft, setCreatingDraft] = useState(false);
  const [draftSavedId, setDraftSavedId] = useState('');
  const [deletingId, setDeletingId] = useState('');

  useEffect(() => {
    if (!open || !user?.uid) return;
    const unsubscribe = onSnapshot(
      query(collection(db, 'live_quote_searches'), where('userId', '==', user.uid), limit(200)),
      (snapshot) => {
        const loaded = snapshot.docs
          .map((document) => ({
            id: document.id,
            ...(document.data() as Omit<LiveQuoteSearchRecord, 'id'>)
          }))
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        setRecords(loaded);
        setLoading(false);
        setLoadError('');
      },
      (error) => {
        console.error('[Live Quote Search History] Failed to load:', error);
        setLoadError('Could not load your search history. Check your connection and permissions.');
        setLoading(false);
      }
    );
    return unsubscribe;
  }, [open, user?.uid]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return records;
    return records.filter((rec) => {
      const pickup = formatLocation(rec.pickup).toLowerCase();
      const delivery = formatLocation(rec.delivery).toLowerCase();
      const freight = (rec.freightType || '').toLowerCase();
      const carriers = (rec.quotes || []).map((item) => `${item.carrier} ${item.service}`.toLowerCase()).join(' ');
      return pickup.includes(q) || delivery.includes(q) || freight.includes(q) || carriers.includes(q);
    });
  }, [records, searchQuery]);

  const selectedRecord = useMemo(() => {
    if (filteredRecords.length === 0) return null;
    return filteredRecords.find((r) => r.id === selectedId) || filteredRecords[0];
  }, [filteredRecords, selectedId]);

  function handleSelectRecord(record: LiveQuoteSearchRecord) {
    setSelectedId(record.id);
    setSelectedQuoteIdx(0);
    setDraftSavedId('');
  }

  function handleSearchAgain() {
    if (!selectedRecord) return;
    onSearchAgain(selectedRecord);
  }

  async function handleUseAsDraftQuote() {
    if (!selectedRecord || !user?.uid || creatingDraft) return;
    setCreatingDraft(true);
    try {
      const sourceQuotes = selectedRecord.quotes || [];
      const chosen = sourceQuotes[selectedQuoteIdx] || sourceQuotes[0] || null;
      const draftId = await createDraftQuoteFromHistory(selectedRecord, user, chosen);
      setDraftSavedId(draftId);
      toast.success('Draft quotation created in Saved Quotes.');
    } catch (error) {
      console.error('[Live Quote Search History] Draft quote creation failed:', error);
      toast.error('Could not create draft quotation. Please try again.');
    } finally {
      setCreatingDraft(false);
    }
  }

  async function handleDelete(recordId: string) {
    setDeletingId(recordId);
    try {
      await deleteLiveQuoteSearch(recordId);
      if (selectedId === recordId) {
        setSelectedId('');
      }
      toast.success('Search history entry removed.');
    } catch (error) {
      console.error('[Live Quote Search History] Delete failed:', error);
      toast.error('Could not delete search history entry.');
    } finally {
      setDeletingId('');
    }
  }

  if (!open) return null;

  const isLoadingList = Boolean(user?.uid) && loading && records.length === 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-[2px] sm:p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="search-history-modal-title"
        className="flex h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-indigo-100 p-2.5 text-indigo-700">
              <History size={20} />
            </span>
            <div>
              <h2 id="search-history-modal-title" className="text-lg font-black text-slate-950">
                Live Quoting Search History
              </h2>
              <p className="text-xs font-medium text-slate-500">
                Saved snapshots of your previous rate searches. Opening history does not call carrier APIs.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Search History"
            className="rounded-xl p-2 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)]">
          {/* Left: Searchable History List */}
          <aside className="flex min-h-0 flex-col border-b border-slate-200 bg-slate-50/40 lg:border-b-0 lg:border-r">
            <div className="border-b border-slate-200 p-3.5">
              <div className="relative">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search suburb, postcode, carrier…"
                  aria-label="Search history"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-8 text-sm font-medium text-slate-800 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-2">
              {loadError && (
                <p role="alert" className="rounded-xl bg-rose-50 p-3 text-xs font-medium text-rose-700">
                  {loadError}
                </p>
              )}

              {isLoadingList ? (
                <div className="flex items-center justify-center gap-2 py-12 text-sm font-semibold text-slate-500">
                  <LoaderCircle size={17} className="animate-spin text-indigo-600" /> Loading history…
                </div>
              ) : filteredRecords.length === 0 ? (
                <div className="px-4 py-12 text-center">
                  <History size={28} className="mx-auto text-slate-300" />
                  <p className="mt-3 text-sm font-bold text-slate-700">
                    {searchQuery.trim() ? 'No matching searches' : 'No search history yet'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {searchQuery.trim()
                      ? 'Try another suburb, postcode, or carrier keyword.'
                      : 'Your live quoting searches will be saved here automatically.'}
                  </p>
                </div>
              ) : (
                filteredRecords.map((rec) => {
                  const isSelected = selectedRecord?.id === rec.id;
                  const lowestQuote = rec.quotes?.[0];
                  return (
                    <button
                      key={rec.id}
                      type="button"
                      onClick={() => handleSelectRecord(rec)}
                      className={`w-full rounded-xl border p-3.5 text-left transition ${
                        isSelected
                          ? 'border-indigo-300 bg-indigo-50/70 shadow-sm'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-xs font-black text-slate-900">
                            <span className="truncate">{formatLocation(rec.pickup)}</span>
                            <ArrowRight size={12} className="shrink-0 text-slate-400" />
                            <span className="truncate">{formatLocation(rec.delivery)}</span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-500">
                            <span>{rec.freightType || 'Freight'}</span>
                            <span>•</span>
                            <span>{rec.totalItems || rec.items?.length || 1} item(s)</span>
                            {rec.totalWeight > 0 && (
                              <>
                                <span>•</span>
                                <span>{rec.totalWeight} kg</span>
                              </>
                            )}
                          </div>
                        </div>
                        {lowestQuote && (
                          <span className="shrink-0 rounded-lg bg-slate-100 px-2 py-1 text-xs font-black text-slate-800">
                            {formatMoney(lowestQuote.priceInc ?? lowestQuote.priceEx)}
                          </span>
                        )}
                      </div>
                      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <Clock3 size={11} /> {formatDateTime(rec.createdAt)}
                        </span>
                        <span>{rec.quotes?.length || 0} rate(s)</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right: Detail View */}
          <main className="min-h-0 overflow-y-auto p-5 sm:p-6">
            {!selectedRecord ? (
              <div className="flex h-full flex-col items-center justify-center text-center text-slate-400">
                <History size={36} className="text-slate-300" />
                <p className="mt-3 text-sm font-bold text-slate-600">Select a search from the left</p>
                <p className="mt-1 max-w-sm text-xs text-slate-500">
                  View original shipment details, historical carrier prices, run a fresh search, or create a draft quote.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {/* Required Warning Banner */}
                <div
                  role="alert"
                  className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900"
                >
                  <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600" />
                  <div className="text-xs sm:text-sm">
                    <p className="font-black">Prices shown are from the original search and may have changed.</p>
                    <p className="mt-0.5 text-amber-800/90">
                      Captured on {formatDateTime(selectedRecord.createdAt)}. Click <strong>Search Again</strong> to fetch current live carrier rates.
                    </p>
                  </div>
                </div>

                {/* Actions Header */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-black text-slate-950">
                      {formatLocation(selectedRecord.pickup)} → {formatLocation(selectedRecord.delivery)}
                    </h3>
                    <p className="text-xs font-medium text-slate-500">
                      Searched by {selectedRecord.userName || selectedRecord.userEmail || 'Employee'} • {formatDateTime(selectedRecord.createdAt)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSearchAgain}
                      className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-black text-white shadow-sm transition hover:bg-indigo-700 sm:text-sm"
                    >
                      <RefreshCw size={15} />
                      Search Again
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleUseAsDraftQuote()}
                      disabled={creatingDraft}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-black text-slate-800 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
                    >
                      {creatingDraft ? <LoaderCircle size={15} className="animate-spin" /> : <FilePlus2 size={15} />}
                      Use as Draft Quote
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDelete(selectedRecord.id)}
                      disabled={deletingId === selectedRecord.id}
                      aria-label="Delete search history entry"
                      title="Delete search history entry"
                      className="rounded-xl border border-slate-200 p-2.5 text-slate-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>

                {draftSavedId && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-800 sm:text-sm">
                    <span>Draft quotation created without calling carrier APIs.</span>
                    <Link
                      to="/saved-quotes"
                      onClick={onClose}
                      className="inline-flex items-center gap-1 font-black text-emerald-900 underline"
                    >
                      Open Saved Quotes <ArrowRight size={14} />
                    </Link>
                  </div>
                )}

                {/* Shipment Details Card */}
                <div className="grid gap-4 rounded-2xl border border-slate-200 bg-slate-50/50 p-4 sm:grid-cols-2">
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-slate-500">
                      <MapPin size={13} className="text-indigo-600" /> Pickup Location
                    </div>
                    <p className="text-sm font-bold text-slate-900">{formatLocation(selectedRecord.pickup)}</p>
                    {(selectedRecord.pickup.addressType || selectedRecord.pickup.equipment) && (
                      <p className="text-xs text-slate-500">
                        {[selectedRecord.pickup.addressType, selectedRecord.pickup.equipment].filter(Boolean).join(' • ')}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-slate-500">
                      <MapPin size={13} className="text-emerald-600" /> Delivery Location
                    </div>
                    <p className="text-sm font-bold text-slate-900">{formatLocation(selectedRecord.delivery)}</p>
                    {(selectedRecord.delivery.addressType || selectedRecord.delivery.equipment) && (
                      <p className="text-xs text-slate-500">
                        {[selectedRecord.delivery.addressType, selectedRecord.delivery.equipment].filter(Boolean).join(' • ')}
                      </p>
                    )}
                  </div>

                  <div className="sm:col-span-2 border-t border-slate-200 pt-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-slate-500">
                        <Package size={13} className="text-indigo-600" /> Freight & Items ({selectedRecord.freightType})
                      </span>
                      <span className="text-xs font-bold text-slate-600">
                        Total: {selectedRecord.totalItems} item(s) • {selectedRecord.totalWeight} kg
                      </span>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {(selectedRecord.items || []).map((item, idx) => (
                        <div key={idx} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
                          <span className="font-black text-slate-900">
                            {item.qty} × {item.type}
                          </span>{' '}
                          — {item.weight} kg ({item.length} × {item.width} × {item.height} cm)
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Original Snapshot Prices */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-slate-600">
                      <Truck size={14} /> Original Carrier Prices ({selectedRecord.quotes?.length || 0})
                    </h4>
                    <span className="text-[11px] font-medium text-slate-400">
                      Click a rate to use it for Draft Quote
                    </span>
                  </div>
                  <QuoteSnapshotList
                    quotes={selectedRecord.quotes || []}
                    selectedIndex={selectedQuoteIdx}
                    onSelect={setSelectedQuoteIdx}
                  />
                </div>
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}

function QuoteSnapshotList({
  quotes,
  selectedIndex,
  onSelect,
  highlightFresh = false
}: {
  quotes: SearchHistoryQuoteSnapshot[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  highlightFresh?: boolean;
}) {
  if (!quotes.length) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center text-xs font-medium text-slate-500">
        No carrier prices were returned for this search.
      </div>
    );
  }

  return (
    <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
      {quotes.map((q, idx) => {
        const isSelected = selectedIndex === idx;
        return (
          <button
            key={`${q.carrier}-${q.service}-${idx}`}
            type="button"
            onClick={() => onSelect(idx)}
            className={`flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition ${
              isSelected
                ? 'bg-indigo-50/80'
                : highlightFresh
                  ? 'bg-emerald-50/20 hover:bg-emerald-50/40'
                  : 'hover:bg-slate-50'
            }`}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-black text-slate-900">{q.carrier}</span>
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">
                  {q.service}
                </span>
              </div>
              {q.transit && <p className="mt-0.5 text-xs text-slate-500">Transit: {q.transit}</p>}
            </div>

            <div className="text-right">
              <p className="text-sm font-black text-slate-950">
                {formatMoney(q.priceInc ?? q.priceEx)}{' '}
                <span className="text-[10px] font-bold text-slate-500">
                  {q.priceInc !== null ? 'inc GST' : 'ex GST'}
                </span>
              </p>
              {q.priceEx !== null && q.priceInc !== null && (
                <p className="text-[11px] font-medium text-slate-400">
                  {formatMoney(q.priceEx)} ex GST
                </p>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}
