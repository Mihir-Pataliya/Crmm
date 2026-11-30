import { useState, useEffect, useRef, useMemo, Fragment } from 'react';
import { 
  Phone, PhoneCall, PhoneMissed, PhoneForwarded, MessageSquare, Search,
  Play, Pause, Download, Trash2, Send, Volume2, VolumeX, Clock,
  FileText, AlertCircle, Upload, Loader2, ShieldAlert, ChevronRight,
  Building2, User, Filter, Calendar, UserPlus, RefreshCw, CheckCircle2, UserCheck, ChevronDown
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useDialer } from '../contexts/DialerContext';
import { useRole, CANONICAL_TEAM_MEMBERS } from '../contexts/RoleContext';
import { TEAM_CONFIG } from '../config/teamConfig';
import { db, collection, query, where, or, onSnapshot, setDoc, doc, getDoc, updateDoc, deleteDoc, addDoc, limit, orderBy, getDocs, writeBatch } from '../lib/firebase';
import { toast } from '../lib/toast';
import { apiFetch } from '../lib/api';
import { getBackendUrl } from '../lib/backendUrl';
import { formatToE164 } from '../utils/normalizePhone';

import ImportTelephonyModal from '../components/ImportTelephonyModal';
import { CallRecordingPlayer } from '../components/telephony/CallRecordingPlayer';
import { TelephonyAnalytics } from '../components/telephony/TelephonyAnalytics';
import SaveContactFromCallModal from '../components/telephony/SaveContactFromCallModal';
const API_URL = getBackendUrl();

export function cleanPhoneStr(p: string | null | undefined): string {
  if (!p) return '';
  let str = String(p);
  if (str.includes('@')) str = str.split('@')[0];
  str = str.replace('sip:', '').replace('client:', '');
  return str.replace(/[^\d]/g, '');
}

function formatPhoneDisplay(phone: string): string {
  if (!phone) return '';
  const cleaned = phone.replace(/[^\d+]/g, '');
  if (cleaned.startsWith('04') && cleaned.length === 10) {
    return `${cleaned.slice(0, 4)} ${cleaned.slice(4, 7)} ${cleaned.slice(7)}`;
  }
  if (cleaned.startsWith('+614') && cleaned.length === 12) {
    return `+61 ${cleaned.slice(3, 6)} ${cleaned.slice(6, 9)} ${cleaned.slice(9)}`;
  }
  if (cleaned.startsWith('614') && cleaned.length === 11) {
    return `+61 ${cleaned.slice(2, 5)} ${cleaned.slice(5, 8)} ${cleaned.slice(8)}`;
  }
  if (cleaned.startsWith('+61') && cleaned.length === 12) {
    return `+61 ${cleaned.slice(3, 4)} ${cleaned.slice(4, 8)} ${cleaned.slice(8)}`;
  }
  if (cleaned.startsWith('0') && cleaned.length === 10) {
    return `(${cleaned.slice(0, 2)}) ${cleaned.slice(2, 6)} ${cleaned.slice(6)}`;
  }
  return phone;
}

// ─── Main Component ────────────────────────────────────────────────────────
export default function TelephonyHub() {
  const { user } = useAuth();
  const { isAdmin, teamMembers, myTeamMemberIds, canSeeAllData } = useRole();
  const { openDialer } = useDialer();

  const [activeTab, setActiveTab] = useState<'calls' | 'sms'>('calls');

  const [showImportModal, setShowImportModal] = useState(false);
  const [saveContactModal, setSaveContactModal] = useState<{
    isOpen: boolean;
    phone: string;
    name?: string;
    company?: string;
    notes?: string;
    callLogId?: string;
  }>({ isOpen: false, phone: '' });

  const [fetchingRec, setFetchingRec] = useState<Record<string, boolean>>({});

  // Calls logs & messages state (Hydrated instantly from local cache for 0ms initial load)
  const [callLogs, setCallLogs] = useState<any[]>(() => {
    try {
      const cached = localStorage.getItem('crm_call_logs_cache');
      if (cached) {
        const parsed = JSON.parse(cached);
        // Purge if legacy bloated cache (3k+ records) is stuck in localStorage
        if (Array.isArray(parsed) && parsed.length > 0 && parsed.length <= 150) {
          return parsed;
        } else {
          localStorage.removeItem('crm_call_logs_cache');
        }
      }
    } catch {}
    return [];
  });
  const callLogsRef = useRef<any[]>(callLogs);
  useEffect(() => {
    callLogsRef.current = callLogs;
  }, [callLogs]);
  const [messages, setMessages] = useState<any[]>([]);
  const [crmContacts, setCrmContacts] = useState<any[]>([]);
  const [crmCompanies, setCrmCompanies] = useState<any[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [isDeduplicating, setIsDeduplicating] = useState(false);
  const [syncStatus, setSyncStatus] = useState<{ active: boolean, calls: number, sms: number }>({ active: false, calls: 0, sms: 0 });
  
  // Call History filters & search
  const [callSearch, setCallSearch] = useState('');
  const [directionFilter, setDirectionFilter] = useState<'all' | 'inbound' | 'outbound' | 'missed'>('all');
  const [timeRangeFilter, setTimeRangeFilter] = useState<'all' | 'today' | 'week' | 'month'>('all');
  const [repFilter, setRepFilter] = useState<string>('all');
  const [viewScope, setViewScope] = useState<'my' | 'all'>('all');
  const [showMyCallsOnly, setShowMyCallsOnly] = useState(false);
  const [displayLimit, setDisplayLimit] = useState(50);
  const [expandedCallId, setExpandedCallId] = useState<string | null>(null);
  const [editingNotes, setEditingNotes] = useState<Record<string, string>>({});
  const [savingNotes, setSavingNotes] = useState<Record<string, boolean>>({});

  // Ensure Admins and Managers default to viewing all team calls
  useEffect(() => {
    if (isAdmin || canSeeAllData) {
      setViewScope('all');
      setShowMyCallsOnly(false);
    }
  }, [isAdmin, canSeeAllData]);

  const [noRecordingChecked, setNoRecordingChecked] = useState<Record<string, boolean>>({});
  const [isSyncingRecordings, setIsSyncingRecordings] = useState(false);
  const [lastSyncedTime, setLastSyncedTime] = useState<string>('');
  const [persistedRecordingsCount, setPersistedRecordingsCount] = useState<number>(0);

  // Phase D5: sync watermark shown as a header chip (last synced + source).
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [lastSyncSource, setLastSyncSource] = useState<string>('');
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const manualSyncPendingRef = useRef(false);

  // Auto-sync on open: "Syncing\u2026" indicator for the automatic mount sync,
  // plus a strict-mode double-mount guard so it fires exactly once per open.
  const [autoSyncing, setAutoSyncing] = useState(false);
  const mountSyncFiredRef = useRef(false);

  // Phase D6: bulk reassignment selection (admin, desktop call table).
  const [selectedLogIds, setSelectedLogIds] = useState<Record<string, boolean>>({});
  const [reassignRepUid, setReassignRepUid] = useState('');
  const [reassignNumber, setReassignNumber] = useState('');
  const [isReassigning, setIsReassigning] = useState(false);

  const isRecentCall = (log: any): boolean => {
    if (!log?.timestamp) return false;
    const logTime = log.timestamp?.seconds 
      ? log.timestamp.seconds * 1000 
      : new Date(log.timestamp).getTime();
    return !isNaN(logTime) && (Date.now() - logTime < 3600 * 1000);
  };

  const handleFetchRecording = async (logId: string, phone: string, callSid?: string) => {
    const key = logId || callSid || phone;
    setFetchingRec(prev => ({ ...prev, [key]: true, [logId]: true }));
    try {
      const targetLog = callLogs.find(l => l.id === logId);
      const durSec = targetLog ? durationToSeconds(targetLog.duration) : 0;
      const url = `${API_URL}/api/twilio/fetch-recording?callLogId=${encodeURIComponent(logId || '')}&callSid=${encodeURIComponent(callSid || logId || '')}&phone=${encodeURIComponent(phone || '')}&duration=${durSec}`;
      const res = await apiFetch(url);
      
      const contentType = res.headers.get('content-type') || '';
      let data: any = {};
      if (contentType.includes('application/json')) {
        data = await res.json();
      } else {
        const text = await res.text();
        try {
          data = JSON.parse(text);
        } catch {
          throw new Error('Twilio recording is still processing or compiling. Please check again in a few seconds.');
        }
      }

      if (data.success && data.recordingUrl) {
        toast.success('Call recording synced!');
        // Update local state immediately so audio player renders
        setCallLogs(prev => prev.map(l => {
          if (l.id === logId || (callSid && l.id === callSid) || (phone && l.phoneNumber === phone && !l.recordingUrl)) {
            return {
              ...l,
              recordingUrl: data.recordingUrl,
              audioUrl: data.recordingUrl,
              recordingSid: data.recordingSid,
              recordingDuration: data.duration
            };
          }
          return l;
        }));

        // Persist to Firestore permanently
        if (logId) {
          updateDoc(doc(db, 'call_logs', logId), {
            recordingUrl: data.recordingUrl,
            audioUrl: data.recordingUrl,
            recordingSid: data.recordingSid,
            recordingDuration: data.duration
          }).catch(err => console.warn('Firestore recording persist error:', err));
        }
      } else {
        setNoRecordingChecked(prev => ({ ...prev, [logId]: true }));
        toast.info(data.message || 'No recording was captured for this call on Twilio.');
      }
    } catch (err: any) {
      console.error('Fetch recording error:', err);
      toast.error(err.message || 'Failed to fetch recording.');
    } finally {
      setFetchingRec(prev => ({ ...prev, [key]: false, [logId]: false }));
    }
  };

  // Canonical team members fallback + dynamic registered users
  const availableReps = useMemo(() => {
    const map = new Map<string, { uid: string; name: string; email: string }>();
    CANONICAL_TEAM_MEMBERS.forEach(m => {
      map.set(m.uid, { uid: m.uid, name: m.name, email: m.email });
    });
    (teamMembers || []).forEach(m => {
      if (m.uid && m.name) {
        map.set(m.uid, { uid: m.uid, name: m.name, email: m.email });
      }
    });
    return Array.from(map.values());
  }, [teamMembers]);

  // forceAll=true appends ?forceAll=1 for a full rescan (one-time first-run
  // backfill only). The manual "Sync now" button and every automatic trigger
  // use watermark-based incremental sync; the heavy backfill is the admin
  // "Force Full Sync" button (POST /api/twilio/history).
  const handleSyncAllRecordings = async (interactive: boolean = false, silent: boolean = false, forceAll: boolean = false) => {
    if (isSyncingRecordings) return;
    if (!silent) setIsSyncingRecordings(true);
    try {
      const teamMap: Record<string, string> = {};
      if (user?.uid && myAssignedNumber) teamMap[formatToE164(myAssignedNumber)] = user.uid;
      teamMembers?.forEach(m => {
        if (m.assignedNumber && m.uid) teamMap[m.assignedNumber] = m.uid;
      });

      const res = await apiFetch(`${API_URL}/api/twilio/sync-all-recordings${forceAll ? '?forceAll=1' : ''}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          teamMembers, 
          teamMap,
          userId: user?.uid,
          userEmail: user?.email,
          all: viewScope === 'all' || Boolean(isAdmin || canSeeAllData),
          scope: viewScope
        })
      });
      const data = await res.json();
      if (!data.success || !data.recordings?.length) {
        if (interactive) toast.info('Recordings are up to date.');
        return;
      }

      const twilioRecs: any[] = data.recordings;
      setPersistedRecordingsCount(twilioRecs.length);
      setLastSyncedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));

      let matchedCount = 0;
      const currentBaseLogs = callLogsRef.current || callLogs;
      const updatedLogs = [...currentBaseLogs];
      const opsToCommit: { id: string; data: any }[] = [];

      for (const rec of twilioRecs) {
        const rawDur = rec.duration || rec.recordingDuration || 0;
        const durInSec = Math.max(0, parseInt(rawDur, 10) || 0);
        const m = Math.floor(durInSec / 60);
        const s = durInSec % 60;
        const durStr = `00:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;

        const isOutbound = rec.direction ? (rec.direction.includes('outbound') || rec.direction.includes('originating')) : !rec.to?.includes('sip:');
        let externalNumber = rec.phoneNumber && rec.phoneNumber !== 'Unknown' 
          ? rec.phoneNumber 
          : ((rec.externalNumber || (isOutbound ? rec.to : rec.from)) || '');
        let internalNumber = rec.assignedNumber || (isOutbound ? rec.from : rec.to) || '';
        if (externalNumber.includes('sip:')) externalNumber = externalNumber.split('@')[0].replace('sip:', '');
        if (internalNumber.includes('sip:')) internalNumber = internalNumber.split('@')[0].replace('sip:', '');

        // Guarantee contact phone is never the agent's own assigned number
        const resolvedAgent = resolveAgentFromTeam({ from: internalNumber, to: externalNumber, ...rec });
        const repDigits = (myAssignedNumber || '').replace(/[^\d]/g, '').slice(-9);
        if (repDigits && externalNumber.replace(/[^\d]/g, '').endsWith(repDigits)) {
          const alt = isOutbound ? rec.to : rec.from;
          if (alt && !alt.replace(/[^\d]/g, '').endsWith(repDigits)) {
            externalNumber = alt.includes('sip:') ? alt.split('@')[0].replace('sip:', '') : alt;
          }
        }
        let effectiveUserId = (rec.userId && rec.userId !== 'unassigned') 
          ? rec.userId 
          : (resolvedAgent.uid || 'unassigned');
        const effectiveUserName = (rec.userName && rec.userName !== 'Unassigned' && rec.userName !== 'Sales Rep')
          ? rec.userName
          : (resolvedAgent.name || 'Unassigned');
        const effectiveUserEmail = rec.userEmail || resolvedAgent.email || '';
        const effectiveAssignedNumber = rec.assignedNumber || internalNumber || '';

        // If user matches current logged-in user email, guarantee user.uid alignment for Firestore queries
        if (user?.email && effectiveUserEmail && effectiveUserEmail.toLowerCase() === user.email.toLowerCase()) {
          effectiveUserId = user.uid;
        }

        const effectiveStreamUrl = rec.recordingUrl || rec.audioUrl || rec.url || (rec.sid ? `/api/twilio/recording-stream?sid=${rec.sid}` : '');
        const isoTimestamp = rec.timestamp 
          ? (typeof rec.timestamp === 'string' ? rec.timestamp : (rec.timestamp.seconds ? new Date(rec.timestamp.seconds * 1000).toISOString() : new Date().toISOString()))
          : (rec.dateCreated ? new Date(rec.dateCreated).toISOString() : new Date().toISOString());

        const recParties = [cleanPhoneStr(rec.from).replace(/[^\d]/g, '').slice(-8), cleanPhoneStr(rec.to).replace(/[^\d]/g, '').slice(-8)].filter(Boolean).sort().join('_');
        const recMs = new Date(isoTimestamp).getTime();

        const matchIndex = updatedLogs.findIndex(l => {
          if (rec.callSid && (l.id === rec.callSid || (l as any).callSid === rec.callSid)) return true;
          if (rec.sid && (l.recordingSid === rec.sid || l.id === rec.sid)) return true;
          if (rec.parentCallSid && (l.id === rec.parentCallSid || (l as any).callSid === rec.parentCallSid)) return true;
          if (rec.childCallSid && (l.id === rec.childCallSid || (l as any).callSid === rec.childCallSid)) return true;
          
          const logParties = [cleanPhoneStr(l.from).replace(/[^\d]/g, '').slice(-8), cleanPhoneStr(l.to).replace(/[^\d]/g, '').slice(-8)].filter(Boolean).sort().join('_');
          const logMs = l.timestamp?.seconds ? l.timestamp.seconds * 1000 : new Date(l.timestamp || 0).getTime();
          if (recParties && logParties && recParties === logParties && Math.abs(recMs - logMs) <= 60000) {
            return true;
          }

          const durSec = durationToSeconds(l.duration);
          const recPhoneClean = (externalNumber || '').replace(/[^\d]/g, '').slice(-8);
          const logPhoneClean = (l.phoneNumber || '').replace(/[^\d]/g, '').slice(-8);
          if (recPhoneClean && logPhoneClean && recPhoneClean === logPhoneClean) {
            if (rawDur > 0 && Math.abs(durSec - rawDur) <= 10) return true;
            if (Math.abs(recMs - logMs) < 60000) return true;
          }
          return false;
        });

        if (matchIndex !== -1) {
          const matchedCall = updatedLogs[matchIndex];
          const currentDurSec = durationToSeconds(matchedCall.duration);
          const needsDuration = (currentDurSec === 0 && durInSec > 0);
          const needsRecording = (!matchedCall.recordingUrl || !matchedCall.audioUrl) && Boolean(effectiveStreamUrl);

          if (needsRecording || needsDuration) {
            const finalDur = (needsDuration || !matchedCall.duration || matchedCall.duration === '00:00') ? durStr : matchedCall.duration;
            const updatedItem = {
              ...matchedCall,
              duration: finalDur,
              durationFormatted: finalDur,
              status: matchedCall.status === 'in-progress' || matchedCall.status === 'ringing' ? (rec.status || 'completed') : (matchedCall.status || rec.status || 'completed'),
              recordingUrl: effectiveStreamUrl || matchedCall.recordingUrl,
              audioUrl: effectiveStreamUrl || matchedCall.audioUrl,
              recordingSid: rec.sid || rec.recordingSid || matchedCall.recordingSid,
              recordingDuration: rawDur || matchedCall.recordingDuration
            };
            updatedLogs[matchIndex] = updatedItem;
            matchedCount++;
            opsToCommit.push({
              id: matchedCall.id,
              data: {
                duration: updatedItem.duration,
                durationFormatted: updatedItem.durationFormatted,
                status: updatedItem.status,
                recordingUrl: updatedItem.recordingUrl,
                audioUrl: updatedItem.audioUrl,
                recordingSid: updatedItem.recordingSid,
                recordingDuration: updatedItem.recordingDuration
              }
            });
          }
        } else {
          // NEW CALL FROM TWILIO / 3CX THAT WAS NOT YET IN LOCAL STATE
          const newCall = {
            id: rec.callSid || rec.sid,
            callSid: rec.callSid || rec.sid,
            parentCallSid: rec.parentCallSid || null,
            childCallSid: rec.childCallSid || null,
            phoneNumber: externalNumber || 'Unknown',
            contactName: rec.contactName || 'Twilio Contact',
            company: rec.company || '',
            from: isOutbound ? (internalNumber || rec.from) : (externalNumber || rec.to),
            to: isOutbound ? (externalNumber || rec.to) : (internalNumber || rec.from),
            assignedNumber: effectiveAssignedNumber,
            direction: isOutbound ? 'outbound' : 'inbound',
            type: isOutbound ? 'outbound' : 'inbound',
            duration: durStr,
            durationFormatted: durStr,
            status: rec.status || 'completed',
            audioUrl: effectiveStreamUrl,
            recordingUrl: effectiveStreamUrl,
            directMp3Url: rec.directMp3Url || rec.url,
            recordingSid: rec.sid || rec.recordingSid,
            recordingDuration: durInSec,
            userId: effectiveUserId,
            userName: effectiveUserName,
            userEmail: effectiveUserEmail,
            timestamp: isoTimestamp,
            notes: 'Call Status: completed',
            source: 'Twilio 24/7 Recording Sync'
          };
          updatedLogs.push(newCall);
          matchedCount++;

          opsToCommit.push({ id: newCall.id, data: newCall });
        }
      }

      // Re-sort logs newest first
      updatedLogs.sort((a: any, b: any) => {
        const getMs = (ts: any) => {
          if (!ts) return 0;
          if (ts.seconds) return ts.seconds * 1000;
          if (typeof ts === 'string') return new Date(ts).getTime();
          if (typeof ts === 'number') return ts;
          return 0;
        };
        return getMs(b.timestamp) - getMs(a.timestamp);
      });

      if (matchedCount > 0 || updatedLogs.length > currentBaseLogs.length) {
        setCallLogs(updatedLogs);
        callLogsRef.current = updatedLogs;
      }

      // Commit to Firestore in batched chunks (up to 450 per batch)
      if (opsToCommit.length > 0 && user) {
        try {
          const chunkSize = 450;
          for (let i = 0; i < opsToCommit.length; i += chunkSize) {
            const batch = writeBatch(db);
            const chunk = opsToCommit.slice(i, i + chunkSize);
            for (const op of chunk) {
              batch.set(doc(db, 'call_logs', op.id), op.data, { merge: true });
            }
            await batch.commit();
          }
        } catch (bErr) {
          console.warn('[TelephonyHub] Firestore batch write note:', bErr);
        }
      }

      if (interactive) {
        toast.success(`24/7 Sync Complete: ${twilioRecs.length} total recordings verified.`);
      }
    } catch (err: any) {
      console.warn('[Telephony 24/7 Background Sync Note]:', err?.message);
      if (interactive) {
        toast.error('Sync error: ' + (err?.message || 'Unable to connect to telephony service'));
      }
    } finally {
      setIsSyncingRecordings(false);
    }
  };

  // Keep local cache synced for 0ms loading on next page open
  useEffect(() => {
    if (callLogs && callLogs.length > 0) {
      try {
        localStorage.setItem('crm_call_logs_cache', JSON.stringify(callLogs.slice(0, 100)));
      } catch {}
    }
  }, [callLogs]);

  // ─── 24/7 Live Twilio Call History Sync Engine ───────────────────────────
  const fetchLiveCalls = async (silent = false) => {
    if (!user) return;
    try {
      const isFullAdmin = Boolean(isAdmin || canSeeAllData);
      const effectiveScope = isFullAdmin ? viewScope : 'my';
      const userEmailParam = user.email ? `&userEmail=${encodeURIComponent(user.email)}` : '';
      const limitParam = isFullAdmin ? '&limit=5000' : '&limit=2000';
      const res = await apiFetch(`${API_URL}/api/twilio/call-logs?scope=${effectiveScope}${userEmailParam}${limitParam}`);
      const data = await res.json();
      if (data.success && Array.isArray(data.callLogs || data.recordings)) {
        const recs = data.callLogs || data.recordings;
        if (recs.length > 0) {
          setCallLogs(prev => {
            const currentUserEmail = user?.email?.toLowerCase() || '';
            const myDigits = cleanPhoneStr(myAssignedNumber).replace(/[^\d]/g, '').slice(-9);

            const isOwnedByRep = (l: any) => {
              if (!l) return false;
              if (l.userId === user.uid) return true;
              if (currentUserEmail && (l.userEmail || '').toLowerCase() === currentUserEmail) return true;
              if (myDigits) {
                const assignedDigits = cleanPhoneStr(l.assignedNumber || '').replace(/[^\d]/g, '').slice(-9);
                if (assignedDigits && assignedDigits === myDigits) return true;
              }
              return false;
            };

            const map = new Map();
            recs.forEach((r: any) => {
              const k = r.callSid || r.id;
              if (k) {
                if (isFullAdmin || isOwnedByRep(r)) {
                  map.set(k, r);
                }
              }
            });
            (prev || []).forEach((r: any) => {
              const k = r.callSid || r.id;
              if (k && !map.has(k)) {
                if (isFullAdmin || isOwnedByRep(r)) {
                  map.set(k, r);
                }
              }
            });
            const merged = Array.from(map.values());
            merged.sort((a: any, b: any) => {
              const getMs = (ts: any) => {
                if (!ts) return 0;
                if (ts.seconds) return ts.seconds * 1000;
                if (typeof ts === 'string') return new Date(ts).getTime();
                if (typeof ts === 'number') return ts;
                return 0;
              };
              return getMs(b.timestamp || b.dateCreated) - getMs(a.timestamp || a.dateCreated);
            });
            return isFullAdmin ? merged.slice(0, 5000) : merged.slice(0, 2000);
          });
        }
      }
    } catch (e: any) {
      if (!silent) console.warn('[fetchLiveCalls Note]:', e?.message);
    }
  };

  useEffect(() => {
    if (!user) return;
    let isMounted = true;
    fetchLiveCalls(true);

    // Poll live calls every 10s for 24/7 live updates directly from Twilio
    const liveInterval = setInterval(() => {
      if (isMounted && document.visibilityState === 'visible') {
        fetchLiveCalls(true);
      }
    }, 10000);

    const onFocus = () => {
      if (isMounted && document.visibilityState === 'visible') {
        fetchLiveCalls(true);
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);

    const onCallEnded = () => {
      if (isMounted) {
        fetchLiveCalls(true);
        setTimeout(() => { if (isMounted) fetchLiveCalls(true); }, 2000);
      }
    };
    window.addEventListener('call_ended', onCallEnded);

    return () => {
      isMounted = false;
      clearInterval(liveInterval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('call_ended', onCallEnded);
    };
  }, [user, viewScope, isAdmin, canSeeAllData]);

  // ── Automatic sync: one incremental sync on open + 10s poll + call-ended trigger ──
  // Professional-software behavior: opening the Telephony Hub always pulls the
  // latest calls/recordings (watermark-based incremental; never forceAll, so it
  // is cheap). A one-time full backfill fires only when the server has never
  // synced at all (no watermark cursors), guarded per-browser so it can only
  // ever happen once.
  useEffect(() => {
    if (!user?.uid) return;
    if (mountSyncFiredRef.current) return; // React strict-mode double-mount guard
    mountSyncFiredRef.current = true;

    let isMounted = true;

    const runMountSync = async () => {
      setAutoSyncing(true);
      try {
        let needBackfill = false;
        try {
          const sres = await apiFetch(`${API_URL}/api/twilio/sync-state`);
          if (sres.ok) {
            const sdata = await sres.json().catch(() => ({}));
            const hasCursor = Boolean(
              sdata.updatedAt || sdata.lastCallStartTime ||
              sdata.lastRecordingDateCreated || sdata.lastSmsDateSent
            );
            needBackfill = !hasCursor && localStorage.getItem('twilio_initial_backfill_done') !== '1';
          }
        } catch {}
        if (needBackfill) {
          // Exactly once per browser: full rescan. The server busy-guard makes
          // this a safe no-op if the 10s worker is already doing its own.
          try { localStorage.setItem('twilio_initial_backfill_done', '1'); } catch {}
          await handleSyncAllRecordings(false, true, true).catch(() => {});
        } else {
          await handleSyncAllRecordings(false, true, false).catch(() => {});
        }
      } finally {
        if (isMounted) {
          setAutoSyncing(false);
          setLastSyncAt(Date.now());
          setLastSyncSource('auto');
        }
      }
    };
    runMountSync();

    // Periodic incremental auto-sync every 10 seconds to hydrate newly
    // completed calls and audio recordings (watermark-based; never forceAll).
    const interval = setInterval(() => {
      if (isMounted) {
        handleSyncAllRecordings(false, true).catch(() => {});
      }
    }, 10000);

    // Single instant incremental sync when any call ends in the dialer.
    const onCallEnded = () => {
      if (isMounted) {
        handleSyncAllRecordings(false, true).catch(() => {});
      }
    };
    window.addEventListener('call_ended', onCallEnded);

    return () => {
      isMounted = false;
      clearInterval(interval);
      window.removeEventListener('call_ended', onCallEnded);
    };
  }, [user?.uid]);

  // SMS Active conversation state
  const [smsSearch, setSmsSearch] = useState('');
  const [activeConvNum, setActiveConvNum] = useState<string | null>(null);
  const [isComposingNewSms, setIsComposingNewSms] = useState(false);
  const [newSmsTo, setNewSmsTo] = useState('');
  const [newSmsName, setNewSmsName] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const [sendingSms, setSendingSms] = useState(false);
  
  const [editingContactName, setEditingContactName] = useState(false);
  const [tempContactName, setTempContactName] = useState('');

  // Performance limits
  const [callLimit, setCallLimit] = useState(100);
  const [smsLimit, setSmsLimit] = useState(100);

  // Dynamic user details
  const [myAssignedNumber, setMyAssignedNumber] = useState<string>('');

  // Phase B6: admin Talk cards aggregate from the dedicated full-history
  // /rep-stats source instead of the visible paginated slice.
  const [repStats, setRepStats] = useState<any[] | null>(null);

  useEffect(() => {
    if (!user?.uid) return;
    const unsub = onSnapshot(doc(db, 'users', user.uid), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setMyAssignedNumber(formatToE164(data.assignedNumber || ''));
      }
    });
    return () => unsub();
  }, [user?.uid]);

  // Phase B6: fetch full-history per-rep stats for the admin Talk cards.
  useEffect(() => {
    if (!(isAdmin || canSeeAllData)) {
      setRepStats(null);
      return;
    }
    let cancelled = false;
    apiFetch(`${API_URL}/api/twilio/rep-stats`)
      .then((r) => (r.ok ? r.json().catch(() => null) : null))
      .then((d) => {
        if (!cancelled && d?.success && Array.isArray(d.stats)) setRepStats(d.stats);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isAdmin, canSeeAllData]);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Refs to track latest role/team state in sync interval without re-triggering effect
  const teamMembersRef = useRef(teamMembers);
  const isAdminRef = useRef(isAdmin);

  useEffect(() => {
    teamMembersRef.current = teamMembers;
  }, [teamMembers]);

  useEffect(() => {
    isAdminRef.current = isAdmin;
  }, [isAdmin]);

  // Lightweight 5-minute incremental reconciliation (watermark-based). This is
  // a backup for the 10s poll above (e.g. throttled background tabs) and for
  // catching up after tab sleep or backend restarts. The heavy /history full
  // backfill is manual-only via the "Force Full Sync" button.
  useEffect(() => {
    if (!user?.uid) return;
    let cancelled = false;
    const intervalId = setInterval(() => {
      if (!cancelled && document.visibilityState === 'visible') {
        handleSyncAllRecordings(false, true, false).catch(() => {});
      }
    }, 5 * 60 * 1000);
    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [user?.uid]);

  // Listen for background sync events
  useEffect(() => {
    let syncToastId: string | undefined;

    const handleSyncEvent = async (e: any) => {
      const data = e.detail;
      if (data.type === 'sync_progress') {
        setSyncStatus(prev => ({ ...prev, active: true, calls: data.calls, sms: data.sms }));
        
        const total = data.calls + data.sms;
        if (!syncToastId) {
          syncToastId = toast.loading(`Syncing Page ${data.page}... ${total} records fetched`, { duration: 100000 });
        } else {
          toast.loading(`Syncing Page ${data.page}... ${total} records fetched`, { id: syncToastId });
        }
        
        // C4: no client-side Firestore upsert here — the server persists every
        // batch (sync_progress now carries counts only). The onSnapshot
        // subscriptions below refresh the UI from Firestore automatically.
      } else if (data.type === 'sync_complete') {
        setSyncStatus(prev => ({ ...prev, active: false }));
        if (syncToastId) toast.dismiss(syncToastId);
        toast.success(`Historical sync complete! ${data.calls} calls and ${data.sms} SMS distributed.`, { icon: '✅' });
        // Phase D5: watermark the header sync chip.
        setLastSyncAt(Date.now());
        setLastSyncSource(manualSyncPendingRef.current ? 'manual' : 'auto');
        manualSyncPendingRef.current = false;
      } else if (data.type === 'sync_error') {
        setSyncStatus(prev => ({ ...prev, active: false }));
        if (syncToastId) toast.dismiss(syncToastId);
        toast.error(`Sync error: ${data.message}`);
        manualSyncPendingRef.current = false;
      }
    };

    window.addEventListener('twilio_sync_event', handleSyncEvent);
    return () => window.removeEventListener('twilio_sync_event', handleSyncEvent);
  }, []);

  const handleForceSyncAll = async () => {
    const confirmMsg = "Are you sure? This will pull up to 90 days of history for all users and may take several minutes. Please leave this page open.";
    if (!window.confirm(confirmMsg)) return;

    // Build the team map DID -> UID
    const teamMap: Record<string, string> = {};
    
    // Proactively seed current user first to ensure mapping works even if users query fails
    if (user?.uid) {
      const userEmail = user.email || '';
      const config = TEAM_CONFIG[userEmail];
      if (config?.assignedNumber) {
        teamMap[config.assignedNumber] = user.uid;
      }
    }

    try {
      const snap = await getDocs(collection(db, 'users'));
      snap.forEach((doc: any) => {
        const data = doc.data();
        if (data.assignedNumber) {
          teamMap[data.assignedNumber] = doc.id;
        }
      });
    } catch (err) {
      console.warn("Failed to query full team list from Firestore, falling back to local mapping:", err);
    }

    setSyncStatus({ active: true, calls: 0, sms: 0 });
    // Phase D5: mark this manual run so the header chip can attribute its source.
    manualSyncPendingRef.current = true;

    try {
      await apiFetch(`${API_URL}/api/twilio/history`, {
        method: 'POST',
        body: JSON.stringify({ teamMap, adminUid: user?.uid, fullSync: true })
      });
      toast.success("Historical Sync Started in background!");
    } catch (e) {
      toast.error("Failed to start sync");
      setSyncStatus({ active: false, calls: 0, sms: 0 });
      manualSyncPendingRef.current = false;
    }
  };

  // Phase D5: relative "last synced" label for the header chip.
  const formatSyncAgo = (ts: number, now: number): string => {
    const mins = Math.max(0, Math.floor((now - ts) / 60000));
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return `${days}d ago`;
  };

  // Phase D5: on mount, seed the header chip from the server sync watermark
  // (system/twilio_sync_state has no client read rule, so a lightweight server
  // endpoint is used) and keep the relative label ticking every 30s.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch(`${API_URL}/api/twilio/sync-state`);
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        const ts = data.updatedAt || data.lastCallStartTime || data.lastRecordingDateCreated || data.lastSmsDateSent;
        const ms = ts ? new Date(ts).getTime() : 0;
        if (!cancelled && ms > 0) {
          setLastSyncAt(prev => prev ?? ms);
          setLastSyncSource(prev => prev || 'worker');
        }
      } catch {}
    })();
    const tick = setInterval(() => setNowTick(Date.now()), 30000);
    return () => { cancelled = true; clearInterval(tick); };
  }, []);

  // Phase D6: number of selected call logs for bulk reassignment.
  const selectedLogCount = (): number =>
    Object.keys(selectedLogIds).filter(k => selectedLogIds[k]).length;

  // Phase D6: bulk reassign selected call logs to a rep (admin only).
  const handleReassignCalls = async () => {
    const ids = Object.keys(selectedLogIds).filter(k => selectedLogIds[k]);
    if (!ids.length) { toast.error('Select at least one call first'); return; }
    if (!reassignRepUid) { toast.error('Choose a rep to assign to'); return; }
    const e164 = formatToE164(reassignNumber.trim());
    if (!/^\+\d{7,15}$/.test(e164)) { toast.error('Enter a valid E.164 number, e.g. +61412345678'); return; }
    setIsReassigning(true);
    try {
      const res = await apiFetch(`${API_URL}/api/twilio/reassign-calls`, {
        method: 'POST',
        body: JSON.stringify({ ids, userId: reassignRepUid, assignedNumber: e164 })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Reassign failed: ${res.status}`);
      const rep = availableReps.find((m: any) => m.uid === reassignRepUid);
      // Optimistic local update so the rows move out of the Unassigned bucket
      // immediately; the Firestore onSnapshot will converge on the same values.
      setCallLogs(prev => prev.map(l => ids.includes(l.id)
        ? { ...l, userId: reassignRepUid, userName: data.userName || rep?.name || l.userName, userEmail: data.userEmail || rep?.email || l.userEmail, assignedNumber: data.assignedNumber || e164 }
        : l));
      setSelectedLogIds({});
      toast.success(`Reassigned ${data.updated} call${data.updated === 1 ? '' : 's'} to ${data.userName || rep?.name || 'rep'}`);
    } catch (err: any) {
      toast.error(err.message || 'Failed to reassign calls');
    } finally {
      setIsReassigning(false);
    }
  };

  // 1. Subscribe to call logs from Firestore
  useEffect(() => {
    if (!user) return;
    const isFullAdmin = Boolean(isAdmin || canSeeAllData);
    let q;
    if (!isFullAdmin || showMyCallsOnly || viewScope === 'my') {
      // userId is the primary scoping gate. Also surface docs attributed to the
      // rep's assigned number (server canonicalizes it to E.164). Firestore OR
      // queries across two fields need the (userId, assignedNumber) composite
      // index in firestore.indexes.json.
      q = myAssignedNumber
        ? query(collection(db, 'call_logs'), or(where('userId', '==', user.uid), where('assignedNumber', '==', formatToE164(myAssignedNumber))), orderBy('timestamp', 'desc'), limit(callLimit))
        : query(collection(db, 'call_logs'), where('userId', '==', user.uid), orderBy('timestamp', 'desc'), limit(callLimit));
    } else {
      q = query(collection(db, 'call_logs'), orderBy('timestamp', 'desc'), limit(callLimit));
    }
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const logs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      logs.sort((a: any, b: any) => {
        const getMs = (ts: any) => {
          if (!ts) return 0;
          if (ts.seconds) return ts.seconds * 1000;
          if (typeof ts === 'string') return new Date(ts).getTime();
          if (typeof ts === 'number') return ts;
          return 0;
        };
        return getMs(b.timestamp) - getMs(a.timestamp);
      });
      setCallLogs(prevLogs => {
        const currentUserEmail = user?.email?.toLowerCase() || '';
        const myDigits = cleanPhoneStr(myAssignedNumber).replace(/[^\d]/g, '').slice(-9);

        const isOwnedByRep = (l: any) => {
          if (!l) return false;
          if (l.userId === user.uid) return true;
          if (currentUserEmail && (l.userEmail || '').toLowerCase() === currentUserEmail) return true;
          if (myDigits) {
            const assignedDigits = cleanPhoneStr(l.assignedNumber || '').replace(/[^\d]/g, '').slice(-9);
            if (assignedDigits && assignedDigits === myDigits) return true;
          }
          return false;
        };

        const map = new Map();
        // Keep in-memory recordings and call logs so live sync records are preserved
        (prevLogs || []).forEach((l: any) => {
          if (l?.id) {
            if (isFullAdmin || isOwnedByRep(l)) {
              map.set(l.id, l);
            }
          }
        });
        logs.forEach((l: any) => {
          if (l?.id) {
            if (!isFullAdmin && !isOwnedByRep(l)) return;
            const existing = map.get(l.id);
            if (existing && (existing.recordingUrl || existing.audioUrl) && !l.recordingUrl && !l.audioUrl) {
              map.set(l.id, {
                ...l,
                recordingUrl: existing.recordingUrl,
                audioUrl: existing.audioUrl,
                recordingSid: existing.recordingSid,
                recordingDuration: existing.recordingDuration,
                duration: (l.duration === '00:00' || !l.duration) ? (existing.duration || l.duration) : l.duration,
                durationFormatted: (l.durationFormatted === '00:00' || !l.durationFormatted) ? (existing.durationFormatted || l.durationFormatted) : l.durationFormatted
              });
            } else {
              map.set(l.id, l);
            }
          }
        });
        const merged = Array.from(map.values());
        merged.sort((a: any, b: any) => {
          const getMs = (ts: any) => {
            if (!ts) return 0;
            if (ts.seconds) return ts.seconds * 1000;
            if (typeof ts === 'string') return new Date(ts).getTime();
            if (typeof ts === 'number') return ts;
            return 0;
          };
          return getMs(b.timestamp || b.dateCreated) - getMs(a.timestamp || a.dateCreated);
        });
        return isFullAdmin ? merged.slice(0, 5000) : merged.slice(0, 2000);
      });
      setLoadingLogs(false);
    }, (err) => {
      console.warn('[TelephonyHub] Firestore call_logs snapshot warning:', err);
      setLoadingLogs(false);
    });
    return () => unsubscribe();
  }, [user, isAdmin, canSeeAllData, myTeamMemberIds, showMyCallsOnly, viewScope, callLimit, myAssignedNumber]);

  // Self-heal removed (2026-09-23): the heuristic userId rewriting misassigned docs.
  // Server-side /webhook attribution is now the single owner of userId.


  // Helper to test if a name is a generic placeholder
  const isPlaceholderName = (name?: string) => {
    if (!name || typeof name !== 'string') return true;
    const trimmed = name.trim().toLowerCase();
    if (!trimmed || /^[\d\+\-\(\) ]+$/.test(trimmed)) return true;
    return (
      trimmed === 'unknown contact' ||
      trimmed === 'unknown caller' ||
      trimmed === 'unknown number' ||
      trimmed === 'twilio contact' ||
      trimmed === 'direct call' ||
      trimmed === 'direct outbound' ||
      trimmed === 'direct contact' ||
      trimmed === 'phone call'
    );
  };

  // Subscribe to all CRM Contacts to resolve caller names and companies
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'contacts'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const contacts = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setCrmContacts(contacts);
    }, (err) => {
      console.warn('[TelephonyHub] Contacts subscription error:', err);
    });
    return () => unsubscribe();
  }, [user]);

  // Subscribe to all CRM Companies to resolve company calls and associated numbers
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'companies'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const comps = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setCrmCompanies(comps);
    }, (err) => {
      console.warn('[TelephonyHub] Companies subscription error:', err);
    });
    return () => unsubscribe();
  }, [user]);

  const contactMap = useMemo(() => {
    const map: Record<string, { name: string; company?: string; isCompany?: boolean }> = {};

    // 1. Populate from companies and their multiple associated phone numbers
    crmCompanies.forEach(comp => {
      if (!comp.name) return;
      const compName = comp.name.trim();

      const addPhoneMapping = (phoneNum: string, label?: string) => {
        const rawDigits = cleanPhoneStr(phoneNum);
        if (!rawDigits) return;
        const val = {
          name: label ? `${compName} (${label})` : compName,
          company: compName,
          isCompany: true
        };
        map[rawDigits] = val;
        map['+' + rawDigits] = val;
        const last9 = rawDigits.slice(-9);
        if (last9.length >= 7) {
          map[last9] = val;
          map['0' + last9] = val;
          map['+61' + last9] = val;
          map['61' + last9] = val;
        }
        const last8 = rawDigits.slice(-8);
        if (last8.length >= 7) {
          map[last8] = val;
        }
      };

      if (comp.phone) addPhoneMapping(comp.phone, 'Main');
      if (Array.isArray(comp.phoneNumbers)) {
        comp.phoneNumbers.forEach((p: any) => {
          if (p?.number) addPhoneMapping(p.number, p.label || 'Office');
        });
      }
    });

    // 2. Individual contacts take precedence for direct personal identity
    crmContacts.forEach(c => {
      if (c.phone && c.name && !isPlaceholderName(c.name)) {
        const val = { name: c.name.trim(), company: (c.company || '').trim(), isCompany: false };
        const rawDigits = cleanPhoneStr(c.phone);
        if (rawDigits) {
          map[rawDigits] = val;
          map['+' + rawDigits] = val;
          const last9 = rawDigits.slice(-9);
          if (last9.length >= 7) {
            map[last9] = val;
            map['0' + last9] = val;
            map['+61' + last9] = val;
            map['61' + last9] = val;
          }
          const last8 = rawDigits.slice(-8);
          if (last8.length >= 7) {
            map[last8] = val;
          }
        }
      }
    });
    return map;
  }, [crmContacts, crmCompanies]);

  // 2. Subscribe to SMS messages from Firestore
  useEffect(() => {
    if (!user) return;
    let q;
    const uniqueIds = Array.from(new Set([...myTeamMemberIds, user.uid])).filter(Boolean);
    
    // Non-admin SMS scope: userId (primary) OR the rep's assigned number, so docs
    // attributed by line are visible even when userId resolution lagged behind.
    const withMyLine = (uidConstraint: any) => myAssignedNumber
      ? query(collection(db, 'messages'), or(uidConstraint, where('assignedNumber', '==', formatToE164(myAssignedNumber))), orderBy('timestamp', 'desc'), limit(smsLimit))
      : query(collection(db, 'messages'), uidConstraint, orderBy('timestamp', 'desc'), limit(smsLimit));

    if (showMyCallsOnly) {
      q = withMyLine(where('userId', '==', user.uid));
    } else if (isAdmin) {
      q = query(collection(db, 'messages'), orderBy('timestamp', 'desc'), limit(smsLimit));
    } else if (uniqueIds.length === 1) {
      q = withMyLine(where('userId', '==', uniqueIds[0]));
    } else {
      q = withMyLine(where('userId', 'in', uniqueIds.slice(0, 10)));
    }
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const msgs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      msgs.sort((a: any, b: any) => {
        const getMs = (ts: any) => {
          if (!ts) return 0;
          if (ts.seconds) return ts.seconds * 1000;
          if (typeof ts === 'string') return new Date(ts).getTime();
          if (typeof ts === 'number') return ts;
          return 0;
        };
        return getMs(b.timestamp) - getMs(a.timestamp);
      });
      setMessages(msgs);
    }, (error) => {
      console.error('Error fetching messages from Firestore:', error);
    });
    return () => unsubscribe();
  }, [user, isAdmin, myTeamMemberIds, showMyCallsOnly, smsLimit, myAssignedNumber]);

  // 3. Scroll SMS Chat Thread to bottom when active conversation or message count changes
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, activeConvNum]);

  // Helper: Convert "HH:MM:SS" or "MM:SS" to total seconds
  const durationToSeconds = (dur: string | number): number => {
    if (!dur) return 0;
    if (typeof dur === 'number') return dur;
    if (typeof dur === 'string') {
      if (dur.includes(':')) {
        const parts = dur.split(':').map(Number);
        if (parts.length === 2) return (parts[0] * 60) + parts[1];
        if (parts.length === 3) return (parts[0] * 3600) + (parts[1] * 60) + parts[2];
      }
      return parseInt(dur, 10) || 0;
    }
    return 0;
  };

  // Helper: Format seconds back to human-readable string
  const formatSeconds = (totalSec: number): string => {
    if (totalSec <= 0) return '0s';
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = Math.floor(totalSec % 60);

    const parts = [];
    if (hrs > 0) parts.push(`${hrs}h`);
    if (mins > 0) parts.push(`${mins}m`);
    if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);
    return parts.join(' ');
  };

  const formatCallDuration = (log: any): string => {
    if (log.durationFormatted) return log.durationFormatted;
    if (typeof log.duration === 'number') return formatSeconds(log.duration);
    if (typeof log.duration === 'string' && log.duration.trim()) {
      if (log.duration.includes(':') && log.duration !== '00:00') return log.duration;
      const num = parseInt(log.duration, 10);
      if (!isNaN(num) && num > 0) return formatSeconds(num);
    }
    return log.duration || '00:00';
  };

  // ── Filtering Call Logs ──────────────────────────────────────────────────
  const handleDeduplicate = async () => {
    if (!isAdmin) return;
    setIsDeduplicating(true);
    try {
      const seen = new Set();
      let deletedCount = 0;
      for (const log of callLogs) {
        // We use callId (Twilio SID) or fallback to timestamp+phone as a unique signature
        const uniqueKey = log.callSid || log.dialCallSid || log.callId || `${log.timestamp}-${log.phoneNumber}`;
        if (seen.has(uniqueKey)) {
          await deleteDoc(doc(db, 'call_logs', log.id));
          deletedCount++;
        } else {
          seen.add(uniqueKey);
        }
      }
      toast.success(`Cleanup complete: Removed ${deletedCount} duplicate call logs.`);
    } catch (err) {
      console.error(err);
      toast.error('Failed to deduplicate logs.');
    } finally {
      setIsDeduplicating(false);
    }
  };

  // Deterministic display-only agent resolution. Uses teamMembers data only — no
  // hardcoded digit→person maps. Server-side /webhook attribution owns userId on
  // Firestore docs; this helper is for rendering names in the UI.
  const resolveAgentFromTeam = (log: any): { name: string; email?: string; uid?: string } => {
    // 1. Direct userId match in teamMembers
    if (log.userId && teamMembers?.length) {
      const m = teamMembers.find(t => t.uid === log.userId);
      if (m && m.name && !['sales rep', 'unassigned', 'user', 'team member'].includes(m.name.toLowerCase())) {
        return { name: m.name, email: m.email, uid: m.uid };
      }
    }

    // 2. Direct userEmail match in TEAM_CONFIG
    if (log.userEmail) {
      const cfg = TEAM_CONFIG[log.userEmail.toLowerCase()];
      if (cfg) {
        const member = teamMembers?.find(t => t.email?.toLowerCase() === log.userEmail.toLowerCase());
        return { name: cfg.name, email: log.userEmail, uid: member?.uid };
      }
    }

    // 3. Match by non-generic userName or agent name
    if (log.userName && !['sales rep', 'user', 'unassigned', 'team member', 'twilio contact'].includes(log.userName.toLowerCase())) {
      const member = teamMembers?.find(t => t.name?.toLowerCase() === log.userName.toLowerCase());
      return { name: log.userName, email: member?.email, uid: member?.uid };
    }

    if (log.agent && !['sales rep', 'user', 'unassigned', 'team member'].includes(log.agent.toLowerCase())) {
      const member = teamMembers?.find(t => t.name?.toLowerCase() === log.agent.toLowerCase());
      return { name: log.agent, email: member?.email, uid: member?.uid };
    }

    // 4. Match by assignedNumber / from / to digits against members' assigned numbers
    const digitsOf = (p: any) => cleanPhoneStr(String(p || '')).replace(/[^\d]/g, '').slice(-8);
    const phoneCandidates = [digitsOf(log.assignedNumber), digitsOf(log.from), digitsOf(log.to)].filter(Boolean);
    for (const cand of phoneCandidates) {
      const member = teamMembers?.find(t => t.assignedNumber && digitsOf(t.assignedNumber) === cand);
      if (member) return { name: member.name, email: member.email, uid: member.uid };
    }

    return { name: 'Unassigned' };
  };

  // Base call logs: admin scope comes from the query above. For "My Calls" the
  // Firestore subscription is already scoped to userId OR assignedNumber; this
  // memo is a light safety net on the same two deterministic signals — no heuristics.
  const userVisibleCallLogs = useMemo(() => {
    if (!user) return [];

    const isFullAdmin = Boolean(isAdmin || canSeeAllData);
    const isMyCalls = !isFullAdmin || viewScope === 'my' || showMyCallsOnly;
    if (!isMyCalls) return callLogs;

    const currentUserEmail = user?.email?.toLowerCase() || '';
    const myDigits = cleanPhoneStr(myAssignedNumber).replace(/[^\d]/g, '').slice(-9);

    return callLogs.filter((log: any) => {
      if (log.userId === user.uid) return true;
      if (currentUserEmail && (log.userEmail || '').toLowerCase() === currentUserEmail) return true;
      if (myDigits) {
        const assignedDigits = cleanPhoneStr(log.assignedNumber || '').replace(/[^\d]/g, '').slice(-9);
        if (assignedDigits && assignedDigits === myDigits) return true;
      }
      return false;
    });
  }, [callLogs, user, myAssignedNumber, showMyCallsOnly, viewScope, isAdmin, canSeeAllData]);

  const filteredCallLogs = useMemo(() => {
    const isFullAccess = isAdmin || canSeeAllData;
    const now = new Date();
    const currentUserEmail = user?.email?.toLowerCase();
    const currentConfig = currentUserEmail ? TEAM_CONFIG[currentUserEmail] : null;
    const myAssignedDigits = (currentConfig?.assignedNumber || '').replace(/[^\d]/g, '').slice(-9);

    const mapped = userVisibleCallLogs.filter((log: any) => {
      const agent = resolveAgentFromTeam(log);

      // 1. Time range filter
      if (timeRangeFilter !== 'all') {
        if (!log.timestamp) return false;
        const logDate = log.timestamp?.seconds 
          ? new Date(log.timestamp.seconds * 1000) 
          : new Date(log.timestamp);
        
        if (timeRangeFilter === 'today') {
          const isToday = logDate.getFullYear() === now.getFullYear() &&
                          logDate.getMonth() === now.getMonth() &&
                          logDate.getDate() === now.getDate();
          if (!isToday) return false;
        } else if (timeRangeFilter === 'week') {
          const oneWeekAgo = new Date();
          oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);
          if (logDate < oneWeekAgo) return false;
        } else if (timeRangeFilter === 'month') {
          const oneMonthAgo = new Date();
          oneMonthAgo.setDate(oneMonthAgo.getDate() - 30);
          if (logDate < oneMonthAgo) return false;
        }
      }

      // 2. Rep filter
      if (repFilter !== 'all') {
        const selectedMember = availableReps.find(m => m.uid === repFilter || m.email?.toLowerCase() === repFilter.toLowerCase());
        const selectedEmail = selectedMember?.email?.toLowerCase() || '';
        const selectedName = selectedMember?.name?.toLowerCase() || '';
        const selectedConfig = selectedEmail ? TEAM_CONFIG[selectedEmail] : null;
        const selectedDigits = selectedConfig?.assignedNumber ? cleanPhoneStr(selectedConfig.assignedNumber).replace(/[^\d]/g, '').slice(-8) : '';
        const agentNameLower = (agent.name || '').toLowerCase();
        const userEmailLower = (log.userEmail || '').toLowerCase();
        const userNameLower = (log.userName || '').toLowerCase();

        const match = log.userId === repFilter ||
                      agent.uid === repFilter ||
                      (selectedEmail && (agent.email?.toLowerCase() === selectedEmail || userEmailLower === selectedEmail || (selectedName && userEmailLower.includes(selectedName)))) ||
                      (selectedName && (agentNameLower === selectedName || userNameLower === selectedName || agentNameLower.includes(selectedName))) ||
                      (selectedDigits && (cleanPhoneStr(log.assignedNumber || '').includes(selectedDigits) || cleanPhoneStr(log.from || '').includes(selectedDigits) || cleanPhoneStr(log.to || '').includes(selectedDigits)));
        if (!match) return false;
      }

      // 3. Search term match (name, company, phone, notes)
      const query = callSearch.toLowerCase().trim();
      if (query) {
        const nameMatch = (log.contactName || '').toLowerCase().includes(query);
        const companyMatch = (log.company || '').toLowerCase().includes(query);
        const notesMatch = (log.notes || '').toLowerCase().includes(query);
        const phoneMatch = (log.phoneNumber || '').replace(/[^\d]/g, '').includes(query) || (log.phoneNumber || '').includes(query);
        if (!nameMatch && !companyMatch && !phoneMatch && !notesMatch) return false;
      }

      // 4. Direction match
      const dirLower = (log.direction || '').toLowerCase();
      const notesLower = (log.notes || '').toLowerCase();
      const isMissed = dirLower === 'missed' || notesLower.includes('missed') || notesLower.includes('no answer');

      if (directionFilter === 'inbound') {
        if (dirLower !== 'inbound' || isMissed) return false;
      } else if (directionFilter === 'outbound') {
        if (dirLower !== 'outbound') return false;
      } else if (directionFilter === 'missed') {
        if (!isMissed) return false;
      }

      return true;
    }).map((log: any) => {
      const agent = resolveAgentFromTeam(log);

      let cleanFrom = cleanPhoneStr(log.from);
      let cleanTo = cleanPhoneStr(log.to);
      let cleanPhone = cleanPhoneStr(log.phoneNumber);

      // Never let contact phone be the assigned sales rep's own number
      let resolvedContactPhone = cleanPhone;
      if (myAssignedDigits && cleanPhone.replace(/[^\d]/g, '').endsWith(myAssignedDigits)) {
        if (cleanTo && !cleanTo.replace(/[^\d]/g, '').endsWith(myAssignedDigits)) {
          resolvedContactPhone = cleanTo;
        } else if (cleanFrom && !cleanFrom.replace(/[^\d]/g, '').endsWith(myAssignedDigits)) {
          resolvedContactPhone = cleanFrom;
        }
      }
      if (resolvedContactPhone.includes('sip:')) {
        resolvedContactPhone = resolvedContactPhone.split('@')[0].replace('sip:', '');
      }

      const rawDigits = cleanPhoneStr(resolvedContactPhone);
      const last9 = rawDigits.slice(-9);
      const last8 = rawDigits.slice(-8);
      const matched = contactMap[rawDigits] || 
                      contactMap['+' + rawDigits] ||
                      contactMap[last9] || 
                      contactMap['0' + last9] || 
                      contactMap['+61' + last9] || 
                      contactMap[last8];

      const hasRealName = !isPlaceholderName(log.contactName);
      const contactName = matched?.name || (hasRealName ? log.contactName : '');
      const rawComp = (log.company || '').trim();
      const hasRealCompany = rawComp && rawComp.toLowerCase() !== 'direct contact' && rawComp.toLowerCase() !== 'crm contact';
      const company = matched?.company || (hasRealCompany ? rawComp : '');

      const effectiveRecordingUrl = log.recordingUrl || log.audioUrl || null;
      const effectiveRecordingSid = log.recordingSid || null;

      return { 
        ...log, 
        phoneNumber: resolvedContactPhone,
        recordingUrl: effectiveRecordingUrl,
        audioUrl: effectiveRecordingUrl,
        recordingSid: effectiveRecordingSid,
        resolvedContactName: contactName,
        resolvedCompany: company,
        resolvedAgent: agent.name
      };
    });

    // Consolidate dual legs and deduplicate records with O(N) performance
    const result: any[] = [];
    const seen = new Set<string>();

    const mappedWithMeta = mapped.map((item: any) => {
      const ms = item.timestamp?.seconds ? item.timestamp.seconds * 1000 : new Date(item.timestamp || 0).getTime();
      const f = cleanPhoneStr(item.from).replace(/[^\d]/g, '').slice(-8);
      const t = cleanPhoneStr(item.to).replace(/[^\d]/g, '').slice(-8);
      const parties = [f, t].filter(Boolean).sort().join('_');
      const phoneDigits = (item.phoneNumber || '').replace(/[^\d]/g, '').slice(-8);
      return {
        ...item,
        _ms: ms,
        _parties: parties,
        _phoneDigits: phoneDigits
      };
    });

    for (let i = 0; i < mappedWithMeta.length; i++) {
      const a = mappedWithMeta[i];
      const aKey = a.callSid || a.id;
      if (seen.has(aKey)) continue;

      let canonical = { ...a };
      const timeA = a._ms;
      const phoneA = a._phoneDigits;
      const partiesA = a._parties;

      for (let j = i + 1; j < mappedWithMeta.length; j++) {
        const b = mappedWithMeta[j];
        const bKey = b.callSid || b.id;
        if (seen.has(bKey)) continue;

        const timeB = b._ms;
        // Since array is sorted chronologically descending, all subsequent items are even older
        if (timeA - timeB > 60000) {
          break;
        }

        const phoneB = b._phoneDigits;
        const partiesB = b._parties;

        const isDirectLeg = (canonical.childCallSid && canonical.childCallSid === bKey) ||
                            (b.childCallSid && b.childCallSid === aKey) ||
                            (canonical.parentCallSid && canonical.parentCallSid === bKey) ||
                            (b.parentCallSid && b.parentCallSid === aKey);

        const isSameCall = isDirectLeg || (
          Math.abs(timeA - timeB) <= 60000 && (
            (phoneA && phoneB && phoneA === phoneB) ||
            (partiesA && partiesB && partiesA === partiesB)
          )
        );

        if (isSameCall) {
          seen.add(bKey);
          canonical.childCallSid = canonical.childCallSid || b.childCallSid || bKey;
          canonical.parentCallSid = canonical.parentCallSid || b.parentCallSid;

          if (canonical.direction === 'outbound' || b.direction === 'outbound' || canonical.type === 'outbound' || b.type === 'outbound') {
            canonical.direction = 'outbound';
            canonical.type = 'outbound';
          }

          const durA = durationToSeconds(canonical.duration);
          const durB = durationToSeconds(b.duration);
          if (durB > durA) {
            canonical.duration = b.duration;
            canonical.durationFormatted = b.durationFormatted || b.duration;
          }
          if (!canonical.recordingUrl && (b.recordingUrl || b.audioUrl)) {
            canonical.recordingUrl = b.recordingUrl || b.audioUrl;
            canonical.audioUrl = b.recordingUrl || b.audioUrl;
            canonical.recordingSid = b.recordingSid;
            canonical.recordingDuration = b.recordingDuration;
          }

          // Contact phone must NEVER be the rep's assigned phone number
          const repPhoneDigits = myAssignedDigits || (canonical.assignedNumber || '').replace(/[^\d]/g, '').slice(-8);
          const canPhoneDigits = (canonical.phoneNumber || '').replace(/[^\d]/g, '').slice(-8);
          const bPhoneDigits = b._phoneDigits;

          if (repPhoneDigits && canPhoneDigits === repPhoneDigits) {
            if (bPhoneDigits && bPhoneDigits !== repPhoneDigits) {
              canonical.phoneNumber = b.phoneNumber;
              canonical.resolvedContactName = b.resolvedContactName;
              canonical.resolvedCompany = b.resolvedCompany;
            } else {
              const alt = cleanPhoneStr(canonical.to).replace(/[^\d]/g, '').endsWith(repPhoneDigits) ? canonical.from : canonical.to;
              if (alt && !cleanPhoneStr(alt).replace(/[^\d]/g, '').endsWith(repPhoneDigits)) {
                canonical.phoneNumber = alt.includes('sip:') ? alt.split('@')[0].replace('sip:', '') : alt;
              }
            }
          }
          break;
        }
      }

      const repPhoneDigits = myAssignedDigits || (canonical.assignedNumber || '').replace(/[^\d]/g, '').slice(-8);
      if (repPhoneDigits && (canonical.phoneNumber || '').replace(/[^\d]/g, '').endsWith(repPhoneDigits)) {
        const alt = cleanPhoneStr(canonical.to).replace(/[^\d]/g, '').endsWith(repPhoneDigits) ? canonical.from : canonical.to;
        if (alt && !cleanPhoneStr(alt).replace(/[^\d]/g, '').endsWith(repPhoneDigits)) {
          canonical.phoneNumber = alt.includes('sip:') ? alt.split('@')[0].replace('sip:', '') : alt;
        }
      }

      seen.add(aKey);
      result.push(canonical);
    }
    return result;
  }, [userVisibleCallLogs, timeRangeFilter, repFilter, callSearch, directionFilter, contactMap, teamMembers, isAdmin, canSeeAllData]);

  // Reset pagination limit when search or filter criteria change
  useEffect(() => {
    setDisplayLimit(50);
  }, [repFilter, timeRangeFilter, directionFilter, callSearch, showMyCallsOnly]);

  // Paginated call logs to eliminate DOM lagging while keeping 100% of records accessible
  const displayedCallLogs = useMemo(() => {
    return filteredCallLogs.slice(0, displayLimit);
  }, [filteredCallLogs, displayLimit]);

  // Target logs for top analytics cards - STRICTLY synchronized with filteredCallLogs
  const analyticsLogs = useMemo(() => {
    return filteredCallLogs;
  }, [filteredCallLogs]);

  // ── Call Analytics calculations ──────────────────────────────────────────
  const analytics = useMemo(() => {
    const total = analyticsLogs.length;
    let totalSec = 0;
    let answeredCount = 0;
    let missedCount = 0;

    analyticsLogs.forEach(log => {
      const sec = durationToSeconds(log.duration);
      totalSec += sec;

      const notesLower = (log.notes || '').toLowerCase();
      const dirLower = (log.direction || '').toLowerCase();
      
      const isMissed = dirLower === 'missed' || notesLower.includes('missed') || notesLower.includes('no answer');
      if (isMissed) {
        missedCount++;
      } else {
        answeredCount++;
      }
    });

    const avgSeconds = answeredCount > 0 ? Math.round(totalSec / answeredCount) : 0;
    const missedRate = total > 0 ? Math.round((missedCount / total) * 100) : 0;

    // Count unique phone numbers in SMS threads (scoped for non-admins)
    const currentUserEmail = user?.email?.toLowerCase();
    const currentConfig = currentUserEmail ? TEAM_CONFIG[currentUserEmail] : null;
    const activeMessages = (isAdmin || canSeeAllData)
      ? messages
      : messages.filter(m => {
          const isMyMsg = (m.userId === user?.uid) ||
            (currentUserEmail && m.userEmail?.toLowerCase() === currentUserEmail) ||
            (currentConfig?.assignedNumber && (
              cleanPhoneStr(m.from) === cleanPhoneStr(currentConfig.assignedNumber) ||
              cleanPhoneStr(m.to) === cleanPhoneStr(currentConfig.assignedNumber) ||
              cleanPhoneStr(m.assignedNumber) === cleanPhoneStr(currentConfig.assignedNumber)
            ));
          return !!isMyMsg;
        });
    const uniqueSMSNumbers = new Set(activeMessages.map(m => m.phoneNumber)).size;

    return {
      totalCalls: total,
      avgDuration: formatSeconds(avgSeconds),
      missedRate,
      smsContacts: uniqueSMSNumbers
    };
  }, [analyticsLogs, messages, isAdmin, canSeeAllData, user?.uid, user?.email]);

  // ── Grouping SMS Conversations ───────────────────────────────────────────
  const conversations = useMemo(() => {
    const groups: Record<string, {
      phoneNumber: string;
      contactName: string;
      messages: any[];
      lastMessage: any;
    }> = {};

    messages.forEach(msg => {
      const num = msg.phoneNumber || 'Unknown';
      const cleaned = cleanPhoneStr(num);
      const matched = contactMap[cleaned] || contactMap[cleaned.replace(/^\+61/, '0')];
      
      let resolvedName = msg.contactName || 'Unknown Contact';
      if (resolvedName === 'Twilio Contact' || resolvedName === 'Unknown Contact') {
        resolvedName = matched?.name || resolvedName;
      }
      if (resolvedName === 'Twilio Contact') resolvedName = 'Unknown Number';

      if (!groups[num]) {
        groups[num] = {
          phoneNumber: num,
          contactName: resolvedName,
          messages: [],
          lastMessage: null
        };
      } else {
        // Ensure name is up to date in the group if we resolved it
        groups[num].contactName = resolvedName;
      }
      groups[num].messages.push(msg);
    });

    Object.values(groups).forEach(g => {
      // Sort message threads chronologically
      g.messages.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      g.lastMessage = g.messages[g.messages.length - 1];
    });

    // Sort active threads by last message timestamp desc
    return Object.values(groups)
      .filter(g => {
        const query = smsSearch.toLowerCase().trim();
        if (!query) return true;
        return g.contactName.toLowerCase().includes(query) || g.phoneNumber.includes(query);
      })
      .sort((a, b) => {
        const timeA = a.lastMessage ? new Date(a.lastMessage.timestamp).getTime() : 0;
        const timeB = b.lastMessage ? new Date(b.lastMessage.timestamp).getTime() : 0;
        return timeB - timeA;
      });
  }, [messages, smsSearch, contactMap]);

  const activeConversation = useMemo(() => {
    if (!activeConvNum) return null;
    return conversations.find(c => c.phoneNumber === activeConvNum) || null;
  }, [conversations, activeConvNum]);

  // ── Call Log note actions ────────────────────────────────────────────────
  const handleSaveNotes = async (logId: string) => {
    const text = editingNotes[logId];
    if (text === undefined) return;

    setSavingNotes(prev => ({ ...prev, [logId]: true }));
    try {
      const cleanNotes = text.trim();
      let saved = false;

      // 1. Direct Firestore update
      try {
        await updateDoc(doc(db, 'call_logs', logId), { notes: cleanNotes });
        saved = true;
      } catch (firestoreErr: any) {
        console.warn('[handleSaveNotes] Direct Firestore update failed, falling back to server API:', firestoreErr.message);
        // 2. Server API fallback (uses Firebase Admin SDK)
        const token = await user?.getIdToken();
        const res = await fetch(`${API_URL}/api/telephony/call-notes`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          body: JSON.stringify({ callId: logId, notes: cleanNotes })
        });
        if (res.ok) {
          saved = true;
        } else {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || firestoreErr.message || 'Failed to update notes');
        }
      }

      if (saved) {
        // Update local React state so UI immediately shows the new notes
        setCallLogs(prev => prev.map(log => log.id === logId ? { ...log, notes: cleanNotes } : log));
        toast.success('Call notes updated successfully!');
      }
      
      // Also log activity (non-blocking)
      await addDoc(collection(db, 'activities'), {
        type: 'call',
        description: `Updated call notes for call ID ${logId}: "${text.substring(0, 30)}..."`,
        timestamp: new Date().toISOString(),
        userId: user?.uid
      }).catch((actErr) => {
        console.warn('[handleSaveNotes] Activity log notice:', actErr.message);
      });
    } catch (err: any) {
      toast.error('Failed to update notes: ' + err.message);
    } finally {
      setSavingNotes(prev => ({ ...prev, [logId]: false }));
    }
  };

  const handleDeleteCallLog = async (logId: string) => {
    if (!confirm('Are you sure you want to delete this call log? This will remove it permanently from the CRM.')) return;
    try {
      await deleteDoc(doc(db, 'call_logs', logId));
      toast.success('Call log deleted.');
    } catch (err: any) {
      toast.error('Failed to delete log: ' + err.message);
    }
  };

  // ── Composer send SMS action ─────────────────────────────────────────────
  const handleSendSMS = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMessage.trim() || !user) return;
    
    // Determine recipient and name
    const recipientNum = isComposingNewSms ? newSmsTo.trim() : activeConvNum;
    const recipientName = isComposingNewSms ? (newSmsName.trim() || 'Unknown Contact') : activeConversation?.contactName;
    
    if (!recipientNum) {
      toast.error('Please enter a valid phone number');
      return;
    }

    setSendingSms(true);
    const msgText = newMessage.trim();
    const timestamp = new Date().toISOString();
    // Idempotency key for this send intent — the server dedupes retries on it.
    const messageKey = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `key_${Date.now()}_${Math.random().toString(36).slice(2)}`;

    try {
      const fromNumber = myAssignedNumber;

      if (!fromNumber) {
        throw new Error('Access Denied: No phone number assigned to your account. Cannot send SMS.');
      }

      // Send through Twilio first. The backend persists the canonical Twilio SID record.
      const sendRes = await apiFetch(`${API_URL}/api/twilio/send-sms`, {
        method: 'POST',
        body: JSON.stringify({
          to: recipientNum,
          body: msgText,
          messageKey
        })
      });
      if (!sendRes.ok) {
        const errData = await sendRes.json();
        throw new Error(errData.error || 'Failed to send message via Twilio');
      }
      const sentData = await sendRes.json();
      const messageId = sentData.sid || `msg_crm_${Date.now()}`;

      await setDoc(doc(db, 'messages', messageId), {
        id: messageId,
        text: msgText,
        phoneNumber: recipientNum,
        // Phase B7: optimistic write carries the sender's line so the
        // assignedNumber OR-branch surfaces it immediately.
        assignedNumber: formatToE164(fromNumber),
        contactName: recipientName,
        direction: 'outbound',
        timestamp,
        userId: user.uid,
        status: sentData.status || 'queued',
        conversationKey: `${user.uid}:${recipientNum}`,
        source: 'CRM Outbound SMS'
      }, { merge: true });

      await addDoc(collection(db, 'activities'), {
        type: 'message',
        description: `Sent SMS to ${recipientName} (${recipientNum}): "${msgText.substring(0, 45)}${msgText.length > 45 ? '...' : ''}"`,
        timestamp,
        userId: user.uid
      });

      setNewMessage('');
      
      // If it was a new message, switch to standard conversation view
      if (isComposingNewSms) {
        setNewSmsTo('');
        setNewSmsName('');
        setIsComposingNewSms(false);
        setActiveConvNum(recipientNum);
      }
    } catch (err: any) {
      console.error('Error sending SMS:', err);
      toast.error('Failed to send SMS: ' + err.message);
    } finally {
      setSendingSms(false);
    }
  };

  // ── Rename Contact across logs ───────────────────────────────────────────
  const handleUpdateContactName = async () => {
    if (!activeConvNum) {
      setEditingContactName(false);
      return;
    }
    const newName = tempContactName.trim();
    if (!newName) {
      setEditingContactName(false);
      return;
    }

    try {
      const msgsToUpdate = messages.filter(m => m.phoneNumber === activeConvNum && m.contactName !== newName);
      const callsToUpdate = callLogs.filter(c => c.phoneNumber === activeConvNum && c.contactName !== newName);
      
      const promises = [];
      for (const msg of msgsToUpdate) {
        promises.push(updateDoc(doc(db, 'messages', msg.id), { contactName: newName }));
      }
      for (const call of callsToUpdate) {
        promises.push(updateDoc(doc(db, 'call_logs', call.id), { contactName: newName }));
      }
      
      if (promises.length > 0) {
        await Promise.all(promises);
        toast.success(`Updated name for ${promises.length} records!`);
      }
    } catch (err: any) {
      console.error('Error renaming contact:', err);
      toast.error('Failed to rename contact');
    } finally {
      setEditingContactName(false);
    }
  };

  // Phase D5: sync chip tone/label derived from the watermark + 30s tick.
  // Shows "Syncing\u2026" (blue) while the automatic on-open sync or a manual
  // sync is in flight.
  const showSyncing = autoSyncing || isSyncingRecordings;
  const syncAgeMs = lastSyncAt ? nowTick - lastSyncAt : null;
  const syncIsStale = syncAgeMs !== null && syncAgeMs > 15 * 60 * 1000;
  const syncChipLabel = showSyncing
    ? 'Syncing\u2026'
    : !lastSyncAt
      ? 'Not synced yet'
      : `Last synced ${formatSyncAgo(lastSyncAt, nowTick)} \u00b7 ${lastSyncSource || 'auto'}${syncIsStale ? ' \u00b7 stale' : ''}`;
  const syncChipTone = showSyncing
    ? { bg: '#eff6ff', border: '#93c5fd', fg: '#1d4ed8', dot: '#3b82f6' }
    : !lastSyncAt
      ? { bg: '#f1f5f9', border: '#cbd5e1', fg: '#64748b', dot: '#94a3b8' }
      : syncIsStale
        ? { bg: '#fffbeb', border: '#fcd34d', fg: '#92400e', dot: '#f59e0b' }
        : { bg: '#ecfdf5', border: '#6ee7b7', fg: '#065f46', dot: '#10b981' };

  return (
    <div className="h-[calc(100vh-58px)] overflow-y-auto custom-scrollbar bg-slate-50/50">
      <div className="animate-card-fade" style={{ padding: '28px 28px 40px', maxWidth: 1600, margin: '0 auto' }}>
        {/* Embedded wave animation keyframes style */}
        <style>{`
          @keyframes activeWave {
            0%, 100% { transform: scaleY(0.4); }
            50% { transform: scaleY(1.3); }
          }
          .wave-bar {
            transform-origin: bottom;
          }
        `}</style>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16, marginBottom: 28 }}>
          <div>
            <nav style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#94a3b8', marginBottom: 6 }}>
              <span style={{ fontWeight: 600 }}>Hume Freight</span>
              <ChevronRight size={12} />
              <span style={{ color: '#f97316', fontWeight: 700 }}>Telephony Hub</span>
            </nav>
            <h1 style={{ fontSize: 26, fontWeight: 900, color: '#0f172a', letterSpacing: '-0.04em', margin: 0, lineHeight: 1.1, display: 'flex', alignItems: 'center', gap: 10 }}>
              Telephony Hub
              {myAssignedNumber && (
                <div title="Phone Line Active" className="w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-[0_0_12px_rgba(16,185,129,0.8)] animate-pulse" />
              )}
            </h1>
            <p style={{ color: '#64748b', fontSize: 13, marginTop: 5, fontWeight: 500 }}>
              Real-time call tracking, automated journals, audio playback, and SMS text message sync.
            </p>
            {/* Phase D5: sync watermark chip */}
            <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                title={lastSyncAt ? `Last synced: ${new Date(lastSyncAt).toLocaleString()}` : 'No sync recorded yet'}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                  fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 999,
                  border: `1px solid ${syncChipTone.border}`, background: syncChipTone.bg, color: syncChipTone.fg
                }}
              >
                <span style={{ width: 7, height: 7, borderRadius: '50%', background: syncChipTone.dot }} />
                {syncChipLabel}
              </span>
            </div>
          </div>
          <div className="flex gap-2 flex-wrap items-center">
            {isAdmin && (
              <>
                <button
                  onClick={handleForceSyncAll}
                  disabled={syncStatus.active}
                  className="flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-blue-600 bg-blue-50 border border-blue-200 rounded-xl hover:bg-blue-100 active:scale-[0.98] transition-all shadow-sm"
                >
                  {syncStatus.active ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                  Force Full Sync
                </button>
                <button
                  onClick={handleDeduplicate}
                  disabled={isDeduplicating}
                  className="flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-red-600 bg-red-50 border border-red-200 rounded-xl hover:bg-red-100 active:scale-[0.98] transition-all shadow-sm"
                >
                  {isDeduplicating ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                  Clean Duplicates
                </button>
                <button
                  onClick={() => setShowImportModal(true)}
                  className="flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 active:scale-[0.98] transition-all shadow-sm"
                >
                  <Upload size={14} className="text-slate-500" />
                  Import History (CSV)
                </button>
              </>
            )}
          </div>
        </div>

      {/* Sync Progress Bar */}
      {syncStatus.active && (isAdmin || canSeeAllData) && (
        <div className="bg-blue-50/80 backdrop-blur-md border border-blue-200 rounded-2xl p-5 mb-6 shadow-sm animate-in fade-in slide-in-from-top-2">
          <div className="flex justify-between mb-2">
            <span className="text-sm font-bold text-blue-800 flex items-center gap-2"><Loader2 size={16} className="animate-spin text-blue-600" /> Background Backfill Active</span>
            <span className="text-sm font-bold text-blue-800 font-mono">{syncStatus.calls} calls | {syncStatus.sms} SMS</span>
          </div>
          <div className="w-full bg-blue-100 rounded-full h-2 overflow-hidden">
            <div className="bg-blue-600 h-2 rounded-full w-full animate-[progress_1.5s_ease-in-out_infinite]" style={{ width: '100%', transformOrigin: 'left', animationName: 'pulse-width' }}></div>
          </div>
          <p className="text-xs text-blue-600 mt-2 font-semibold">Do not close this page. Data is actively streaming into your database...</p>
        </div>
      )}

      {/* Communication Panel (Always rendered by default) */}
      <>
        {/* Analytics Widgets */}
        <TelephonyAnalytics 
          analytics={analytics} 
          callLogs={filteredCallLogs} 
          allCallLogs={userVisibleCallLogs}
          repStats={repStats}
          contacts={crmContacts} 
          selectedRep={repFilter}
          onSelectRep={(id) => setRepFilter(id)}
        />

          {/* Main Content Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start font-sans">
            {/* Communications Logs & Tabs */}
            <div className="lg:col-span-12 space-y-6">

              {/* Navigation Tabs */}
          <div className="flex bg-slate-100/80 dark:bg-slate-900/60 p-1.5 rounded-2xl gap-1.5 w-max border border-slate-200/50 backdrop-blur-md mb-6">
            <button
              onClick={() => setActiveTab('calls')}
              className={`flex items-center gap-2.5 px-6 py-3 rounded-xl text-sm font-bold transition-all duration-300 ease-out will-change-transform ${
                activeTab === 'calls'
                  ? 'bg-white text-slate-900 shadow-md scale-[1.02] border border-slate-200/30'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 hover:bg-white/50 dark:hover:text-white dark:hover:bg-white/10'
              }`}
            >
              <PhoneCall size={16} className={activeTab === 'calls' ? 'text-orange-500' : ''} />
              <span>Call Logs ({filteredCallLogs.length})</span>
            </button>
            <button
              onClick={() => setActiveTab('sms')}
              className={`flex items-center gap-2.5 px-6 py-3 rounded-xl text-sm font-bold transition-all duration-300 ease-out will-change-transform ${
                activeTab === 'sms'
                  ? 'bg-white text-slate-900 shadow-md scale-[1.02] border border-slate-200/30'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 hover:bg-white/50 dark:hover:text-white dark:hover:bg-white/10'
              }`}
            >
              <MessageSquare size={16} className={activeTab === 'sms' ? 'text-emerald-500' : ''} />
              <span>SMS Threads</span>
            </button>
          </div>

          {/* Tab Content: Call Logs */}
          {activeTab === 'calls' && (
            <div className="space-y-4 tab-transition animate-card-fade">
              {/* Filter controls */}
              <div className="flex flex-col xl:flex-row justify-between gap-3 bg-white/80 backdrop-blur-md p-4 rounded-2xl border border-slate-200/80 shadow-sm">
                {/* Search */}
                <div className="relative flex-1 max-w-md">
                  <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={callSearch}
                    onChange={e => setCallSearch(e.target.value)}
                    placeholder="Search logs by company, contact, number or notes..."
                    className="w-full pl-10 pr-4 py-2 bg-slate-50/80 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/20 font-medium"
                  />
                </div>

                {/* Filters Row */}
                <div className="flex gap-2 flex-wrap items-center max-w-full">
                  {/* Time Range Filters (Today, This Week, This Month, All Time) */}
                  <div className="flex bg-slate-100 p-1 rounded-xl gap-1 border border-slate-200/70 overflow-x-auto max-w-full no-scrollbar">
                    {(['all', 'today', 'week', 'month'] as const).map(t => (
                      <button
                        key={t}
                        onClick={() => setTimeRangeFilter(t)}
                        className={`px-2.5 sm:px-3 py-1 rounded-lg text-xs font-bold capitalize transition-all shrink-0 ${
                          timeRangeFilter === t
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {t === 'all' ? 'All Time' : t === 'today' ? 'Today' : t === 'week' ? 'This Week' : 'This Month'}
                      </button>
                    ))}
                  </div>

                  {/* Direction Filters */}
                  <div className="flex bg-slate-100 p-1 rounded-xl gap-1 border border-slate-200/70 overflow-x-auto max-w-full no-scrollbar">
                    {(['all', 'inbound', 'outbound', 'missed'] as const).map(dir => (
                      <button
                        key={dir}
                        onClick={() => setDirectionFilter(dir)}
                        className={`px-2.5 sm:px-3 py-1 rounded-lg text-xs font-bold capitalize transition-all shrink-0 ${
                          directionFilter === dir
                            ? 'bg-orange-500 text-white shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {dir}
                      </button>
                    ))}
                  </div>

                  {/* View Scope Toggle: Admin & Manager Only */}
                  {(isAdmin || canSeeAllData) && (
                    <div className="flex bg-slate-100 p-1 rounded-xl gap-1 border border-slate-200/70 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setViewScope('all');
                          setShowMyCallsOnly(false);
                        }}
                        className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                          viewScope === 'all'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        All Calls (Team)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setViewScope('my');
                          setShowMyCallsOnly(false);
                          setRepFilter('all');
                        }}
                        className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                          viewScope === 'my'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        My Calls
                      </button>
                    </div>
                  )}

                  {/* Sales Rep Filter Dropdown (Visible for Admins Only) */}
                  {(isAdmin || canSeeAllData) && availableReps.length > 0 && (
                    <div className="relative flex items-center shrink-0">
                      <select
                        value={repFilter}
                        onChange={(e) => setRepFilter(e.target.value)}
                        className={`pl-3 pr-8 py-1.5 bg-white border rounded-xl text-xs font-bold transition-all focus:outline-none focus:ring-2 focus:ring-orange-500/20 appearance-none cursor-pointer ${
                          repFilter !== 'all'
                            ? 'border-orange-500 text-orange-600 bg-orange-50/40'
                            : 'border-slate-200 text-slate-700 hover:border-slate-300'
                        }`}
                        title="Filter calls by Sales Rep"
                      >
                        <option value="all">All Sales Reps</option>
                        {availableReps.map(m => (
                          <option key={m.uid} value={m.uid}>
                            {m.name || m.email}
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={13} className="absolute right-2.5 text-slate-400 pointer-events-none" />
                    </div>
                  )}

                  {/* Manual incremental sync ("Sync now"). The heavy full
                      backfill stays manual-only via the admin "Force Full Sync"
                      button above. */}
                  <button
                    onClick={() => handleSyncAllRecordings(true, false, false)}
                    disabled={isSyncingRecordings}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white rounded-xl text-xs font-bold transition-all shadow-sm active:scale-95 disabled:opacity-50"
                    title={lastSyncedTime ? `Last sync at ${lastSyncedTime}` : 'Sync now \u2014 pull the latest calls & recordings'}
                  >
                    <RefreshCw size={12} className={isSyncingRecordings ? 'animate-spin' : ''} />
                    <span>{isSyncingRecordings ? 'Syncing...' : 'Sync now'}</span>
                  </button>

                </div>
              </div>

              {/* Phase D6: bulk reassignment bar (admin). Visible when calls are
                  selected, or when viewing the Unassigned bucket as a hint. */}
              {isAdmin && (selectedLogCount() > 0 || repFilter === 'unassigned') && (
                <div className="flex flex-wrap items-center gap-2 bg-amber-50/80 border border-amber-200/70 rounded-2xl px-4 py-3 mb-4">
                  <span className="text-xs font-bold text-amber-800">
                    {selectedLogCount() > 0
                      ? `${selectedLogCount()} call${selectedLogCount() === 1 ? '' : 's'} selected`
                      : 'Unassigned bucket'}
                  </span>
                  <select
                    value={reassignRepUid}
                    onChange={(e) => {
                      const uid = e.target.value;
                      setReassignRepUid(uid);
                      // Autofill the rep's known assigned number when available
                      if (uid) {
                        const m = (teamMembers || []).find((t: any) => t.uid === uid);
                        if (m?.assignedNumber) setReassignNumber(m.assignedNumber);
                      }
                    }}
                    className="px-3 py-1.5 bg-white border border-amber-200 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-amber-500/20 appearance-none cursor-pointer"
                    title="Assign selected calls to this rep"
                  >
                    <option value="">Assign to rep\u2026</option>
                    {availableReps.map((m: any) => (
                      <option key={m.uid} value={m.uid}>
                        {m.name || m.email}
                      </option>
                    ))}
                  </select>
                  <input
                    value={reassignNumber}
                    onChange={(e) => setReassignNumber(e.target.value)}
                    placeholder="+614\u2026 (E.164)"
                    className="px-3 py-1.5 bg-white border border-amber-200 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-amber-500/20 w-40"
                    title="The rep's assigned number, in E.164 format"
                  />
                  <button
                    onClick={handleReassignCalls}
                    disabled={isReassigning || selectedLogCount() === 0 || !reassignRepUid}
                    className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold transition-all active:scale-95 disabled:opacity-50"
                  >
                    {isReassigning ? 'Reassigning\u2026' : 'Reassign'}
                  </button>
                  {selectedLogCount() > 0 && (
                    <button
                      onClick={() => setSelectedLogIds({})}
                      className="px-2 py-1.5 text-xs font-bold text-amber-700 hover:text-amber-900"
                    >
                      Clear
                    </button>
                  )}
                  {repFilter === 'unassigned' && selectedLogCount() === 0 && (
                    <span className="text-[11px] text-amber-700 font-medium">Tick the checkboxes to select calls from this bucket.</span>
                  )}
                </div>
              )}

              {/* Table */}
              <div className="bg-white/80 backdrop-blur-md rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
                {loadingLogs ? (
                  <div className="p-8 space-y-4 animate-pulse">
                    {[1,2,3,4,5].map(i => (
                      <div key={i} className="h-12 bg-slate-100 rounded-xl w-full" />
                    ))}
                  </div>
                ) : filteredCallLogs.length === 0 ? (
                  <div className="p-12 text-center text-slate-500 space-y-2">
                    <p className="font-bold text-slate-700">
                      {userVisibleCallLogs.length === 0 ? 'No calls logged yet' : 'No call logs match selected filters'}
                    </p>
                    <p className="text-xs text-slate-400">
                      {userVisibleCallLogs.length === 0
                        ? 'Incoming and outgoing calls will be journaled here automatically in real time.'
                        : 'Try adjusting your date range, direction, or search query.'}
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Desktop Table View */}
                    <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50/90 border-b border-slate-200/80 text-[10px] font-extrabold text-slate-400 uppercase tracking-widest">
                          {/* Phase D6: bulk reassignment selection (admin, desktop table) */}
                          {isAdmin && (
                            <th className="px-3 py-4 w-10">
                              <input
                                type="checkbox"
                                checked={selectedLogCount() > 0 && displayedCallLogs.length > 0 && displayedCallLogs.every(l => selectedLogIds[l.id])}
                                onChange={(e) => {
                                  const next: Record<string, boolean> = {};
                                  if (e.target.checked) displayedCallLogs.forEach(l => { next[l.id] = true; });
                                  setSelectedLogIds(next);
                                }}
                                title="Select all"
                                className="h-3.5 w-3.5 accent-orange-600 cursor-pointer"
                              />
                            </th>
                          )}
                          <th className="px-5 py-4">Contact & Phone</th>
                          <th className="px-5 py-4">Company / Account</th>
                          <th className="px-5 py-4">Sales Rep</th>
                          <th className="px-5 py-4">Direction</th>
                          <th className="px-5 py-4">Duration</th>
                          <th className="px-5 py-4">Recording</th>
                          <th className="px-5 py-4">Date & Time</th>
                          <th className="px-5 py-4">Notes Preview</th>
                          <th className="px-5 py-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {displayedCallLogs.map((log, index) => {
                          const isExpanded = expandedCallId === log.id;
                          const dirLower = (log.direction || '').toLowerCase();
                          const notesLower = (log.notes || '').toLowerCase();
                          const isMissed = dirLower === 'missed' || notesLower.includes('missed') || notesLower.includes('no answer');
                          const recUrl = log.recordingUrl || log.audioUrl;
                          
                          const hasName = Boolean(log.resolvedContactName && !isPlaceholderName(log.resolvedContactName));
                          const initials = hasName 
                            ? log.resolvedContactName.split(' ').map((n: string) => n[0]).join('').toUpperCase().slice(0, 2)
                            : '';

                          return (
                            <Fragment key={log.id}>
                              <tr
                                onClick={() => setExpandedCallId(isExpanded ? null : log.id)}
                                style={{ animationDelay: `${index * 20}ms`, willChange: 'transform, opacity' }}
                                className={`hover:bg-slate-50/60 cursor-pointer transition-colors animate-card-fade ${
                                  isExpanded ? 'bg-orange-50/20' : ''
                                }`}
                              >
                                {isAdmin && (
                                  <td className="px-3 py-4" onClick={(e) => e.stopPropagation()}>
                                    <input
                                      type="checkbox"
                                      checked={!!selectedLogIds[log.id]}
                                      onChange={(e) => setSelectedLogIds(prev => ({ ...prev, [log.id]: e.target.checked }))}
                                      title="Select for reassignment"
                                      className="h-3.5 w-3.5 accent-orange-600 cursor-pointer"
                                    />
                                  </td>
                                )}
                                {/* Contact Details */}
                                <td className="px-5 py-4 font-bold text-slate-900">
                                  <div className="flex items-center gap-3">
                                    {hasName ? (
                                      <div className="w-9 h-9 rounded-xl bg-orange-100 text-orange-700 flex items-center justify-center font-bold text-xs border border-orange-200/60 shadow-sm shrink-0">
                                        {initials}
                                      </div>
                                    ) : (
                                      <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center font-bold text-xs border border-slate-200/60 shadow-sm shrink-0">
                                        <User size={16} />
                                      </div>
                                    )}
                                    <div className="min-w-0">
                                      <p className="font-bold text-slate-800 text-sm leading-tight truncate max-w-[170px]">
                                        {hasName ? log.resolvedContactName : formatPhoneDisplay(log.phoneNumber)}
                                      </p>
                                      {hasName ? (
                                        <p className="text-[11px] text-slate-400 font-mono mt-0.5 truncate">
                                          {formatPhoneDisplay(log.phoneNumber)}
                                        </p>
                                      ) : (
                                        <button
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setSaveContactModal({
                                              isOpen: true,
                                              phone: log.phoneNumber,
                                              name: '',
                                              company: '',
                                              notes: log.notes || '',
                                              callLogId: log.id
                                            });
                                          }}
                                          className="inline-flex items-center gap-1 text-[11px] font-bold text-orange-600 hover:text-orange-700 bg-orange-50 hover:bg-orange-100 px-2 py-0.5 rounded-md mt-1 border border-orange-200/60 transition-colors"
                                        >
                                          <UserPlus size={11} /> + Save Contact
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </td>

                                {/* Company / Account */}
                                <td className="px-5 py-4">
                                  {log.resolvedCompany ? (
                                    <div className="flex items-center gap-1.5 font-bold text-slate-800 text-xs">
                                      <Building2 size={13} className="text-indigo-500 shrink-0" />
                                      <span className="truncate max-w-[140px]">{log.resolvedCompany}</span>
                                    </div>
                                  ) : (
                                    <span className="text-slate-400 text-xs italic">Direct Contact</span>
                                  )}
                                </td>

                                {/* Sales Rep */}
                                <td className="px-5 py-4">
                                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200/60 px-2.5 py-1 rounded-lg w-max">
                                    <span className="w-1.5 h-1.5 rounded-full bg-orange-500 shrink-0" />
                                    <span className="truncate max-w-[110px]">{log.resolvedAgent}</span>
                                  </div>
                                </td>

                                {/* Direction */}
                                <td className="px-5 py-4">
                                  {isMissed ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200/60">
                                      <PhoneMissed size={11} /> Missed
                                    </span>
                                  ) : dirLower === 'inbound' ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200/60">
                                      <PhoneCall size={11} /> Inbound
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/60">
                                      <PhoneForwarded size={11} /> Outbound
                                    </span>
                                  )}
                                </td>

                                {/* Duration */}
                                <td className="px-5 py-4 font-mono font-semibold text-slate-700">
                                  <div className="flex items-center gap-1.5">
                                    <Clock size={12} className="text-slate-400" />
                                    <span>{formatCallDuration(log)}</span>
                                  </div>
                                </td>

                                {/* Recording Status / Quick Play */}
                                <td className="px-5 py-4" onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedCallId(isExpanded ? null : log.id);
                                }}>
                                  {recUrl ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200/80 transition-colors shadow-xs">
                                      <Play size={10} fill="currentColor" />
                                      <span>Recording</span>
                                    </span>
                                  ) : (
                                    <span className="text-slate-300 text-xs font-mono">—</span>
                                  )}
                                </td>

                                {/* Date & Time */}
                                <td className="px-5 py-4 font-mono text-slate-500">
                                  {log.timestamp?.seconds 
                                    ? new Date(log.timestamp.seconds * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) 
                                    : log.timestamp ? new Date(log.timestamp).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Unknown Time'}
                                </td>

                                {/* Notes Preview */}
                                <td className="px-5 py-4 text-slate-600 truncate max-w-[200px]">
                                  {log.notes || <span className="text-slate-400 italic">No notes recorded</span>}
                                </td>

                                {/* Actions */}
                                <td className="px-5 py-4 text-right" onClick={(e) => e.stopPropagation()}>
                                  <div className="flex items-center justify-end gap-1">
                                    <button
                                      onClick={() => setSaveContactModal({
                                        isOpen: true,
                                        phone: log.phoneNumber,
                                        name: log.resolvedContactName || '',
                                        company: log.resolvedCompany || '',
                                        notes: log.notes || '',
                                        callLogId: log.id
                                      })}
                                      className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-all"
                                      title={hasName ? "Edit Contact" : "Save to Contacts Tab"}
                                    >
                                      <UserPlus size={14} />
                                    </button>
                                    <button
                                      onClick={() => openDialer(log.phoneNumber, log.resolvedContactName || log.phoneNumber, 'outbound')}
                                      className="p-1.5 text-slate-400 hover:text-orange-500 hover:bg-orange-50 rounded-lg transition-all"
                                      title="Call Contact"
                                    >
                                      <Phone size={14} />
                                    </button>
                                    <button
                                      onClick={() => handleDeleteCallLog(log.id)}
                                      className="p-1.5 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-all"
                                      title="Delete Log"
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  </div>
                                </td>
                              </tr>

                              {/* Expanded Panel */}
                              {isExpanded && (
                                <tr className="bg-slate-50/50">
                                  <td colSpan={isAdmin ? 10 : 9} className="px-6 py-6 border-b border-slate-100">
                                    <div className="space-y-6">

                                      {/* Audio Recording Player or Automatic Processing Card */}
                                      {recUrl ? (
                                        <div className="space-y-2">
                                          <div className="flex items-center justify-between">
                                            <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5 uppercase tracking-wider">
                                              <Volume2 size={14} className="text-orange-500" />
                                              Call Audio Recording
                                            </h4>
                                            <span className="text-[11px] text-slate-400 font-mono">
                                              HD Dual-Channel Audio
                                            </span>
                                          </div>
                                          <CallRecordingPlayer 
                                            url={recUrl} 
                                            fallbackDuration={log.recordingDuration || durationToSeconds(log.duration)} 
                                          />
                                        </div>
                                      ) : isRecentCall(log) ? (
                                        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3 shadow-md">
                                          <div className="flex items-center gap-3">
                                            <div className="w-8 h-8 rounded-xl bg-orange-500/10 text-orange-400 flex items-center justify-center shrink-0 border border-orange-500/20">
                                              <Volume2 size={16} className="text-orange-500" />
                                            </div>
                                            <div>
                                              <p className="text-xs font-bold text-slate-200">Processing Audio</p>
                                              <p className="text-[11px] text-slate-400">Audio compiles automatically on Twilio within 30–60s and will appear here automatically.</p>
                                            </div>
                                          </div>
                                          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 text-orange-400 text-xs font-semibold">
                                            <Loader2 size={12} className="animate-spin" />
                                            <span>Compiling...</span>
                                          </span>
                                        </div>
                                      ) : (
                                        <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 flex items-center justify-between gap-3">
                                          <div className="flex items-center gap-3">
                                            <div className="w-8 h-8 rounded-xl bg-slate-200/80 text-slate-500 flex items-center justify-center shrink-0">
                                              <VolumeX size={16} />
                                            </div>
                                            <div>
                                              <p className="text-xs font-bold text-slate-700">No Audio Recording Captured</p>
                                              <p className="text-[11px] text-slate-500">This call completed without an active recording.</p>
                                            </div>
                                          </div>
                                        </div>
                                      )}

                                      {/* Contact Management Banner */}
                                      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-3 shadow-xs">
                                        <div className="flex items-center gap-3">
                                          <div className="w-9 h-9 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center shrink-0 border border-orange-200/60">
                                            <UserPlus size={16} />
                                          </div>
                                          <div>
                                            <p className="text-xs font-bold text-slate-800">
                                              {hasName ? `Saved Contact: ${log.resolvedContactName}` : `Unsaved Contact: ${formatPhoneDisplay(log.phoneNumber)}`}
                                            </p>
                                            <p className="text-[11px] text-slate-500">
                                              {hasName ? (log.resolvedCompany || 'Direct Contact') : 'Save caller name, company, and contact type directly to your Contacts tab.'}
                                            </p>
                                          </div>
                                        </div>
                                        <button
                                          onClick={() => setSaveContactModal({
                                            isOpen: true,
                                            phone: log.phoneNumber,
                                            name: hasName ? log.resolvedContactName : '',
                                            company: hasName ? log.resolvedCompany : '',
                                            notes: log.notes || '',
                                            callLogId: log.id
                                          })}
                                          className="px-3.5 py-2 bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold rounded-xl transition-all shadow-xs flex items-center gap-1.5 shrink-0 active:scale-95"
                                        >
                                          <UserCheck size={13} />
                                          {hasName ? 'Edit Contact in CRM' : 'Save to Contacts Tab'}
                                        </button>
                                      </div>

                                      {/* Notes Editor */}
                                      <div className="space-y-3">
                                        <h4 className="text-xs font-bold text-slate-700 flex items-center gap-1.5 uppercase tracking-wider">
                                          <FileText size={14} className="text-orange-500" />
                                          Edit Call Notes
                                        </h4>
                                        <textarea
                                          value={editingNotes[log.id] !== undefined ? editingNotes[log.id] : (log.notes || '')}
                                          onChange={(e) => setEditingNotes(prev => ({ ...prev, [log.id]: e.target.value }))}
                                          placeholder="Type details about this call outcome, customer requirements, or follow-ups..."
                                          className="w-full h-24 p-4 bg-white border border-slate-200 rounded-2xl text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/10 focus:border-orange-500 resize-none leading-relaxed shadow-sm font-medium"
                                        />
                                        <div className="flex justify-end">
                                          <button
                                            onClick={() => handleSaveNotes(log.id)}
                                            disabled={savingNotes[log.id]}
                                            className="px-4 py-2 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-sm active:scale-95 transition-all"
                                          >
                                            {savingNotes[log.id] ? 'Saving...' : 'Save Notes'}
                                          </button>
                                        </div>
                                      </div>

                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                    </div>

                    {/* Mobile Call Log Cards */}
                    <div className="block md:hidden divide-y divide-slate-100">
                      {displayedCallLogs.map((log) => {
                        const isExpanded = expandedCallId === log.id;
                        const dirLower = (log.direction || '').toLowerCase();
                        const notesLower = (log.notes || '').toLowerCase();
                        const isMissed = dirLower === 'missed' || notesLower.includes('missed') || notesLower.includes('no answer');
                        const recUrl = log.recordingUrl || log.audioUrl;
                        const hasName = Boolean(log.resolvedContactName && !isPlaceholderName(log.resolvedContactName));
                        const initials = hasName 
                          ? log.resolvedContactName.split(' ').map((n: string) => n[0]).join('').toUpperCase().slice(0, 2)
                          : '';
                        const formattedTime = log.timestamp?.seconds 
                          ? new Date(log.timestamp.seconds * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) 
                          : log.timestamp ? new Date(log.timestamp).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Unknown Time';

                        return (
                          <div 
                            key={log.id} 
                            className={`p-3.5 transition-colors ${isExpanded ? 'bg-orange-50/20' : 'active:bg-slate-50'}`}
                          >
                            {/* Card Top: Contact Info & Direction Badge */}
                            <div 
                              className="flex items-start justify-between gap-2 cursor-pointer"
                              onClick={() => setExpandedCallId(isExpanded ? null : log.id)}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {hasName ? (
                                  <div className="w-9 h-9 rounded-xl bg-orange-100 text-orange-700 flex items-center justify-center font-bold text-xs border border-orange-200/60 shadow-xs shrink-0">
                                    {initials}
                                  </div>
                                ) : (
                                  <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center font-bold text-xs border border-slate-200/60 shadow-xs shrink-0">
                                    <User size={16} />
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <p className="font-bold text-slate-900 text-sm leading-tight truncate">
                                    {hasName ? log.resolvedContactName : formatPhoneDisplay(log.phoneNumber)}
                                  </p>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    <span className="text-[11px] text-slate-500 font-mono">
                                      {formatPhoneDisplay(log.phoneNumber)}
                                    </span>
                                    {log.resolvedCompany && (
                                      <span className="text-[11px] text-indigo-600 font-semibold truncate max-w-[120px]">
                                        • {log.resolvedCompany}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Direction Badge */}
                              <div className="shrink-0">
                                {isMissed ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200/60">
                                    <PhoneMissed size={10} /> Missed
                                  </span>
                                ) : dirLower === 'inbound' ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200/60">
                                    <PhoneCall size={10} /> Inbound
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/60">
                                    <PhoneForwarded size={10} /> Outbound
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Card Details: Agent, Duration, Date */}
                            <div 
                              className="flex items-center justify-between text-[11px] text-slate-500 mt-2.5 pt-2 border-t border-slate-100 cursor-pointer"
                              onClick={() => setExpandedCallId(isExpanded ? null : log.id)}
                            >
                              <div className="flex items-center gap-2">
                                <span className="inline-flex items-center gap-1 text-slate-700 font-semibold">
                                  <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
                                  {log.resolvedAgent}
                                </span>
                                <span>•</span>
                                <span className="font-mono flex items-center gap-1 font-semibold text-slate-700">
                                  <Clock size={11} className="text-slate-400" />
                                  {formatCallDuration(log)}
                                </span>
                              </div>
                              <span className="text-[10.5px] font-mono text-slate-400">
                                {formattedTime}
                              </span>
                            </div>

                            {/* Notes */}
                            {log.notes && (
                              <p className="text-xs text-slate-600 bg-slate-50 rounded-lg p-2 mt-2 border border-slate-100">
                                {log.notes}
                              </p>
                            )}

                            {/* Actions & Audio Toggle */}
                            <div className="flex items-center justify-between mt-2.5 pt-2 border-t border-slate-100">
                              {recUrl ? (
                                <button
                                  onClick={() => setExpandedCallId(isExpanded ? null : log.id)}
                                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold transition-all ${
                                    isExpanded 
                                      ? 'bg-orange-500 text-white shadow-xs' 
                                      : 'bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200'
                                  }`}
                                >
                                  <Play size={11} fill={isExpanded ? 'white' : 'currentColor'} />
                                  <span>{isExpanded ? 'Hide Player' : 'Play Recording'}</span>
                                </button>
                              ) : isRecentCall(log) ? (
                                <span className="text-[11px] text-orange-500 font-semibold flex items-center gap-1">
                                  <Loader2 size={11} className="animate-spin" /> Processing Audio...
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-400 italic">No recording</span>
                              )}

                              <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                <button
                                  onClick={() => openDialer(log.phoneNumber, log.resolvedContactName || log.phoneNumber, 'outbound')}
                                  className="p-1.5 text-slate-500 hover:text-orange-500 hover:bg-orange-50 rounded-lg"
                                  title="Call Contact"
                                >
                                  <Phone size={15} />
                                </button>
                                <button
                                  onClick={() => setSaveContactModal({
                                    isOpen: true,
                                    phone: log.phoneNumber,
                                    name: log.resolvedContactName || '',
                                    company: log.resolvedCompany || '',
                                    notes: log.notes || '',
                                    callLogId: log.id
                                  })}
                                  className="p-1.5 text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg"
                                  title="Save Contact"
                                >
                                  <UserPlus size={15} />
                                </button>
                                <button
                                  onClick={() => handleDeleteCallLog(log.id)}
                                  className="p-1.5 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-lg"
                                  title="Delete"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </div>

                            {/* Embedded Recording Player if expanded */}
                            {isExpanded && recUrl && (
                              <div className="mt-3 pt-3 border-t border-slate-200">
                                <CallRecordingPlayer 
                                  url={recUrl} 
                                  fallbackDuration={log.recordingDuration || durationToSeconds(log.duration)} 
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
                
                {/* Pagination / Load More */}
                {!loadingLogs && (filteredCallLogs.length > displayLimit || filteredCallLogs.length >= callLimit) && (
                  <div className="p-4 border-t border-slate-100 flex items-center justify-between flex-wrap gap-3 bg-slate-50/40">
                    <span className="text-xs text-slate-500 font-semibold">
                      Showing {displayedCallLogs.length} of {filteredCallLogs.length} calls
                    </span>
                    <button
                      onClick={() => {
                        setDisplayLimit(prev => prev + 50);
                        if (filteredCallLogs.length >= callLimit) {
                          setCallLimit(prev => prev + 100);
                        }
                      }}
                      className="px-5 py-2 bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 active:scale-95 text-xs font-bold rounded-xl transition-all shadow-xs flex items-center gap-2"
                    >
                      <span>Load More Calls</span>
                      <ChevronDown size={14} />
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab Content: SMS Conversations */}
          {activeTab === 'sms' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 h-[600px] tab-transition animate-card-fade">
              
              {/* Left Column: Conversations List */}
              <div className="md:col-span-4 bg-white/70 backdrop-blur-md border border-slate-200 rounded-3xl shadow-sm flex flex-col overflow-hidden h-full">
                {/* Search */}
                <div className="p-4 border-b border-slate-100 flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={smsSearch}
                      onChange={e => setSmsSearch(e.target.value)}
                      placeholder="Search conversations..."
                      className="w-full pl-9 pr-4 py-2 bg-white/80 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                    />
                  </div>
                  <button
                    onClick={() => {
                      setIsComposingNewSms(true);
                      setActiveConvNum(null);
                    }}
                    className="flex-shrink-0 p-2 text-orange-600 bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded-xl transition-colors"
                    title="New Message"
                  >
                    <MessageSquare size={16} />
                  </button>
                </div>

                {/* List */}
                <div className="flex-1 overflow-y-auto divide-y divide-slate-50 custom-scrollbar">
                  {conversations.length === 0 ? (
                    <div className="p-8 text-center text-slate-400 text-xs">
                      {messages.length === 0
                        ? 'No active text conversations yet.'
                        : 'No conversations found matching search.'}
                    </div>
                  ) : (
                    conversations.map((conv, idx) => {
                      const isActive = activeConvNum === conv.phoneNumber;
                      const isMe = conv.lastMessage?.direction === 'outbound';
                      const lastText = conv.lastMessage?.text || '';

                      return (
                        <button
                          key={conv.phoneNumber}
                          onClick={() => {
                            setIsComposingNewSms(false);
                            setActiveConvNum(conv.phoneNumber);
                          }}
                          style={{ animationDelay: `${idx * 20}ms`, willChange: 'transform, opacity' }}
                          className={`w-full p-4 flex items-start gap-3 hover:bg-slate-50/80 transition-all text-left animate-card-fade ${
                            (isActive && !isComposingNewSms) ? 'bg-[#fff7ed] border-r-4 border-orange-500' : ''
                          }`}
                        >
                          {/* Avatar Initials */}
                          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-100 to-amber-100 border border-orange-200 text-orange-800 flex items-center justify-center font-bold text-xs flex-shrink-0 shadow-sm">
                            {conv.contactName.substring(0, 2).toUpperCase()}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex justify-between items-baseline mb-0.5">
                              <p className="font-bold text-xs text-slate-900 truncate">{conv.contactName}</p>
                              <span className="text-[9px] text-slate-400 flex-shrink-0 font-mono">
                                {conv.lastMessage ? new Date(conv.lastMessage.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                              </span>
                            </div>
                            <p className="text-[9px] text-slate-400 font-mono mb-1">{conv.phoneNumber}</p>
                            <p className="text-xs text-slate-500 truncate leading-snug font-medium">
                              {isMe && <span className="font-bold text-orange-500 mr-0.5">You:</span>}
                              {lastText}
                            </p>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right Column: Chat Window */}
              <div className="md:col-span-8 bg-white/80 backdrop-blur-md border border-slate-200 rounded-3xl flex flex-col overflow-hidden h-full shadow-sm">
                {isComposingNewSms ? (
                  <div className="flex-1 flex flex-col h-full bg-slate-50/20">
                    <div className="px-6 py-5 border-b border-slate-100 bg-white">
                      <h3 className="font-bold text-sm text-slate-900 mb-4 flex items-center gap-2">
                        <MessageSquare size={16} className="text-orange-500" />
                        New Message
                      </h3>
                      <div className="space-y-4">
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1.5">To (Phone Number) *</label>
                          <input
                            type="text"
                            value={newSmsTo}
                            onChange={(e) => setNewSmsTo(e.target.value)}
                            placeholder="+614... or 04..."
                            className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1.5">Contact Name (Optional)</label>
                          <input
                            type="text"
                            value={newSmsName}
                            onChange={(e) => setNewSmsName(e.target.value)}
                            placeholder="e.g. John Doe"
                            className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400"
                          />
                        </div>
                      </div>
                    </div>
                    <div className="flex-1 p-6 flex flex-col justify-end">
                      <form onSubmit={handleSendSMS} className="bg-white p-4 border border-slate-200 rounded-2xl shadow-md space-y-4">
                        <textarea
                          value={newMessage}
                          onChange={(e) => setNewMessage(e.target.value)}
                          placeholder="Type your message here..."
                          className="w-full h-24 p-3 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/20 resize-none"
                        />
                        <div className="flex justify-between items-center">
                          <p className="text-[10px] text-slate-400 font-mono">
                            Sending from: {myAssignedNumber || 'Unknown'}
                          </p>
                          <button
                            type="submit"
                            disabled={!newMessage.trim() || !newSmsTo.trim() || sendingSms}
                            className="flex items-center gap-2 px-6 py-2.5 bg-gradient-to-r from-orange-500 to-red-500 disabled:from-slate-200 disabled:to-slate-200 text-white disabled:text-slate-400 text-sm font-bold rounded-xl hover:shadow-md transition-all active:scale-95"
                          >
                            <Send size={16} />
                            {sendingSms ? 'Sending...' : 'Send Message'}
                          </button>
                        </div>
                      </form>
                    </div>
                  </div>
                ) : activeConversation ? (
                  <>
                    {/* Active Header */}
                    <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
                      <div className="flex-1">
                        {editingContactName ? (
                          <div className="flex items-center gap-2 max-w-sm">
                            <input
                              type="text"
                              value={tempContactName}
                              onChange={e => setTempContactName(e.target.value)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') handleUpdateContactName();
                                if (e.key === 'Escape') setEditingContactName(false);
                              }}
                              autoFocus
                              className="px-2 py-1.5 text-sm font-bold border border-orange-300 rounded focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                            />
                            <button onClick={handleUpdateContactName} className="text-xs font-bold text-white bg-orange-500 px-3 py-1.5 rounded-lg hover:bg-orange-600">Save</button>
                            <button onClick={() => setEditingContactName(false)} className="text-xs text-slate-500 hover:text-slate-700">Cancel</button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 group cursor-pointer w-fit" onClick={() => {
                            setTempContactName(activeConversation.contactName);
                            setEditingContactName(true);
                          }}>
                            <h3 className="font-bold text-sm text-slate-950 group-hover:text-orange-600 transition-colors">{activeConversation.contactName}</h3>
                            <FileText size={12} className="text-slate-300 group-hover:text-orange-500 opacity-0 group-hover:opacity-100 transition-all" />
                          </div>
                        )}
                        <p className="text-[10px] text-slate-400 font-mono mt-0.5">{activeConversation.phoneNumber}</p>
                      </div>
                      
                      {/* Dialer Trigger */}
                      <button
                        onClick={() => openDialer(activeConversation.phoneNumber, activeConversation.contactName, 'outbound')}
                        className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 hover:border-orange-300 hover:text-orange-600 transition-all shadow-sm active:scale-95"
                      >
                        <PhoneCall size={12} className="text-orange-500" />
                        Call Contact
                      </button>
                    </div>

                    {/* Chat Bubble Scroll Window */}
                    <div className="flex-1 p-6 overflow-y-auto bg-slate-50/30 space-y-4 custom-scrollbar">
                      {activeConversation.messages.map((msg, i) => {
                        const isMe = msg.direction === 'outbound';
                        return (
                          <div
                            key={msg.id || i}
                            className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                          >
                            <div className="max-w-[70%] space-y-1">
                              {/* Bubble */}
                              <div
                                className={`px-4 py-2.5 text-xs shadow-sm leading-relaxed ${
                                  isMe
                                    ? 'bg-white text-slate-800 border border-slate-200/80 rounded-2xl rounded-tr-none'
                                    : 'bg-orange-500 text-white rounded-2xl rounded-tl-none shadow-sm shadow-orange-500/10'
                                }`}
                              >
                                {msg.text}
                              </div>
                              
                              {/* Timestamp */}
                              <p className={`text-[9px] text-slate-400 px-1 font-mono ${isMe ? 'text-right' : 'text-left'}`}>
                                {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                      <div ref={messagesEndRef} />
                    </div>

                    {/* Chat Composer */}
                    {(() => {
                      const senderNumber = myAssignedNumber;

                      if (!senderNumber) {
                        return (
                          <div className="p-4 border-t border-slate-100 flex items-center justify-center bg-slate-50 text-red-500 text-xs font-bold gap-2">
                            <ShieldAlert size={14} />
                            Access Denied: No phone number assigned to your account
                          </div>
                        );
                      }

                      return (
                        <div className="flex flex-col border-t border-slate-100 bg-white">
                          <div className="px-4 py-1.5 bg-orange-50 border-b border-orange-100/50 flex justify-center text-[10px] text-orange-800 font-bold tracking-wide">
                            You are sending from: {senderNumber}
                          </div>
                          <form onSubmit={handleSendSMS} className="p-3 flex items-center gap-3">
                            <input
                              type="text"
                              value={newMessage}
                              onChange={e => setNewMessage(e.target.value)}
                              placeholder={`Send SMS reply to ${activeConversation.contactName}...`}
                              disabled={sendingSms}
                              className="flex-1 px-4 py-2.5 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                            />
                            <button
                              type="submit"
                              disabled={!newMessage.trim() || sendingSms}
                              className="w-10 h-10 rounded-xl bg-orange-500 disabled:bg-slate-100 text-white disabled:text-slate-400 flex items-center justify-center hover:bg-orange-600 active:scale-95 transition-all shadow-md shadow-orange-500/10 flex-shrink-0"
                            >
                              <Send size={16} />
                            </button>
                          </form>
                        </div>
                      );
                    })()}
                  </>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-slate-400 space-y-3 bg-slate-50/10">
                    <div className="w-14 h-14 rounded-2xl bg-slate-50 border border-slate-100 flex items-center justify-center text-slate-300 shadow-inner">
                      <MessageSquare size={24} />
                    </div>
                    <div>
                      <p className="font-bold text-slate-800 text-sm">Select a Conversation</p>
                      <p className="text-xs text-slate-400 mt-1 max-w-xs mx-auto">Click a thread on the left to read messages and reply, or start a new message.</p>
                    </div>
                  </div>
                )}
              </div>

            </div>
          )}

            </div>
          </div>
        </>

      {/* CSV Import Modal */}
      {showImportModal && <ImportTelephonyModal onClose={() => setShowImportModal(false)} />}

      {/* Save Contact Modal */}
      <SaveContactFromCallModal
        isOpen={saveContactModal.isOpen}
        onClose={() => setSaveContactModal(prev => ({ ...prev, isOpen: false }))}
        initialPhone={saveContactModal.phone}
        initialName={saveContactModal.name}
        initialCompany={saveContactModal.company}
        initialNotes={saveContactModal.notes}
        callLogId={saveContactModal.callLogId}
        onSaved={({ name, company, phone }) => {
          setCrmContacts(prev => [
            { id: 'temp_' + Date.now(), name, company, phone, initials: name.slice(0, 2).toUpperCase() },
            ...prev
          ]);
          setCallLogs(prev => prev.map(l => {
            const rawL = (l.phoneNumber || '').replace(/[^\d]/g, '');
            const rawP = (phone || '').replace(/[^\d]/g, '');
            if (rawL === rawP || l.phoneNumber === phone || l.id === saveContactModal.callLogId) {
              return { ...l, contactName: name, company, resolvedContactName: name, resolvedCompany: company };
            }
            return l;
          }));
        }}
      />
      </div>
    </div>
  );
}
