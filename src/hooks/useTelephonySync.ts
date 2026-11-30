import { useEffect, useState, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useDialer } from '../contexts/DialerContext';
import type { CallDirection } from '../contexts/DialerContext';
import { db, collection, query, where, onSnapshot, addDoc } from '../lib/firebase';
import { toast } from '../lib/toast';
import { getBackendUrl } from '../lib/backendUrl';
import { playSound, stopSound } from '../lib/sounds';

const SERVER_URL = getBackendUrl();
let telephonySseUnavailableUntil = 0;
let hasReportedTelephonySseUnavailable = false;

export function useTelephonySync() {
  const { user } = useAuth();
  const { isOpen, activeNumber, openDialer, setCallStatus, setCallDuration, setCallId } = useDialer();
  const [contacts, setContacts] = useState<any[]>([]);
  const contactsRef = useRef<any[]>([]);
  const eventSourceRef = useRef<EventSource | null>(null);

  // Sync ref to avoid stale closure in event listener
  useEffect(() => {
    contactsRef.current = contacts;
  }, [contacts]);

  // 1. Fetch & Subscribe to contacts list for name resolution
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'contacts'), where('userId', '==', user.uid));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      setContacts(list);
    });
    return () => unsubscribe();
  }, [user]);

  // Helper to resolve contact name by phone number
  const resolveName = (phoneNum: string): string => {
    if (!phoneNum) return '';
    const cleanNum = phoneNum.replace(/[^\d+]/g, '');
    const found = contactsRef.current.find(c => {
      const cleanC = (c.phone || '').replace(/[^\d+]/g, '');
      return cleanC === cleanNum ||
             (cleanNum.length >= 7 && cleanC.endsWith(cleanNum)) ||
             (cleanC.length >= 7 && cleanNum.endsWith(cleanC));
    });
    return found ? found.name : '';
  };

  // Helper to parse duration string (HH:MM:SS or MM:SS) to seconds
  const parseDuration = (dur: string): number => {
    if (!dur) return 0;
    const parts = dur.split(':').map(Number);
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return Number(dur) || 0;
  };

  // Store dialer state in refs to prevent EventSource from reconnecting when they change
  const isOpenRef = useRef(isOpen);
  const activeNumberRef = useRef(activeNumber);

  useEffect(() => { isOpenRef.current = isOpen; }, [isOpen]);
  useEffect(() => { activeNumberRef.current = activeNumber; }, [activeNumber]);

  // Auto-initialize telephony settings on hook mount
  useEffect(() => {
    if (localStorage.getItem('crm_telephony_enabled') === null) {
      localStorage.setItem('crm_telephony_enabled', 'true');
    }
  }, []);

  // 2. Establish SSE connection to receive live Twilio events from the server.
  // EventSource cannot send headers, so this creates a fresh Firebase ID token
  // for every connection attempt and sends it as a query param to the SSE-only endpoint.
  useEffect(() => {
    if (!user) return;
    const currentUser = user;
    const uid = currentUser.uid;

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryCount = 0;
    let activeSource: EventSource | null = null;

    const publishHealth = (payload: Record<string, unknown>) => {
      window.dispatchEvent(new CustomEvent('telephony_health_event', {
        detail: { source: 'sse', ...payload, timestamp: new Date().toISOString() }
      }));
    };

    function scheduleReconnect(reason: string) {
      if (cancelled) return;
      if (retryTimer) clearTimeout(retryTimer);
      retryCount += 1;
      const delay = Math.min(30_000, 1_000 * Math.pow(2, Math.min(retryCount, 5)));
      publishHealth({ connected: false, reason, retryInMs: delay });
      retryTimer = setTimeout(() => {
        retryTimer = null;
        connectSSE();
      }, delay);
    }

    async function connectSSE() {
      if (cancelled) return;
      if (localStorage.getItem('crm_telephony_enabled') === 'false') {
        publishHealth({ connected: false, reason: 'telephony_disabled' });
        return;
      }

      try {
        const healthRes = await fetch(`${SERVER_URL}/api/health`, {
          signal: AbortSignal.timeout(2500),
        });
        if (!healthRes.ok) throw new Error(`Telephony server health check failed: ${healthRes.status}`);
        telephonySseUnavailableUntil = 0;
        hasReportedTelephonySseUnavailable = false;
      } catch (err) {
        telephonySseUnavailableUntil = Date.now() + 15 * 1000;
        if (!hasReportedTelephonySseUnavailable) {
          console.warn('[Telephony] API server is unavailable. Live call events are paused.', err);
          hasReportedTelephonySseUnavailable = true;
        }
        scheduleReconnect('api_health_failed');
        return;
      }

      if (Date.now() < telephonySseUnavailableUntil) return;

      try {
        // The legacy ?phone= registry seeding was removed server-side; the SSE
        // endpoint identifies the user from the Firebase ID token alone.
        const idToken = await currentUser.getIdToken(true);

        if (cancelled) return;

        const params = new URLSearchParams();
        params.set('idToken', idToken);
        const url = `${SERVER_URL}/api/twilio/events?${params.toString()}`;

        eventSourceRef.current?.close();
        const source = new EventSource(url);
        activeSource = source;
        eventSourceRef.current = source;

        source.onopen = () => {
          retryCount = 0;
          publishHealth({ connected: true });
        };

        source.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);

            if (data.type === 'connected' || data.type === 'ping') {
              publishHealth({ connected: true, lastEventType: data.type });
              return;
            }

            if (data.type === 'call_event') {
              const { event: evType, number, duration, callType, status } = data;
              const callSid = data.callId || data.callSid || null;
              const name = resolveName(number) || 'Unknown Contact';

              if (evType === 'started') {
                toast.success(`[${callType}] Call started: ${name}`, { icon: '📞' });

                if (isOpenRef.current && activeNumberRef.current === number) {
                  setCallStatus(status === 'active' ? 'active' : 'ringing');
                  if (callSid) setCallId(callSid);
                } else if (!isOpenRef.current) {
                  openDialer(number, name, callType.toLowerCase() as CallDirection, status === 'active' ? 'active' : 'ringing', callSid);
                }

                if (callType.toLowerCase() === 'inbound') {
                  // Play ringtone for inbound calls via SSE path
                  // (WebRTC path also calls this in DialerContext — toneEngine is idempotent)
                  try { playSound('ringtone'); } catch {}

                  addDoc(collection(db, 'notifications'), {
                    userId: uid,
                    title: 'Incoming Call',
                    body: `Call from ${name} (${number})`,
                    type: 'call',
                    status: 'unread',
                    timestamp: new Date().toISOString(),
                    actionUrl: '/call-history'
                  }).catch(console.error);

                  // Unified inbound event for IncomingCallBanner (also fired by
                  // DialerContext on WebRTC `incoming`; the banner dedupes).
                  window.dispatchEvent(new CustomEvent('twilio_incoming_call', {
                    detail: { from: number, name, status: status || 'ringing', source: 'sse', sid: callSid, callId: callSid }
                  }));
                }

              } else if (evType === 'ended') {
                // Stop ringtone on call end (covers missed/declined/answered)
                try { stopSound('ringtone'); } catch {}
                toast(`Call ended: ${name}. Duration: ${duration}`, { icon: '⏱️' });

                if (isOpenRef.current && activeNumberRef.current === number) {
                  setCallStatus(status || 'completed');
                  setCallDuration(parseDuration(duration));
                }

                addDoc(collection(db, 'notifications'), {
                  userId: uid,
                  title: `${callType} Call Ended`,
                  body: `Call with ${name} ended. Duration: ${duration}`,
                  type: 'call',
                  status: 'unread',
                  timestamp: new Date().toISOString(),
                  actionUrl: '/call-history'
                }).catch(console.error);
              }

            } else if (data.type === 'sms_event') {
              const { number, text, direction } = data;
              const name = resolveName(number) || 'Unknown Contact';

              if (direction === 'inbound') {
                toast(`New SMS from ${name}: ${String(text || '').substring(0, 30)}${String(text || '').length > 30 ? '...' : ''}`, { icon: '💬' });

                addDoc(collection(db, 'notifications'), {
                  userId: uid,
                  title: `New SMS from ${name}`,
                  body: text,
                  type: 'sms',
                  status: 'unread',
                  timestamp: new Date().toISOString(),
                  actionUrl: '/messages'
                }).catch(console.error);
              }
              window.dispatchEvent(new CustomEvent('twilio_sms_received', { detail: data }));
            } else if (data.type === 'whatsapp_message') {
              // Server payload shape: { chatId, message: { phoneNumber, contactName, text, direction, ... } }
              const msg = data.message || {};
              const number = msg.phoneNumber || data.chatId || '';
              const text = msg.text || '';
              const direction = msg.direction || '';
              const cleanNum = String(number).replace(/[^\d]/g, '');
              const name = msg.contactName || resolveName(number) || (cleanNum ? `+${cleanNum}` : 'Unknown');

              if (direction === 'inbound') {
                toast(`New WhatsApp from ${name}: ${String(text).substring(0, 30)}${String(text).length > 30 ? '...' : ''}`, { icon: '💬' });

                addDoc(collection(db, 'notifications'), {
                  userId: uid,
                  title: `New WhatsApp from ${name}`,
                  body: text,
                  type: 'whatsapp',
                  status: 'unread',
                  timestamp: new Date().toISOString(),
                  actionUrl: '/whatsapp'
                }).catch(console.error);
              }
              window.dispatchEvent(new CustomEvent('whatsapp_message_received', { detail: data }));
            } else if (
              data.type === 'sync_progress' ||
              data.type === 'sync_complete' ||
              data.type === 'sync_error'
            ) {
              window.dispatchEvent(new CustomEvent('twilio_sync_event', { detail: data }));
            }
          } catch (err) {
            console.error('[Telephony] SSE parse error:', err);
          }
        };

        source.onerror = () => {
          if (!hasReportedTelephonySseUnavailable) {
            console.warn('[Telephony] SSE connection unavailable. Will retry with a fresh Firebase token.');
            hasReportedTelephonySseUnavailable = true;
          }
          source.close();
          if (eventSourceRef.current === source) {
            eventSourceRef.current = null;
          }
          scheduleReconnect('sse_error');
        };
      } catch (err) {
        console.error('[Telephony] Failed to establish SSE:', err);
        scheduleReconnect('sse_setup_failed');
      }
    }

    connectSSE();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (activeSource) activeSource.close();
      if (eventSourceRef.current === activeSource) eventSourceRef.current = null;
    };
  }, [user]);
}
