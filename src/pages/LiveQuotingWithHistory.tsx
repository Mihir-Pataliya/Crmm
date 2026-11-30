import { useEffect, useRef, useState } from 'react';
import { History, Sparkles, X } from 'lucide-react';
import RateQuoting from './RateQuoting';
import { useAuth } from '../contexts/AuthContext';
import { toast } from '../lib/toast';
import { LiveQuoteSearchHistoryModal } from '../components/quotes/LiveQuoteSearchHistoryModal';
import { populateAndSubmitLiveQuotingForm } from '../lib/populateLiveQuotingForm';
import {
  buildSearchFingerprint,
  createNewSearchRecordId,
  extractQuotesFromResponse,
  extractShipmentFromPayload,
  formatLocation,
  mergeSearchSnapshotRecords,
  saveLiveQuoteSearchSnapshot,
  type LiveQuoteSearchRecord
} from '../services/liveQuoteSearchHistory';

const QUOTE_API_INCLUDE = ['/api/freight', '/api/oneworld', '/api/bigpost'];
const QUOTE_API_EXCLUDE = ['/warm', '/login', '/health', '/book', '/booking', '/session'];

function isLiveQuoteSearchUrl(url: string): boolean {
  const lower = url.toLowerCase();
  if (!QUOTE_API_INCLUDE.some((prefix) => lower.includes(prefix))) return false;
  if (QUOTE_API_EXCLUDE.some((ignored) => lower.includes(ignored))) return false;
  return true;
}

function parseJsonBody(body: BodyInit | null | undefined): Record<string, unknown> | null {
  if (typeof body !== 'string') return null;
  try {
    const parsed = JSON.parse(body);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export default function LiveQuotingWithHistory() {
  const { user } = useAuth();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [quotingKey, setQuotingKey] = useState(0);
  const [pendingReplay, setPendingReplay] = useState<LiveQuoteSearchRecord | null>(null);
  const [replayBanner, setReplayBanner] = useState('');
  const quotingContainerRef = useRef<HTMLDivElement>(null);

  const activeSessionRef = useRef<{
    id: string;
    fingerprint: string;
    timestamp: number;
    record: Omit<LiveQuoteSearchRecord, 'id'>;
  } | null>(null);

  useEffect(() => {
    if (!user?.uid || typeof window === 'undefined' || typeof window.fetch !== 'function') {
      return;
    }

    const originalFetch = window.fetch.bind(window);

    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const response = await originalFetch(input, init);

      try {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();

        if (method === 'POST' && isLiveQuoteSearchUrl(url) && response.ok) {
          const bodyObj = parseJsonBody(init?.body);
          if (bodyObj) {
            const { pickup, delivery, freightType, items } = extractShipmentFromPayload(bodyObj);
            const hasRoute = Boolean(pickup.suburb || pickup.postcode || delivery.suburb || delivery.postcode);

            if (hasRoute) {
              const cloned = response.clone();
              void cloned
                .json()
                .then(async (responseData) => {
                  const incomingQuotes = extractQuotesFromResponse(responseData);
                  const fingerprint = buildSearchFingerprint(pickup, delivery, items);
                  const now = Date.now();
                  const existing = activeSessionRef.current;

                  const totalWeight = items.reduce((sum, item) => sum + item.qty * item.weight, 0);
                  const totalItems = items.reduce((sum, item) => sum + item.qty, 0) || items.length;

                  const baseRecord: Omit<LiveQuoteSearchRecord, 'id'> =
                    existing && existing.fingerprint === fingerprint && now - existing.timestamp < 8000
                      ? existing.record
                      : {
                          userId: user.uid,
                          userEmail: user.email || '',
                          userName: user.displayName || user.email?.split('@')[0] || 'CRM Employee',
                          createdAt: new Date().toISOString(),
                          pickup,
                          delivery,
                          freightType,
                          items,
                          totalWeight,
                          totalItems,
                          quotes: [],
                          replayRequests: [],
                          searchLabel: `${formatLocation(pickup)} -> ${formatLocation(delivery)}`
                        };

                  const searchId =
                    existing && existing.fingerprint === fingerprint && now - existing.timestamp < 8000
                      ? existing.id
                      : createNewSearchRecordId();

                  const merged = mergeSearchSnapshotRecords(baseRecord, incomingQuotes, {
                    url,
                    body: bodyObj
                  });

                  activeSessionRef.current = {
                    id: searchId,
                    fingerprint,
                    timestamp: now,
                    record: merged
                  };

                  await saveLiveQuoteSearchSnapshot(searchId, merged);
                })
                .catch((err) => {
                  console.warn('[Live Quote Search History] Non-fatal snapshot capture notice:', err);
                });
            }
          }
        }
      } catch (err) {
        console.warn('[Live Quote Search History] Fetch observer notice:', err);
      }

      return response;
    };

    return () => {
      window.fetch = originalFetch;
    };
  }, [user?.uid, user?.email, user?.displayName]);

  useEffect(() => {
    if (!pendingReplay || !quotingContainerRef.current) return;
    let cancelled = false;
    const record = pendingReplay;

    const run = async () => {
      const submitted = await populateAndSubmitLiveQuotingForm(quotingContainerRef.current!, record);
      if (cancelled) return;
      setPendingReplay(null);
      if (submitted) {
        setReplayBanner(
          `Fresh live search triggered for ${formatLocation(record.pickup)} → ${formatLocation(record.delivery)}. Results below are live carrier prices.`
        );
        toast.success('Running fresh live quote search with previous shipment details.');
      } else {
        toast.error('Populated shipment details. Click Get Live Quotes to run the search.');
      }
    };

    const timer = setTimeout(() => {
      void run();
    }, 100);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pendingReplay, quotingKey]);

  function handleSearchAgain(record: LiveQuoteSearchRecord) {
    setHistoryOpen(false);
    setReplayBanner('');
    setQuotingKey((k) => k + 1);
    setPendingReplay(record);
  }

  return (
    <div className="relative">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-white/80 px-4 py-2.5 backdrop-blur-sm sm:px-6">
        <div className="min-w-0 flex-1">
          {replayBanner && (
            <div className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">
              <Sparkles size={14} className="shrink-0 text-emerald-600" />
              <span className="truncate">{replayBanner}</span>
              <button
                type="button"
                onClick={() => setReplayBanner('')}
                aria-label="Dismiss fresh search notice"
                className="rounded p-0.5 text-emerald-700 hover:bg-emerald-100"
              >
                <X size={13} />
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setHistoryOpen(true)}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-black text-slate-700 shadow-sm transition hover:border-indigo-200 hover:bg-indigo-50/60 hover:text-indigo-700 sm:text-sm"
        >
          <History size={16} className="text-indigo-600" />
          Search History
        </button>
      </div>

      <div ref={quotingContainerRef}>
        <RateQuoting key={quotingKey} />
      </div>

      <LiveQuoteSearchHistoryModal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        onSearchAgain={handleSearchAgain}
      />
    </div>
  );
}
