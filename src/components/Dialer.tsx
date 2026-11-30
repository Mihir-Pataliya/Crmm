import { useState, useEffect, useRef } from 'react';
import { useDialer } from '../contexts/DialerContext';
import { useAuth } from '../contexts/AuthContext';
import { 
  PhoneOff, 
  X, 
  Keyboard, 
  User, 
  Clock, 
  FileText, 
  Check, 
  PhoneCall, 
  Mic, 
  MicOff,
  AlertCircle 
} from 'lucide-react';
import { db, collection, addDoc, doc, getDoc, setDoc, query, where, getDocs } from '../lib/firebase';
import { COMPANY_FALLBACK_NUMBER } from '../config/teamConfig';
import { toast } from '../lib/toast';
import { stopSound } from '../lib/sounds';

function formatPhoneDisplay(phone: string): string {
  if (!phone) return '';
  const cleaned = phone.replace(/[^\d+]/g, '');
  // Format Australian 1300 / 1800 numbers: 1300 XXX XXX or +61 1300 XXX XXX
  if ((cleaned.startsWith('1300') || cleaned.startsWith('1800')) && cleaned.length === 10) {
    return `${cleaned.slice(0, 4)} ${cleaned.slice(4, 7)} ${cleaned.slice(7)}`;
  }
  if ((cleaned.startsWith('+611300') || cleaned.startsWith('+611800')) && cleaned.length === 14) {
    return `+61 ${cleaned.slice(3, 7)} ${cleaned.slice(7, 10)} ${cleaned.slice(10)}`;
  }
  // Format Australian 13 numbers: 13 XX XX or +61 13 XX XX
  if (cleaned.startsWith('13') && cleaned.length === 6) {
    return `${cleaned.slice(0, 2)} ${cleaned.slice(2, 4)} ${cleaned.slice(4)}`;
  }
  if (cleaned.startsWith('+6113') && cleaned.length === 10) {
    return `+61 ${cleaned.slice(3, 5)} ${cleaned.slice(5, 7)} ${cleaned.slice(7)}`;
  }
  // Format Australian mobile 04XX XXX XXX
  if (cleaned.startsWith('04') && cleaned.length === 10) {
    return `${cleaned.slice(0, 4)} ${cleaned.slice(4, 7)} ${cleaned.slice(7)}`;
  }
  // Format +61 4XX XXX XXX
  if (cleaned.startsWith('+614') && cleaned.length === 12) {
    return `+61 ${cleaned.slice(3, 6)} ${cleaned.slice(6, 9)} ${cleaned.slice(9)}`;
  }
  // Format 614XX XXX XXX
  if (cleaned.startsWith('614') && cleaned.length === 11) {
    return `+61 ${cleaned.slice(2, 5)} ${cleaned.slice(5, 8)} ${cleaned.slice(8)}`;
  }
  // Format +61 Landline
  if (cleaned.startsWith('+61') && cleaned.length === 12) {
    return `+61 ${cleaned.slice(3, 4)} ${cleaned.slice(4, 8)} ${cleaned.slice(8)}`;
  }
  // Format 0X XXXX XXXX
  if (cleaned.startsWith('0') && cleaned.length === 10) {
    return `(${cleaned.slice(0, 2)}) ${cleaned.slice(2, 6)} ${cleaned.slice(6)}`;
  }
  return phone;
}

function getInitials(name: string): string {
  if (!name || /^[\d\+\-\(\) ]+$/.test(name)) return '';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatDuration(sec: number): string {
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const secs = sec % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export default function Dialer() {
  const { user } = useAuth();
  const {
    isOpen,
    activeNumber,
    activeContactName,
    direction,
    status,
    durationSeconds,
    recordingUrl,
    closeDialer,
    twilioDevice,
    activeTwilioCall,
    makeTwilioCall,
    hangupTwilioCall,
    callId,
    callError,
    myAssignedNumber,
    isLineDisconnected,
    lineDisconnectReason
  } = useDialer();

  const [callNotes, setCallNotes] = useState('');
  const [newContactName, setNewContactName] = useState('');
  const [newCompanyName, setNewCompanyName] = useState('');
  const [showSaveContact, setShowSaveContact] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [showDialpad, setShowDialpad] = useState(false);
  const [isMuted, setIsMuted] = useState(false);

  const startTimestampRef = useRef<number | null>(null);
  const dialingAttemptRef = useRef<string | null>(null);
  const callOpenedAtRef = useRef<string | null>(null);

  // ── Wall-Clock Call Timer (immune to tab background throttling) ───────────
  useEffect(() => {
    if (!isOpen) {
      startTimestampRef.current = null;
      dialingAttemptRef.current = null;
      callOpenedAtRef.current = null;
      setSeconds(0);
      setNewContactName('');
      setNewCompanyName('');
      setShowSaveContact(false);
      setIsMuted(false);
      setShowDialpad(false);
      return;
    }

    if (!callOpenedAtRef.current) {
      callOpenedAtRef.current = new Date().toISOString();
    }

    const isFinished = ['completed', 'no-answer', 'busy', 'canceled', 'rejected', 'failed', 'missed'].includes(status || '');
    if (isFinished) {
      dialingAttemptRef.current = null;
      startTimestampRef.current = null;
      if (durationSeconds > 0) {
        setSeconds(durationSeconds);
      }
      return;
    }

    if (status === 'active') {
      if (!startTimestampRef.current) {
        startTimestampRef.current = Date.now() - (seconds * 1000);
      }
      const interval = setInterval(() => {
        if (startTimestampRef.current) {
          const elapsed = Math.floor((Date.now() - startTimestampRef.current) / 1000);
          setSeconds(elapsed);
        }
      }, 500);
      return () => clearInterval(interval);
    } else {
      startTimestampRef.current = null;
      setSeconds(0);
    }
  }, [isOpen, status, durationSeconds]);

  // ── Trigger Outbound Dialing ─────────────────────────────────────────────
  useEffect(() => {
    if (!isOpen || !activeNumber || direction !== 'outbound' || status !== 'ringing') return;

    if (dialingAttemptRef.current === activeNumber) return;
    if (activeTwilioCall) return;

    dialingAttemptRef.current = activeNumber;
    makeTwilioCall(activeNumber);
  }, [isOpen, activeNumber, direction, status, activeTwilioCall, makeTwilioCall]);

  if (!user || !isOpen) return null;

  const isGenericIncoming = activeContactName === 'Incoming Call' || activeContactName === 'Unknown Contact';
  const hasContactName = Boolean(activeContactName && activeContactName.trim() && !isGenericIncoming && !/^[\d\+\-\(\) ]+$/.test(activeContactName));
  const effectiveContactName = hasContactName ? activeContactName : (newContactName.trim() || 'Unknown Contact');
  const initials = hasContactName ? getInitials(activeContactName || '') : (newContactName.trim() ? getInitials(newContactName) : '');
  const displayPhone = formatPhoneDisplay(activeNumber || '');
  const isFinished = ['completed', 'no-answer', 'busy', 'canceled', 'rejected', 'failed', 'missed'].includes(status || '');

  const handleToggleMute = () => {
    if (!activeTwilioCall) return;
    try {
      const nextMute = !isMuted;
      (activeTwilioCall as any).mute(nextMute);
      setIsMuted(nextMute);
      toast.info(nextMute ? 'Microphone muted' : 'Microphone unmuted');
    } catch (err: any) {
      console.warn('[Dialer] Mute toggle error:', err);
    }
  };

  const handleEndCall = async (overrideStatus?: string | React.MouseEvent) => {
    setIsSaving(true);
    try {
      const saveTimestamp = new Date().toISOString();
      const callTimestamp = callOpenedAtRef.current || new Date(Date.now() - seconds * 1000).toISOString();
      const durationStr = formatDuration(seconds);
      const directionLabel = direction ? direction.toUpperCase() : 'OUTBOUND';

      let assignedNumber = '';
      if (user) {
        try {
          const userSnap = await getDoc(doc(db, 'users', user.uid));
          if (userSnap.exists()) assignedNumber = userSnap.data().assignedNumber || '';
        } catch (uErr) {
          console.warn('[Dialer] User lookup notice:', uErr);
        }
      }

      // If user provided a new contact name, save to contacts collection
      if (newContactName.trim() && activeNumber) {
        try {
          const contactInitials = getInitials(newContactName.trim());
          await addDoc(collection(db, 'contacts'), {
            name: newContactName.trim(),
            company: newCompanyName.trim() || '',
            phone: activeNumber,
            initials: contactInitials,
            contactType: 'Shipper',
            type: 'shipper',
            notes: callNotes.trim() || '',
            userId: user?.uid || null,
            createdAt: callTimestamp,
            updatedAt: saveTimestamp
          });
        } catch (cErr) {
          console.warn('[Dialer] Save new contact error:', cErr);
        }
      }

      const explicitStatus = typeof overrideStatus === 'string' ? overrideStatus : undefined;
      const finalStatus = explicitStatus || ((status === 'ringing' || status === 'connecting') ? 'canceled' : (status || 'completed'));

      // Build payload selectively to prevent clobbering server-attributed metadata
      const logPayload: Record<string, any> = {
        duration: seconds,
        durationFormatted: durationStr,
        direction: direction || 'outbound',
        type: direction || 'outbound',
        status: finalStatus,
        userId: user?.uid || null,
        userName: user?.displayName || user?.email?.split('@')[0] || 'Team Member',
        userEmail: user?.email || '',
        enrichedAt: saveTimestamp
      };

      if (activeNumber) {
        logPayload.phoneNumber = activeNumber;
      }
      if (hasContactName) {
        logPayload.contactName = activeContactName;
      } else if (newContactName.trim()) {
        logPayload.contactName = newContactName.trim();
      }
      if (newCompanyName.trim()) {
        logPayload.company = newCompanyName.trim();
      }
      if (callNotes.trim()) {
        logPayload.notes = callNotes.trim();
      } else if (finalStatus === 'no-answer') {
        logPayload.notes = 'No answer / Recipient unavailable.';
      } else if (finalStatus === 'busy') {
        logPayload.notes = 'Line busy / Call rejected.';
      } else if (finalStatus === 'canceled') {
        logPayload.notes = 'Call canceled before answer.';
      }
      if (assignedNumber) {
        logPayload.assignedNumber = assignedNumber;
      }
      if (recordingUrl) {
        logPayload.recordingUrl = recordingUrl;
        logPayload.audioUrl = recordingUrl;
      }

      // Deduplication check: if callId is not yet resolved, query call_logs for a doc
      // created in the last 2 minutes for this phone number and user to avoid orphan rows.
      // Sort client-side by timestamp descending to pick the newest call log.
      let targetDocId = callId;
      if (!targetDocId && activeNumber && user) {
        try {
          const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
          const q = query(
            collection(db, 'call_logs'),
            where('userId', '==', user.uid),
            where('phoneNumber', '==', activeNumber)
          );
          const snap = await getDocs(q);
          const match = snap.docs
            .map(d => ({ id: d.id, ...(d.data() as any) }))
            .filter(d => (d.timestamp || d.createdAt || '') >= twoMinutesAgo)
            .sort((a, b) => new Date(b.timestamp || b.createdAt || 0).getTime() - new Date(a.timestamp || a.createdAt || 0).getTime())[0];
          if (match) {
            targetDocId = match.id;
          }
        } catch (findErr) {
          console.warn('[Dialer] Existing call_logs doc lookup notice:', findErr);
        }
      }

      // Only set timestamp when creating a brand-new doc; never overwrite the
      // server's original call start time when updating an existing call_logs doc.
      if (!targetDocId) {
        logPayload.timestamp = callTimestamp;
        logPayload.createdAt = callTimestamp;
      }

      if (targetDocId) {
        await setDoc(doc(db, 'call_logs', targetDocId), logPayload, { merge: true });
      } else {
        await addDoc(collection(db, 'call_logs'), logPayload);
      }

      const outcomeLabel =
        finalStatus === 'canceled' ? 'Canceled' :
        finalStatus === 'no-answer' ? 'No answer' :
        finalStatus === 'busy' ? 'Line busy' :
        finalStatus === 'failed' ? 'Failed' :
        finalStatus === 'rejected' ? 'Rejected' :
        'Completed';

      await addDoc(collection(db, 'activities'), {
        type: 'call',
        description: `${directionLabel} Call with ${effectiveContactName || activeNumber} (${durationStr}): "${callNotes.trim() || outcomeLabel}"`,
        timestamp: callTimestamp,
        userId: user?.uid
      });

      toast.success(newContactName.trim() ? 'Call log and new contact saved!' : 'Call log saved to CRM');
    } catch (error: any) {
      console.error('Error saving call log:', error);
      toast.error('Failed to save log: ' + error.message);
    } finally {
      setIsSaving(false);
      setCallNotes('');
      hangupTwilioCall();
      closeDialer();
    }
  };

  const handleDismissOrClose = () => {
    const hasNotes = Boolean(callNotes.trim());
    if (['connecting', 'ringing', 'active'].includes(status || '') || activeTwilioCall) {
      hangupTwilioCall();
    }
    // Auto-save call notes on close/dismiss whenever notes were typed (mid-call or finished)
    if (hasNotes) {
      handleEndCall();
      return;
    }
    closeDialer();
  };

  const getStatusText = () => {
    if (status === 'connecting') return 'Connecting...';
    if (status === 'ringing') return direction === 'inbound' ? 'Incoming Call' : 'Calling...';
    if (status === 'active') return direction === 'inbound' ? 'Inbound Call' : 'Active Call';
    if (status === 'completed') return 'Call Summary';
    if (status === 'no-answer') return 'No Answer';
    if (status === 'busy') return 'Line Busy';
    if (status === 'canceled') return 'Call Canceled';
    if (status === 'rejected') return 'Call Rejected';
    if (status === 'failed') return 'Call Failed';
    if (status === 'missed') return 'Missed Call';
    return 'Phone Call';
  };

  return (
    <div className="fixed bottom-6 right-6 max-w-[calc(100vw-3rem)] w-84 bg-white rounded-2xl shadow-2xl border border-slate-200/80 overflow-hidden z-50 flex flex-col transform transition-all animate-in slide-in-from-bottom-4 duration-200 font-sans">
      
      {/* ── Header ─────────────────────────────────────────────── */}
      <div className="bg-slate-900 px-4 py-3 flex justify-between items-center text-white">
        <div className="flex items-center gap-2">
          <div className={`w-2 h-2 rounded-full ${
            status === 'connecting' ? 'bg-purple-400 animate-pulse' :
            status === 'ringing' ? 'bg-amber-400 animate-ping' : 
            status === 'active' ? 'bg-emerald-400 animate-pulse' :
            status === 'completed' ? 'bg-slate-400' :
            'bg-rose-400'
          }`} />
          <span className="text-xs font-semibold text-slate-200">
            {getStatusText()}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {status === 'active' && (
            <button 
              type="button"
              onClick={() => setShowDialpad(!showDialpad)}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${showDialpad ? 'bg-slate-800 text-orange-400' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
              title="Touchtones (DTMF)"
            >
              <Keyboard size={15} />
            </button>
          )}
          <button 
            type="button"
            onClick={handleDismissOrClose} 
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            title="Close"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* ── Persistent Disconnected Warning Banner ─────────── */}
      {isLineDisconnected && (
        <div className="bg-amber-950/90 border-b border-amber-500/30 px-3.5 py-1.5 flex items-center gap-2 text-amber-200 text-[11px] leading-tight font-medium animate-in fade-in">
          <AlertCircle size={14} className="text-amber-400 shrink-0" />
          <span>
            Voice line disconnected — inbound calls unavailable
            {lineDisconnectReason ? ` (${lineDisconnectReason})` : ''}
          </span>
        </div>
      )}

      {/* ── Contact Details & Dynamic Animations ─────────────────── */}
      <div className="p-5 pb-3 text-center flex flex-col items-center relative">
        <div className="relative mb-3 flex items-center justify-center">
          {/* Sonar pulse animation when ringing */}
          {status === 'ringing' && (
            <>
              <span className="absolute -inset-2 rounded-2xl bg-amber-400/25 animate-ping pointer-events-none" />
              <span className="absolute -inset-4 rounded-2xl bg-amber-400/10 animate-pulse pointer-events-none" />
            </>
          )}

          {/* Active call subtle ambient glow */}
          {status === 'active' && (
            <span className="absolute -inset-1.5 rounded-2xl bg-emerald-500/20 animate-pulse pointer-events-none" />
          )}

          <div className={`w-14 h-14 rounded-2xl border flex items-center justify-center shadow-sm relative z-10 transition-all ${
            status === 'active'
              ? 'bg-gradient-to-b from-emerald-50 to-teal-50 border-emerald-300/80 text-emerald-800'
              : status === 'ringing'
              ? 'bg-gradient-to-b from-amber-50 to-orange-50 border-amber-300/80 text-amber-800'
              : 'bg-gradient-to-b from-slate-100 to-slate-200/70 border-slate-200 text-slate-700'
          }`}>
            {hasContactName && initials ? (
              <span className="font-bold text-base tracking-wide">{initials}</span>
            ) : (
              <User size={22} className={status === 'active' ? 'text-emerald-600' : status === 'ringing' ? 'text-amber-600' : 'text-slate-500'} />
            )}
          </div>
        </div>

        <h3 className="text-base font-bold text-slate-900 truncate max-w-[240px]">
          {hasContactName ? activeContactName : (displayPhone || 'Direct Call')}
        </h3>

        {hasContactName && displayPhone && (
          <p className="text-xs text-slate-500 font-mono mt-0.5">{displayPhone}</p>
        )}

        {myAssignedNumber && (
          <p className="text-[11px] text-slate-400 font-mono mt-0.5 flex items-center justify-center gap-1">
            <span>{direction === 'inbound' ? 'Line:' : 'Calling from:'}</span>
            <span className="font-semibold text-slate-600">{formatPhoneDisplay(myAssignedNumber)}</span>
          </p>
        )}

        {/* ── Timer / Ringing Indicator / Audio Visualizer ─────── */}
        <div className="mt-2.5 flex items-center justify-center">
          {status === 'ringing' ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200/80 px-2.5 py-0.5 rounded-full animate-pulse">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />
              {direction === 'inbound' ? 'Incoming call...' : 'Dialing recipient...'}
            </span>
          ) : status === 'connecting' ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200/80 px-2.5 py-0.5 rounded-full animate-pulse">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-ping" />
              Requesting mic & connecting...
            </span>
          ) : status === 'failed' ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200/80 px-2.5 py-0.5 rounded-full">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
              Call Failed
            </span>
          ) : status === 'active' ? (
            <div className="inline-flex items-center gap-2 text-xs font-mono font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-3 py-1 rounded-full shadow-xs">
              {/* Soundwave live equalizer bars */}
              <div className="flex items-end gap-0.5 h-3 px-0.5">
                <span className="w-0.5 h-2 bg-emerald-500 rounded-full animate-pulse" />
                <span className="w-0.5 h-3 bg-emerald-600 rounded-full animate-pulse" style={{ animationDelay: '150ms' }} />
                <span className="w-0.5 h-2.5 bg-emerald-500 rounded-full animate-pulse" style={{ animationDelay: '300ms' }} />
                <span className="w-0.5 h-3.5 bg-emerald-600 rounded-full animate-pulse" style={{ animationDelay: '75ms' }} />
              </div>
              <span>{formatDuration(seconds)}</span>
              {isMuted && (
                <span className="text-[9px] font-sans font-extrabold text-rose-600 bg-rose-100 px-1 py-0.2 rounded tracking-wide">
                  MUTED
                </span>
              )}
            </div>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-slate-600 bg-slate-100 px-2.5 py-0.5 rounded-full">
              <Clock size={11} className="text-slate-400" />
              {formatDuration(seconds)}
            </span>
          )}
        </div>
      </div>

      {/* ── DTMF Dialpad ────────────────────────────────────────── */}
      {showDialpad && status === 'active' && (
        <div className="px-5 py-3 border-t border-b border-slate-100 bg-slate-50/70 space-y-2 animate-in fade-in slide-in-from-top-2 duration-150">
          <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider text-center">Touchtones</p>
          <div className="grid grid-cols-3 gap-2 max-w-[150px] mx-auto">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'].map(digit => (
              <button
                key={digit}
                type="button"
                onClick={() => {
                  if (activeTwilioCall) {
                    activeTwilioCall.sendDigits(digit);
                  }
                }}
                className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-orange-50 hover:border-orange-200 text-slate-800 hover:text-orange-600 font-semibold flex items-center justify-center text-sm shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                {digit}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── In-Call Action Controls (Mute / Keypad / Hangup / Answer) ── */}
      {!isFinished && (
        <div className="px-5 py-3 flex items-center justify-center gap-3">
          {/* Answer button or softphone-not-connected state for inbound ringing */}
          {status === 'ringing' && direction === 'inbound' && (
            activeTwilioCall ? (
              <div className="flex flex-col items-center gap-1">
                <button 
                  type="button"
                  onClick={() => {
                    try { stopSound('ringtone'); } catch {}
                    try { stopSound('ringback'); } catch {}
                    activeTwilioCall.accept();
                  }}
                  className="w-12 h-12 rounded-full text-white flex items-center justify-center shadow-lg transition-transform active:scale-95 cursor-pointer bg-emerald-500 hover:bg-emerald-600 shadow-emerald-500/25"
                  title="Answer Call"
                >
                  <PhoneCall size={20} />
                </button>
              </div>
            ) : (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/80 text-amber-800 text-xs flex items-center gap-2 max-w-[210px] animate-in fade-in">
                <AlertCircle size={16} className="text-amber-600 shrink-0" />
                <span className="text-[11px] font-medium leading-tight text-left">
                  Browser softphone not connected — call is ringing on the line
                </span>
              </div>
            )
          )}

          {/* Mute toggle button for active calls */}
          {status === 'active' && (
            <button
              type="button"
              onClick={handleToggleMute}
              className={`w-11 h-11 rounded-full flex items-center justify-center transition-all active:scale-95 shadow-sm cursor-pointer ${
                isMuted
                  ? 'bg-rose-100 border border-rose-300 text-rose-600 hover:bg-rose-200'
                  : 'bg-slate-100 border border-slate-200 text-slate-700 hover:bg-slate-200 hover:text-slate-900'
              }`}
              title={isMuted ? 'Unmute microphone' : 'Mute microphone'}
            >
              {isMuted ? <MicOff size={18} /> : <Mic size={18} />}
            </button>
          )}

          {/* DTMF Keypad toggle button */}
          {status === 'active' && (
            <button
              type="button"
              onClick={() => setShowDialpad(!showDialpad)}
              className={`w-11 h-11 rounded-full flex items-center justify-center transition-all active:scale-95 shadow-sm cursor-pointer ${
                showDialpad
                  ? 'bg-orange-100 border border-orange-300 text-orange-600'
                  : 'bg-slate-100 border border-slate-200 text-slate-700 hover:bg-slate-200 hover:text-slate-900'
              }`}
              title="Touchtones (Keypad)"
            >
              <Keyboard size={18} />
            </button>
          )}

          {/* End Call / Decline Button */}
          <button 
            type="button"
            onClick={() => {
              hangupTwilioCall();
              if (status === 'ringing' && direction === 'inbound') {
                closeDialer();
                return;
              }
              if (status !== 'active') handleEndCall('canceled');
            }}
            disabled={isSaving}
            className="w-12 h-12 rounded-full bg-rose-500 hover:bg-rose-600 text-white flex items-center justify-center shadow-lg shadow-rose-500/25 transition-transform active:scale-95 disabled:opacity-50 cursor-pointer"
            title={status === 'ringing' && direction === 'inbound' ? 'Decline Call' : 'End Call'}
          >
            <PhoneOff size={20} />
          </button>
        </div>
      )}

      {/* ── Call Notes & Post-Call Summary ──────────────────────── */}
      <div className="p-4 bg-slate-50/70 border-t border-slate-100 flex flex-col gap-2.5">
        {status === 'failed' && (
          <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200/80 text-rose-700 text-xs flex items-start gap-2 animate-in fade-in">
            <AlertCircle size={15} className="text-rose-500 shrink-0 mt-0.5" />
            <div className="text-[11px] leading-tight">
              <span className="font-semibold block text-rose-800 mb-0.5">Could not connect call</span>
              {callError || 'Connection could not be established. Please click Retry Call below.'}
            </div>
          </div>
        )}

        {status === 'no-answer' && (
          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/80 text-amber-800 text-xs flex items-start gap-2 animate-in fade-in">
            <PhoneOff size={15} className="text-amber-600 shrink-0 mt-0.5" />
            <div className="text-[11px] leading-tight">
              <span className="font-semibold block text-amber-900 mb-0.5">No Answer / Call Timed Out</span>
              The recipient phone rang, but nobody answered. Click Redial below to try again, or save a note.
            </div>
          </div>
        )}

        {status === 'busy' && (
          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/80 text-amber-800 text-xs flex items-start gap-2 animate-in fade-in">
            <PhoneOff size={15} className="text-amber-600 shrink-0 mt-0.5" />
            <div className="text-[11px] leading-tight">
              <span className="font-semibold block text-amber-900 mb-0.5">Line Busy</span>
              The recipient's line was busy or rejected the call. Click Redial below to try again shortly, or save a note.
            </div>
          </div>
        )}

        <div className="flex items-center justify-between">
          <label className="text-[11px] font-semibold text-slate-500 flex items-center gap-1.5">
            <FileText size={12} className="text-slate-400" />
            {isFinished ? 'Call Notes' : 'In-Call Notes'}
          </label>
          <span className="text-[10px] text-slate-400">Optional</span>
        </div>

        <textarea 
          value={callNotes}
          onChange={(e) => setCallNotes(e.target.value)}
          placeholder={isFinished ? 'Add key discussion points, commitments, or follow-ups...' : 'Type notes while on the call...'}
          className="w-full h-16 bg-white border border-slate-200 rounded-xl p-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition-all resize-none shadow-xs"
        />

        {isFinished && !hasContactName && (
          <div className="space-y-1.5 pt-1 border-t border-slate-200/60">
            <button
              type="button"
              onClick={() => setShowSaveContact(!showSaveContact)}
              className="text-[11px] font-bold text-orange-600 hover:text-orange-700 flex items-center justify-between w-full cursor-pointer"
            >
              <span>+ Save to Contacts Tab</span>
              <span className="text-[10px] text-slate-400">{showSaveContact ? 'Hide' : 'Add Name/Company'}</span>
            </button>

            {showSaveContact && (
              <div className="grid grid-cols-2 gap-1.5 animate-in fade-in slide-in-from-top-1">
                <input
                  type="text"
                  placeholder="Contact Name"
                  value={newContactName}
                  onChange={(e) => setNewContactName(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-orange-500"
                />
                <input
                  type="text"
                  placeholder="Company"
                  value={newCompanyName}
                  onChange={(e) => setNewCompanyName(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-orange-500"
                />
              </div>
            )}
          </div>
        )}

        {isFinished && (
          <div className="flex flex-col gap-1.5 mt-1">
            {['failed', 'no-answer', 'busy', 'canceled', 'rejected'].includes(status || '') && activeNumber && (
              <button 
                type="button"
                onClick={() => {
                  callOpenedAtRef.current = new Date().toISOString();
                  dialingAttemptRef.current = null;
                  setSeconds(0);
                  makeTwilioCall(activeNumber);
                }}
                className={`w-full py-2.5 px-4 text-white text-xs font-semibold rounded-xl shadow-sm active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  status === 'no-answer' || status === 'busy'
                    ? 'bg-amber-600 hover:bg-amber-700 shadow-amber-600/20'
                    : 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/20'
                }`}
              >
                <PhoneCall size={14} />
                <span>{status === 'no-answer' ? 'Redial (No Answer)' : status === 'busy' ? 'Redial (Busy)' : 'Retry Call'}</span>
              </button>
            )}
            <button 
              type="button"
              onClick={() => handleEndCall()}
              disabled={isSaving}
              className="w-full py-2.5 px-4 bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold rounded-xl shadow-sm shadow-orange-600/20 active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {isSaving ? (
                <span>Saving log...</span>
              ) : (
                <>
                  <Check size={14} />
                  <span>{newContactName.trim() ? 'Save Call & Contact' : 'Save Call Log'}</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDismissOrClose}
              className="text-[11px] text-slate-400 hover:text-slate-600 text-center py-1 transition-colors cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
