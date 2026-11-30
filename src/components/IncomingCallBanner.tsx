/**
 * IncomingCallBanner
 * Consumes the unified `twilio_incoming_call` window event (dispatched by
 * DialerContext on the WebRTC `incoming` event, and by useTelephonySync on an
 * inbound SSE `call_event` with evType 'started'). The old ?search= URL-param
 * screen-pop path was removed: there is now a single inbound path.
 * Dismisses on the `call_ended` event or after 45s.
 *
 * NOTE: mounted once in the App shell (App.tsx, inside <BrowserRouter> next to
 * MicrosoftRedirectHandler) so it works on every page. Self-hides on the
 * dialer/telephony screens and dismisses on the `call_ended` event or after 45s.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Phone, X, UserCircle } from 'lucide-react';
import { db, collection, query, where, getDocs } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useDialer } from '../contexts/DialerContext';

interface CallerInfo {
  number: string;
  name: string | null;
  company: string | null;
  contactId: string | null;
  source?: string;
}

export default function IncomingCallBanner() {
  const { user } = useAuth();
  const { openDialer, activeTwilioCall, status: dialerStatus } = useDialer();
  const navigate = useNavigate();
  const [caller, setCaller] = useState<CallerInfo | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const lastShownRef = useRef<{ number: string; at: number } | null>(null);

  const isBusyRef = useRef(false);
  isBusyRef.current = Boolean(activeTwilioCall || dialerStatus === 'active');

  useEffect(() => {
    if (dialerStatus === 'active') {
      setDismissed(true);
    }
  }, [dialerStatus]);

  const lookupContact = useCallback(async (rawNumber: string, uid: string) => {
    const cleanNum = rawNumber.replace(/[^\d+]/g, '');
    try {
      const snap = await getDocs(query(collection(db, 'contacts'), where('userId', '==', uid)));
      const match = snap.docs.map(d => ({ id: d.id, ...d.data() } as any)).find((c: any) => {
        const p = (c.phone || '').replace(/[^\d+]/g, '');
        return p && (p === cleanNum || p.endsWith(cleanNum) || cleanNum.endsWith(p));
      });
      if (match) {
        setCaller(prev => prev ? { ...prev, name: match.name, company: match.company || null, contactId: match.id } : prev);
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (!user) return;

    const onIncoming = (e: Event) => {
      // If agent is currently on an active call, do not pop banner or interrupt with a dead Answer button
      if (isBusyRef.current) {
        console.log('[IncomingCallBanner] Suppressing incoming banner: rep is currently on an active call');
        return;
      }

      const detail = (e as CustomEvent).detail || {};
      const rawNumber = String(detail.from || detail.number || '');
      const cleanNum = rawNumber.replace(/[^\d+]/g, '');
      if (cleanNum.length < 5) return;

      // Dedupe: the WebRTC `incoming` event and the SSE `call_event` can both
      // fire for the same inbound call; ignore repeats within 45s.
      const last = lastShownRef.current;
      if (last && last.number === cleanNum && Date.now() - last.at < 45000) return;
      lastShownRef.current = { number: cleanNum, at: Date.now() };

      setDismissed(false);
      const name = detail.name && detail.name !== rawNumber ? detail.name : null;
      setCaller({ number: rawNumber, name, company: null, contactId: null, source: detail.source });
      openDialer(rawNumber, name || 'Incoming Call', 'inbound', 'ringing', detail.sid || null);
      lookupContact(rawNumber, user.uid);

      // Auto-dismiss after 45 seconds (matches Twilio ringing timeout)
      setTimeout(() => setDismissed(true), 45000);
    };

    const onEnded = () => {
      setDismissed(true);
      lastShownRef.current = null;
    };

    window.addEventListener('twilio_incoming_call', onIncoming);
    window.addEventListener('call_ended', onEnded);
    return () => {
      window.removeEventListener('twilio_incoming_call', onIncoming);
      window.removeEventListener('call_ended', onEnded);
    };
  }, [user, openDialer, lookupContact]);

  const handleViewContact = () => {
    if (caller?.contactId) {
      navigate(`/contacts/${caller.contactId}`);
    }
    setDismissed(true);
  };

  if (!user) return null;
  if (!caller || dismissed) return null;

  return (
    <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[100] w-full max-w-md animate-in slide-in-from-top-4 fade-in duration-300">
      <div className="bg-white border-2 border-orange-400 rounded-2xl shadow-2xl shadow-orange-500/20 overflow-hidden">
        {/* Pulsing accent bar */}
        <div className="h-1 bg-gradient-to-r from-orange-400 to-orange-600 animate-pulse" />
        
        <div className="p-4 flex items-center gap-4">
          {/* Animated ring icon */}
          <div className="relative flex-shrink-0">
            <div className="absolute inset-0 rounded-full bg-orange-400 animate-ping opacity-30" />
            <div className="relative w-12 h-12 rounded-full bg-orange-500 flex items-center justify-center">
              <Phone size={22} className="text-white" fill="white" />
            </div>
          </div>

          {/* Caller info */}
          <div className="flex-1 min-w-0">
            <p className="text-[10px] font-bold text-orange-600 uppercase tracking-widest">
              Incoming Call {caller.source === 'sse' ? '(Desk Phone / Forwarded)' : 'via Telephony'}
            </p>
            <p className="text-base font-bold text-gray-900 truncate mt-0.5">
              {caller.name || caller.number}
            </p>
            {caller.name && (
              <p className="text-xs text-gray-500 font-mono">{caller.number}</p>
            )}
            {caller.company && (
              <p className="text-xs text-gray-400">{caller.company}</p>
            )}
            {!caller.name && (
              <p className="text-xs text-gray-400 italic">Unknown caller – not in CRM</p>
            )}
          </div>

          {/* Actions */}
          <div className="flex flex-col gap-1.5 flex-shrink-0">
            {caller.contactId && (
              <button
                onClick={handleViewContact}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-orange-500 text-white text-xs font-bold rounded-lg hover:bg-orange-600 transition-colors"
              >
                <UserCircle size={12} />
                View
              </button>
            )}
            <button
              onClick={() => setDismissed(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 text-gray-600 text-xs font-bold rounded-lg hover:bg-gray-200 transition-colors"
            >
              <X size={12} />
              Dismiss
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
