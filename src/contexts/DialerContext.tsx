import { createContext, useContext, useState, useEffect, useRef, type ReactNode } from 'react';
import { Device, Call } from '@twilio/voice-sdk';
import { useAuth } from './AuthContext';
import { toast } from '../lib/toast';
import { db, doc, getDoc, collection, query, where, getDocs } from '../lib/firebase';
import { playSound, stopSound } from '../lib/sounds';
import { apiFetch } from '../lib/api';
import { getBackendUrl } from '../lib/backendUrl';
import { TEAM_CONFIG, COMPANY_FALLBACK_NUMBER } from '../config/teamConfig';

// Single authenticated post-call sync nudge. The server-side /webhook owns the
// canonical call_logs doc; this is only a backstop so a lost webhook doesn't
// leave history stale. Errors are surfaced (toast + console), never swallowed.
async function triggerPostCallSync(userId: string, userEmail: string, assignedNumber: string) {
  try {
    const res = await apiFetch(`${getBackendUrl()}/api/twilio/sync-all-recordings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, userEmail, assignedNumber }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      console.warn('[DialerContext] Post-call sync nudge failed:', res.status, err?.error || '');
      toast.error('Call sync check failed — history may take a moment to update.');
    }
  } catch (e: any) {
    console.warn('[DialerContext] Post-call sync nudge error:', e?.message || e);
    toast.error('Call sync check failed — history may take a moment to update.');
  }
}

// Phase B: shared client formatter lives in src/utils/normalizePhone. Re-exported
// here to preserve the DialerContext export surface.
import { formatToE164 } from '../utils/normalizePhone';
export { formatToE164 } from '../utils/normalizePhone';




// Request microphone access helper to ensure browser prompts user and verifies hardware
export async function requestMicrophoneAccess(): Promise<{ granted: boolean; error?: string }> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return { granted: false, error: 'Your browser does not support microphone audio capture.' };
  }

  // Fast path: if already granted in browser permissions, avoid stopping audio tracks immediately before Twilio connects
  if (navigator.permissions?.query) {
    try {
      const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
      if (status.state === 'granted') {
        return { granted: true };
      }
      if (status.state === 'denied') {
        return {
          granted: false,
          error: 'Microphone permission is blocked. Please click the lock icon in your address bar and allow Microphone access.'
        };
      }
    } catch {
      // Ignore and proceed to getUserMedia check
    }
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // Stop tracks immediately so audio hardware is released for Twilio SDK
    stream.getTracks().forEach(track => track.stop());
    return { granted: true };
  } catch (err: any) {
    const name = err?.name || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return {
        granted: false,
        error: 'Microphone permission was denied. Please click the lock icon in your address bar and allow Microphone access.'
      };
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return { granted: false, error: 'No microphone was found on this device. Please connect a headset or microphone.' };
    }
    return { granted: false, error: err?.message || 'Microphone capture error' };
  }
}

export function getTwilioErrorMessage(err: any): string {
  if (!err) return 'Connection closed by voice gateway (no error payload returned).';
  if (typeof err === 'string') return err;
  
  const code = err.code || err.statusCode || (err.error && err.error.code);
  const msg = err.message || err.description || (err.error && err.error.message) || err.name || '';
  
  if (code && msg) {
    return `${msg} (Error code: ${code})`;
  }
  if (code) {
    return `Voice gateway error (code: ${code})`;
  }
  if (msg && typeof msg === 'string' && msg.trim()) {
    return msg;
  }
  return 'Could not establish connection to voice gateway. Please retry or verify credentials.';
}

export type CallDirection = 'inbound' | 'outbound' | 'missed' | null;
export type CallStatus = 'connecting' | 'ringing' | 'active' | 'completed' | 'missed' | 'failed' | 'busy' | 'no-answer' | 'canceled' | 'rejected' | null;

interface DialerContextType {
  isOpen: boolean;
  activeNumber: string | null;
  activeContactName: string | null;
  direction: CallDirection;
  status: CallStatus;
  callId: string | null;
  recordingUrl: string | null;
  durationSeconds: number;
  openDialer: (
    phone: string,
    name: string,
    direction?: CallDirection,
    status?: CallStatus,
    callId?: string | null,
    recordingUrl?: string | null
  ) => void;
  closeDialer: () => void;
  setCallStatus: (status: CallStatus) => void;
  setCallDuration: (seconds: number) => void;
  setCallId: (callId: string | null) => void;
  setRecordingUrl: (recordingUrl: string | null) => void;
  twilioDevice: Device | null;
  activeTwilioCall: Call | null;
  myAssignedNumber: string;
  callError: string | null;
  setCallError: (error: string | null) => void;
  isLineDisconnected: boolean;
  lineDisconnectReason: string | null;
  makeTwilioCall: (number: string) => Promise<void>;
  hangupTwilioCall: () => void;
}

const DialerContext = createContext<DialerContextType | undefined>(undefined);

function normalizeCallStatus(value: unknown): NonNullable<CallStatus> {
  const status = String(value || '').toLowerCase();
  if (status === 'busy') return 'busy';
  if (status === 'no-answer') return 'no-answer';
  if (status === 'failed') return 'failed';
  if (status === 'canceled' || status === 'cancelled') return 'canceled';
  if (status === 'rejected') return 'rejected';
  if (status === 'completed' || status === 'closed' || status === 'disconnect') return 'completed';
  if (status === 'in-progress' || status === 'open') return 'active';
  if (status === 'ringing') return 'ringing';
  return 'failed';
}

export function DialerProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeNumber, setActiveNumber] = useState<string | null>(null);
  const [activeContactName, setActiveContactName] = useState<string | null>(null);
  const [direction, setDirection] = useState<CallDirection>(null);
  const [status, setStatus] = useState<CallStatus>(null);
  const [callId, setLocalCallId] = useState<string | null>(null);
  const [recordingUrl, setLocalRecordingUrl] = useState<string | null>(null);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [callError, setCallError] = useState<string | null>(null);

  // Twilio WebRTC State
  const { user } = useAuth();
  const [twilioDevice, setTwilioDevice] = useState<Device | null>(null);
  const [activeTwilioCall, setActiveTwilioCall] = useState<Call | null>(null);
  const activeTwilioCallRef = useRef<Call | null>(null);
  const setTwilioActiveCall = (call: Call | null) => {
    activeTwilioCallRef.current = call;
    setActiveTwilioCall(call);
  };
  const [myAssignedNumber, setMyAssignedNumber] = useState<string>('');
  const [isLineDisconnected, setIsLineDisconnected] = useState<boolean>(false);
  const [lineDisconnectReason, setLineDisconnectReason] = useState<string | null>(null);

  const deviceRef = useRef<Device | null>(null);
  const initPromiseRef = useRef<Promise<Device | null> | null>(null);
  const unregisterRetriesRef = useRef(0);
  const unregisterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const initTwilio = async (force = false): Promise<Device | null> => {
    if (!user) return null;
    if (!force && deviceRef.current && (deviceRef.current.state as any) !== 'destroyed') {
      return deviceRef.current;
    }
    if (force && deviceRef.current) {
      try {
        deviceRef.current.removeAllListeners();
        deviceRef.current.destroy();
      } catch {}
      deviceRef.current = null;
      setTwilioDevice(null);
    }
    if (initPromiseRef.current) {
      return initPromiseRef.current;
    }

    initPromiseRef.current = (async () => {
      try {
        let assignedNum = '';
        const cfg = user.email ? TEAM_CONFIG[user.email.toLowerCase()] : null;
        if (cfg?.assignedNumber) {
          assignedNum = cfg.assignedNumber;
        }

        try {
          const userDoc = await getDoc(doc(db, 'users', user.uid));
          if (userDoc.exists() && userDoc.data().assignedNumber) {
            assignedNum = userDoc.data().assignedNumber;
          }
        } catch (dbErr) {
          console.error('Error fetching user assigned number in DialerContext:', dbErr);
        }

        if (!assignedNum) {
          assignedNum = COMPANY_FALLBACK_NUMBER;
        }
        // Phase B: normalize once at the boundary so state always holds E.164.
        setMyAssignedNumber(formatToE164(assignedNum));

        const backendUrl = getBackendUrl();
        const res = await apiFetch(`${backendUrl}/api/twilio/token`, {
          method: 'POST',
          body: JSON.stringify({ phone: assignedNum })
        });

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          throw new Error(`Failed to fetch Twilio token (${res.status}): ${errText}`);
        }

        const data = await res.json();
        if (data?.effectivePhone) {
          setMyAssignedNumber(formatToE164(data.effectivePhone));
        }
        if (!data?.token || data?.isCallingEnabled === false) {
          console.log('[Twilio Device] Calling disabled or token not provided for this user session.');
          return null;
        }

        const device = new Device(data.token, {
          codecPreferences: ['opus' as any, 'pcmu' as any],
          fakeLocalDTMF: true,
          enableRingingState: true,
          enableImprovedSignalingErrorPrecision: true,
          edge: ['sydney', 'singapore', 'roaming']
        } as any);

        deviceRef.current = device;
        setTwilioDevice(device);

        device.on('registered', () => {
          console.log('[Twilio Device] Registered with Twilio signaling cloud.');
          unregisterRetriesRef.current = 0;
          if (unregisterTimerRef.current) {
            clearTimeout(unregisterTimerRef.current);
            unregisterTimerRef.current = null;
          }
          setIsLineDisconnected(false);
          setLineDisconnectReason(null);
          setTwilioDevice(device);
        });

        device.on('unregistered', () => {
          console.log('[Twilio Device] Unregistered');
          if ((device.state as any) === 'destroyed') return;
          unregisterRetriesRef.current += 1;
          const retries = unregisterRetriesRef.current;
          if (retries >= 3) {
            setIsLineDisconnected(true);
            setLineDisconnectReason('Signaling unregistered (attempting reconnection)');
          }
          const delay = Math.min(10000, 1000 * Math.pow(2, Math.min(retries - 1, 3)));
          console.warn(`[Twilio Device] Attempting re-registration in ${delay}ms (attempt ${retries})...`);
          if (unregisterTimerRef.current) clearTimeout(unregisterTimerRef.current);
          unregisterTimerRef.current = setTimeout(() => {
            unregisterTimerRef.current = null;
            if (deviceRef.current && (deviceRef.current.state as any) !== 'destroyed') {
              deviceRef.current.register().catch(regErr => {
                console.warn('[Twilio Device] Re-registration catch:', regErr);
                if (unregisterRetriesRef.current >= 3) {
                  setIsLineDisconnected(true);
                  const reasonMsg = getTwilioErrorMessage(regErr);
                  setLineDisconnectReason(reasonMsg);
                }
              });
            }
          }, delay);
        });

        device.register().catch(regErr => {
          console.warn('[Twilio Device] register() catch:', regErr);
        });

        const refreshVoiceToken = async () => {
          const latestUserDoc = await getDoc(doc(db, 'users', user.uid)).catch(() => null);
          const latestAssignedNumber = latestUserDoc?.exists() ? (latestUserDoc.data().assignedNumber || assignedNum) : assignedNum;
          const refreshRes = await apiFetch(`${backendUrl}/api/twilio/token`, {
            method: 'POST',
            body: JSON.stringify({ phone: formatToE164(latestAssignedNumber) })
          });
          if (!refreshRes.ok) {
            const body = await refreshRes.text().catch(() => '');
            throw new Error(`Voice token refresh failed: ${refreshRes.status} ${body}`);
          }
          const refreshData = await refreshRes.json();
          if (refreshData?.token) {
            device?.updateToken(refreshData.token);
          }
          if (refreshData?.effectivePhone) {
            setMyAssignedNumber(formatToE164(refreshData.effectivePhone));
          }
          return refreshData;
        };

        let hasAttemptedTokenRecovery = false;

        device.on('error', async (err: any) => {
          console.error('[Twilio Device Error]:', err);
          if (
            err?.code === 53000 || 
            err?.code === 31000 || 
            err?.code === 31009 || 
            err?.code === 31005 ||
            String(err?.message || '').toLowerCase().includes('signaling connection error') ||
            String(err?.message || '').toLowerCase().includes('call is no longer valid')
          ) {
            console.warn(`[Twilio Device] Handled non-fatal signaling/disconnect event (code ${err?.code}):`, err?.message);
            return;
          }
          if (err?.code === 31205) {
            toast.error('Voice session expired. Trying to reconnect...');
            return;
          }
          if (err?.code === 20101 || err?.code === 31204) {
            console.warn('[Twilio Device] Token validation error detected. Attempting recovery...', err.code);
            setLineDisconnectReason(`Token validation failed (code ${err.code})`);
            if (!hasAttemptedTokenRecovery) {
              hasAttemptedTokenRecovery = true;
              try {
                await refreshVoiceToken();
                console.log('[Twilio Device] Token refreshed after validation event');
                return;
              } catch (recErr) {
                console.warn('[Twilio Device] Token recovery attempt failed:', recErr);
              }
            }
            return;
          }
          if (err?.code) {
            setLineDisconnectReason(`Gateway error (code ${err.code}: ${err.message || 'Unknown'})`);
          }
          toast.error(err?.message || 'Phone line connection error');
        });

        device.on('tokenWillExpire', async () => {
          console.log('Twilio token about to expire, refreshing...');
          try {
            await refreshVoiceToken();
          } catch (refreshErr) {
            console.error('Failed to refresh Twilio token:', refreshErr);
          }
        });

        device.on('tokenExpired' as any, async () => {
          console.warn('Twilio token expired, attempting immediate refresh...');
          try {
            await refreshVoiceToken();
          } catch (refreshErr) {
            console.error('Failed to recover expired Twilio token:', refreshErr);
          }
        });

        // Handle incoming WebRTC calls
        device.on('incoming', async (call) => {
          // If already on an active or ringing call, reject incoming call as busy
          // to prevent orphaning the current call into an uncontrollable ghost call.
          const currentCall = activeTwilioCallRef.current;
          const isBusy = currentCall && typeof (currentCall as any).status === 'function'
            ? (currentCall as any).status() !== 'closed'
            : Boolean(currentCall);

          if (isBusy) {
            console.warn('[DialerContext] Line busy: rejecting 2nd incoming call', call.parameters?.CallSid);
            try {
              call.reject();
            } catch (rejErr) {
              console.warn('[DialerContext] Error rejecting incoming call during busy state:', rejErr);
            }
            const rawFrom = call.parameters?.From || 'Unknown';
            toast.info(`Missed incoming call from ${rawFrom} (Line busy)`);
            return;
          }

          setTwilioActiveCall(call);
          try {
            playSound('ringtone');
          } catch (soundErr) {
            console.warn('[DialerContext] Error playing ringtone:', soundErr);
          }

          const rawFrom = call.parameters.From || '';
          setActiveNumber(rawFrom);
          setActiveContactName(rawFrom || 'Incoming Call');
          setDirection('inbound');
          setStatus('ringing');
          setLocalCallId(call.parameters.CallSid);
          setDurationSeconds(0);
          setIsOpen(true);

          // Unified inbound event for IncomingCallBanner and other listeners
          // (the banner no longer reads ?search= URL params).
          window.dispatchEvent(new CustomEvent('twilio_incoming_call', {
            detail: { from: rawFrom, sid: call.parameters.CallSid || null, source: 'webrtc' }
          }));

          try {
            const cleanNum = rawFrom.replace(/[^\d+]/g, '');
            if (cleanNum && cleanNum.length >= 6) {
              const snap = await getDocs(query(collection(db, 'contacts'), where('userId', '==', user.uid)));
              const match = snap.docs.find(d => {
                const p = (d.data().phone || '').replace(/[^\d+]/g, '');
                return p && (p === cleanNum || (cleanNum.length >= 8 && p.endsWith(cleanNum.slice(-8))) || (p.length >= 8 && cleanNum.endsWith(p.slice(-8))));
              });
              if (match) {
                const resolvedName = match.data().name || rawFrom;
                setActiveContactName(resolvedName);
              }
            }
          } catch (cErr) {
            console.warn('[DialerContext] Contact resolution error:', cErr);
          }

          const stopAllRingtone = () => {
            try { stopSound('ringtone'); } catch {}
          };

          let inStartTime = 0;
          call.on('accept', () => {
            stopAllRingtone();
            inStartTime = Date.now();
            setStatus('active');
          });

          const handleInboundEnd = async (finalStat: CallStatus) => {
            stopAllRingtone();
            const finalSec = inStartTime > 0 ? Math.max(1, Math.round((Date.now() - inStartTime) / 1000)) : 0;
            setDurationSeconds(finalSec);
            setStatus(finalStat);
            setTwilioActiveCall(null);

            const sid = call.parameters.CallSid;
            // Optimistic UI only — the server-side /webhook owns the canonical
            // call_logs doc. No direct Firestore write from the client.
            window.dispatchEvent(new CustomEvent('call_ended', { detail: { sid, finalStatus: finalStat, durationSec: finalSec } }));
            if (sid && user) {
              // One authenticated post-call sync nudge (backstop for webhook loss).
              setTimeout(() => {
                triggerPostCallSync(user.uid, user.email || '', myAssignedNumber);
              }, 3000);
            }
          };

          call.on('disconnect', () => {
            const finalStat = inStartTime > 0 ? 'completed' : 'missed';
            handleInboundEnd(finalStat);
          });
          call.on('cancel', () => {
            handleInboundEnd('missed');
            setTimeout(() => setIsOpen(false), 3000);
          });
          call.on('reject', () => {
            handleInboundEnd('rejected');
          });
          call.on('error', (err: any) => {
            stopAllRingtone();
            console.error('Twilio Incoming Call Error:', err);
            setStatus(normalizeCallStatus(err?.code === 31005 ? 'failed' : err?.message));
            if (err?.code !== 31009 && err?.code !== 31005) {
              toast.error(`Incoming call error: ${err.message || 'Unknown error'}`);
            }
          });
        });

        return device;
      } catch (err: any) {
        console.warn('[DialerContext] Twilio WebRTC initialization note:', err.message || err);
        return null;
      } finally {
        initPromiseRef.current = null;
      }
    })();

    return initPromiseRef.current;
  };

  useEffect(() => {
    if (!user) {
      if (deviceRef.current) {
        try {
          deviceRef.current.destroy();
        } catch {
          // ignore
        }
        deviceRef.current = null;
        setTwilioDevice(null);
      }
      return;
    }

    initTwilio();

    return () => {
      if (deviceRef.current) {
        try {
          deviceRef.current.removeAllListeners();
          deviceRef.current.destroy();
        } catch {}
        deviceRef.current = null;
        setTwilioDevice(null);
      }
    };
  }, [user]);

  // Tab visibility change handler: re-initializes/registers Twilio Device on tab focus / wake from laptop sleep
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && user) {
        const dev = deviceRef.current;
        const devState = dev ? (dev.state as any) : null;
        if (!dev || devState === 'destroyed') {
          console.log(`[Twilio Device] Tab became visible and device is ${devState || 'null'} — re-initializing device.`);
          initTwilio(true).catch(err => {
            console.warn('[Twilio Device] Visibility recovery initTwilio error:', err);
          });
        } else if (devState === 'unregistered') {
          console.log('[Twilio Device] Tab became visible and device is unregistered — calling register().');
          dev.register().catch(err => {
            console.warn('[Twilio Device] Visibility recovery register error:', err);
          });
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [user]);

  const makeTwilioCall = async (number: string) => {
    if (!user) return;
    try {
      setCallError(null);
      setStatus('connecting');
      setDirection('outbound');
      const formatted = formatToE164(number);
      if (!formatted) {
        setCallError('Invalid phone number provided.');
        setStatus('failed');
        toast.error('Invalid phone number provided.');
        return;
      }

      // 1. Proactively prompt & verify microphone access
      const mic = await requestMicrophoneAccess();
      if (!mic.granted) {
        setCallError(mic.error || 'Microphone access is required to place calls.');
        setStatus('failed');
        toast.error(mic.error || 'Microphone access is required to place calls.');
        return;
      }

      // 2. Ensure Twilio Device is initialized and ready
      let activeDev = twilioDevice || deviceRef.current;
      if (!activeDev || (activeDev.state as any) === 'destroyed') {
        console.log('[Twilio WebRTC] Device not ready, initializing on-demand...');
        activeDev = await initTwilio();
      }

      if (!activeDev) {
        setCallError('Telephony voice line could not be connected. Please check your network connection.');
        setStatus('failed');
        toast.error('Telephony voice line could not be connected. Please check your internet connection.');
        return;
      }

      // If the device is still negotiating registration with the Twilio signaling server, wait for it
      if (activeDev.state !== 'registered') {
        console.log('[Twilio WebRTC] Awaiting signaling registration (current state:', activeDev.state, ')...');
        await new Promise<void>((resolve) => {
          if (activeDev!.state === 'registered') return resolve();
          let resolved = false;
          const onReg = () => {
            if (resolved) return;
            resolved = true;
            activeDev?.off('registered', onReg);
            resolve();
          };
          activeDev?.once('registered', onReg);
          setTimeout(() => {
            if (resolved) return;
            resolved = true;
            activeDev?.off('registered', onReg);
            resolve();
          }, 4000);
        });
      }

      let callStartTime = 0;
      console.log(`[Twilio WebRTC] Connecting outbound call to ${formatted}...`);

      // Add 25-second connection timeout guard to prevent indefinite 'connecting' state
      let connectTimer: NodeJS.Timeout | null = null;
      const connectTimeoutPromise = new Promise<never>((_, reject) => {
        connectTimer = setTimeout(() => {
          try {
            activeDev?.disconnectAll();
          } catch {}
          reject(new Error('Connection timed out. Voice gateway did not respond within 25 seconds.'));
        }, 25000);
      });

      const callPromise = activeDev.connect({ 
        params: { 
          To: formatted,
          // Never fall back to another user's line: the server resolves the
          // caller ID from the authenticated UID and 400s when unresolvable.
          CallerId: myAssignedNumber,
          userUid: user.uid,
          userEmail: user.email || ''
        } 
      });

      const call = await Promise.race([callPromise, connectTimeoutPromise]);
      if (connectTimer) clearTimeout(connectTimer);

      setTwilioActiveCall(call);
      const initialSid = (call as any).parameters?.CallSid || (call as any).sid || null;
      if (initialSid) {
        setLocalCallId(initialSid);
      }
      
      const persistCallLogOnEnd = async (finalStatus: string) => {
        const sid = (call as any).parameters?.CallSid || (call as any).sid || initialSid;
        if (sid) setLocalCallId(sid);
        const durationSec = callStartTime > 0 ? Math.max(1, Math.round((Date.now() - callStartTime) / 1000)) : 0;
        setDurationSeconds(durationSec);
        if (!sid || !user) return;

        // Optimistic UI only — the server-side /webhook owns the canonical
        // call_logs doc. No direct Firestore write from the client.
        window.dispatchEvent(new CustomEvent('call_ended', { detail: { sid, finalStatus, durationSec, phoneNumber: formatted, targetNumber: formatted } }));
        // One authenticated post-call sync nudge (backstop for webhook loss).
        setTimeout(() => {
          triggerPostCallSync(user.uid, user.email || '', myAssignedNumber);
        }, 3000);
      };

      const stopAllCallAudio = () => {
        try { stopSound('ringback'); } catch {}
        try { stopSound('ringtone'); } catch {}
      };

      call.on('ringing', () => {
        const sid = (call as any).parameters?.CallSid || (call as any).sid || null;
        if (sid) setLocalCallId(sid);
        setStatus('ringing');
        try { playSound('ringback'); } catch {}
      });
      call.on('accept', () => {
        stopAllCallAudio();
        callStartTime = Date.now();
        const sid = (call as any).parameters?.CallSid || (call as any).sid || null;
        if (sid) setLocalCallId(sid);
        setStatus('active');
      });
      call.on('disconnect', () => {
        stopAllCallAudio();
        const sid = (call as any).parameters?.CallSid || (call as any).sid || null;
        if (sid) setLocalCallId(sid);
        const finalStatus = callStartTime > 0 ? 'completed' : 'no-answer';
        setStatus(finalStatus);
        setTwilioActiveCall(null);
        persistCallLogOnEnd(finalStatus);
      });
      call.on('cancel', () => {
        stopAllCallAudio();
        const sid = (call as any).parameters?.CallSid || (call as any).sid || null;
        if (sid) setLocalCallId(sid);
        setStatus('canceled');
        setTwilioActiveCall(null);
        persistCallLogOnEnd('canceled');
      });
      call.on('reject', () => {
        stopAllCallAudio();
        const sid = (call as any).parameters?.CallSid || (call as any).sid || null;
        if (sid) setLocalCallId(sid);
        setStatus('rejected');
        setTwilioActiveCall(null);
        persistCallLogOnEnd('rejected');
      });
      call.on('error', (err: any) => {
        stopAllCallAudio();
        const sid = (call as any).parameters?.CallSid || (call as any).sid || null;
        if (sid) setLocalCallId(sid);
        console.error('Twilio Outbound Call Error:', err);

        // Code 31000 / 53000 / 32014 are emitted when the call ends without answer, is hung up, or times out
        if (
          err?.code === 31000 || 
          err?.code === 53000 || 
          err?.code === 32014 ||
          String(err?.message || '').toLowerCase().includes('call is no longer valid') ||
          String(err?.message || '').toLowerCase().includes('signaling connection error') ||
          String(err?.message || '').toLowerCase().includes('rtp timeout')
        ) {
          const finalStat = callStartTime > 0 ? 'completed' : 'no-answer';
          setStatus(finalStat);
          setTwilioActiveCall(null);
          persistCallLogOnEnd(finalStat);
          return;
        }

        const errDesc = getTwilioErrorMessage(err);
        setCallError(errDesc);
        const resolvedStat = normalizeCallStatus((err as any)?.message || 'failed');
        setStatus(resolvedStat);
        setTwilioActiveCall(null);
        persistCallLogOnEnd(resolvedStat);
        toast.error(`Call Error: ${errDesc}`);
      });
    } catch (err: any) {
      try { stopSound('ringback'); } catch {}
      try { stopSound('ringtone'); } catch {}
      try {
        if (deviceRef.current) deviceRef.current.disconnectAll();
      } catch {}
      console.error('Failed to make Twilio Call:', err);
      
      // Clean up corrupted device instance so retry always gets a clean session
      if (deviceRef.current) {
        try {
          deviceRef.current.removeAllListeners();
          deviceRef.current.destroy();
        } catch {}
        deviceRef.current = null;
        setTwilioDevice(null);
      }

      // Schedule a re-init so the softphone stays healthy for inbound calls
      setTimeout(() => {
        initTwilio(true).catch(reInitErr => {
          console.warn('[DialerContext] Post-failure device re-init notice:', reInitErr);
        });
      }, 1500);

      const errDesc = getTwilioErrorMessage(err);
      setCallError(errDesc);
      setStatus('failed');
      toast.error(`Call Failed: ${errDesc}`);
    }
  };

  const hangupTwilioCall = () => {
    try { stopSound('ringtone'); } catch {}
    try { stopSound('ringback'); } catch {}
    const callToHangup = activeTwilioCallRef.current || activeTwilioCall;
    if (callToHangup) {
      try {
        const callStat = (callToHangup as any).status?.();
        if (callStat === 'pending' || (status === 'ringing' && direction === 'inbound')) {
          (callToHangup as any).reject?.();
        } else {
          callToHangup.disconnect();
        }
      } catch {
        try { callToHangup.disconnect(); } catch {}
      }
    } else {
      if (twilioDevice) {
        try { twilioDevice.disconnectAll(); } catch {}
      }
      // If there was no active local WebRTC call object (e.g. SSE-only path),
      // terminate the ringing call on Twilio via the server endpoint.
      const targetCallSid = callId;
      if (targetCallSid && targetCallSid.startsWith('CA')) {
        apiFetch(`${getBackendUrl()}/api/twilio/reject-call`, {
          method: 'POST',
          body: JSON.stringify({ callSid: targetCallSid })
        }).then(res => {
          if (res.ok) {
            console.log(`[DialerContext] Successfully rejected remote call ${targetCallSid} via API`);
          }
        }).catch(err => {
          console.warn('[DialerContext] Server call reject error:', err);
        });
      }
    }
  };

  const openDialer = (
    phone: string,
    name: string,
    dir: CallDirection = 'outbound',
    stat: CallStatus = 'ringing',
    cid: string | null = null,
    rurl: string | null = null
  ) => {
    if (!user) return;

    // Busy guard: If an inbound call attempts to open or flip the dialer
    // while the rep is already engaged in an active or ringing call, do not disrupt the live session.
    const currentCall = activeTwilioCallRef.current;
    const isCallLive = currentCall && typeof (currentCall as any).status === 'function'
      ? (currentCall as any).status() !== 'closed'
      : Boolean(currentCall);
    const isBusy = isCallLive || status === 'active';

    if (dir === 'inbound' && isBusy) {
      console.warn('[DialerContext] Line busy: openDialer inbound screen-pop suppressed', {
        incomingPhone: phone,
        currentActiveNumber: activeNumber
      });
      return;
    }

    setCallError(null);
    const formattedPhone = dir === 'outbound' ? formatToE164(phone) : phone;
    setActiveNumber(formattedPhone);
    setActiveContactName(name);
    setDirection(dir);
    setStatus(stat);
    if (cid) {
      setLocalCallId(cid);
    } else if (dir === 'inbound') {
      const activeSid = (activeTwilioCall as any)?.parameters?.CallSid || (activeTwilioCall as any)?.sid;
      if (activeSid) {
        setLocalCallId(activeSid);
      }
      // If cid was omitted on inbound, preserve existing callId rather than clearing to null
    } else {
      setLocalCallId(null);
    }
    setLocalRecordingUrl(rurl);
    setDurationSeconds(0);
    setIsOpen(true);
  };

  const closeDialer = () => {
    try { stopSound('ringtone'); } catch {}
    try { stopSound('ringback'); } catch {}
    setIsOpen(false);
    setActiveNumber(null);
    setActiveContactName(null);
    setDirection(null);
    setStatus(null);
    setLocalCallId(null);
    setLocalRecordingUrl(null);
    setDurationSeconds(0);
    setCallError(null);
  };

  const setCallStatus = (stat: CallStatus) => setStatus(stat);
  const setCallDuration = (sec: number) => setDurationSeconds(sec);
  const setCallId = (cid: string | null) => setLocalCallId(cid);
  const setRecordingUrl = (rurl: string | null) => setLocalRecordingUrl(rurl);

  return (
    <DialerContext.Provider value={{
      isOpen,
      activeNumber,
      activeContactName,
      direction,
      status,
      callId,
      recordingUrl,
      durationSeconds,
      openDialer,
      closeDialer,
      setCallStatus,
      setCallDuration,
      setCallId,
      setRecordingUrl,
      twilioDevice,
      activeTwilioCall,
      myAssignedNumber,
      callError,
      setCallError,
      isLineDisconnected,
      lineDisconnectReason,
      makeTwilioCall,
      hangupTwilioCall
    }}>
      {children}
    </DialerContext.Provider>
  );
}

export function useDialer() {
  const context = useContext(DialerContext);
  if (context === undefined) {
    throw new Error('useDialer must be used within a DialerProvider');
  }
  return context;
}
