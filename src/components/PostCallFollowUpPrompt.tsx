// ── PostCallFollowUpPrompt ───────────────────────────────────────────────────
// The "5-second end-of-call sheet" (HubSpot-style): the moment a call ends,
// a small sheet offers one-tap follow-up scheduling.
//
// IMPORTANT: this hooks the 'call_ended' window event dispatched by
// DialerContext (both inbound and outbound paths). The dialer itself is NOT
// touched — if the dialer stops emitting the event, this simply never shows.
//
// Flow: event arrives → outbound detail already carries phoneNumber → inbound
// is resolved from my latest call_logs (doc id / callSid match) after a short
// delay → contact is matched by normalized phone → sheet shows.

import { useEffect, useRef, useState } from 'react';
import { X, PhoneMissed, PhoneCall, ChevronRight } from 'lucide-react';
import { db, collection, getDocs, query, where, orderBy, limit, doc, getDoc, updateDoc } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useNotifications } from '../contexts/NotificationContext';
import { normalizedPhoneForLookup } from '../utils/normalizePhone';
import { createTask } from '../lib/tasks';
import { toast } from '../lib/toast';
import FollowUpModal from './FollowUpModal';

interface PromptData {
  number: string;
  name: string;
  contactId?: string;
  outcome: string;
  durationSec: number;
}

function outcomeInfo(status: string): { label: string; hint: string } {
  const s = String(status || '').toLowerCase();
  if (s === 'completed') return { label: 'Call ended', hint: 'Want to make sure this conversation continues?' };
  if (s === 'no-answer' || s === 'no_answer' || s === 'missed')
    return { label: 'No answer', hint: 'They didn\'t pick up. Schedule a call-back so it doesn\'t slip.' };
  if (s === 'busy') return { label: 'Line busy', hint: 'The line was busy. Try them again later.' };
  if (s === 'failed') return { label: 'Call failed', hint: 'The call didn\'t go through. Follow up on it?' };
  if (s === 'canceled' || s === 'cancelled') return { label: 'Call canceled', hint: 'The call was canceled before connecting.' };
  if (s === 'rejected') return { label: 'Call declined', hint: 'They declined the call.' };
  return { label: 'Call ended', hint: 'Schedule a follow-up while it\'s fresh.' };
}

function presetDate(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(9, 0, 0, 0);
  return d.toISOString();
}

function formatNumber(n: string): string {
  const c = String(n || '').replace(/[^\d+]/g, '');
  if (c.startsWith('04') && c.length === 10) return `${c.slice(0, 4)} ${c.slice(4, 7)} ${c.slice(7)}`;
  if (c.startsWith('+614') && c.length === 12) return `+61 ${c.slice(3, 6)} ${c.slice(6, 9)} ${c.slice(9)}`;
  return n;
}

export default function PostCallFollowUpPrompt() {
  const { user } = useAuth();
  const { playChime } = useNotifications();
  const [prompt, setPrompt] = useState<PromptData | null>(null);

  // Gentle chime when the sheet first appears, so a rep looking elsewhere
  // still notices the follow-up prompt. Only on appear, not on updates.
  const prevPromptRef = useRef<PromptData | null>(null);
  useEffect(() => {
    if (prompt && !prevPromptRef.current) playChime();
    prevPromptRef.current = prompt;
  }, [prompt, playChime]);
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismiss = () => {
    if (dismissTimer.current) clearTimeout(dismissTimer.current);
    dismissTimer.current = null;
    setPrompt(null);
    setShowModal(false);
  };

  useEffect(() => {
    if (!user?.uid) return;

    const onCallEnded = async (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      const sid = detail.sid as string | undefined;
      let number = (detail.phoneNumber || detail.targetNumber || '') as string;
      let name = '';

      try {
        // Inbound events don't carry the number — resolve from my latest logs.
        if (!number && sid) {
          await new Promise(r => setTimeout(r, 6000));
          const snap = await getDocs(
            query(collection(db, 'call_logs'), where('userId', '==', user.uid), orderBy('timestamp', 'desc'), limit(5))
          );
          const docs = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
          const found = docs.find(d => d.id === sid || d.callSid === sid) || docs[0];
          if (found) {
            number = found.phoneNumber || '';
            name = found.contactName || '';
          }
        }
        if (!number) return;

        // Match the number to a saved contact
        let contactId: string | undefined;
        const key = normalizedPhoneForLookup(number);
        if (key) {
          const csnap = await getDocs(collection(db, 'contacts'));
          const hit = csnap.docs
            .map(d => ({ id: d.id, ...(d.data() as any) }))
            .find(c => normalizedPhoneForLookup(c.phone) === key);
          if (hit) {
            contactId = hit.id;
            name = hit.name || name;
          }
        }

        setPrompt({
          number,
          name: name || formatNumber(number),
          contactId,
          outcome: detail.finalStatus || '',
          durationSec: Number(detail.durationSec || 0),
        });
      } catch (err) {
        console.warn('[PostCallFollowUpPrompt] skipped:', err);
      }
    };

    window.addEventListener('call_ended', onCallEnded);
    return () => window.removeEventListener('call_ended', onCallEnded);
  }, [user?.uid]);

  // Auto-dismiss the sheet after 25s so it never nags.
  useEffect(() => {
    if (!prompt) return;
    dismissTimer.current = setTimeout(() => setPrompt(null), 25000);
    return () => {
      if (dismissTimer.current) clearTimeout(dismissTimer.current);
    };
  }, [prompt]);

  useEffect(() => () => {
    if (dismissTimer.current) clearTimeout(dismissTimer.current);
  }, []);

  const quickSchedule = async (days: number, label: string) => {
    if (!user?.uid || !prompt || saving) return;
    setSaving(true);
    try {
      await createTask({
        title: `Follow up with ${prompt.name}`,
        dueAt: presetDate(days),
        priority: 'normal',
        linkedType: prompt.contactId ? 'contact' : undefined,
        linkedId: prompt.contactId,
        linkedName: prompt.name,
        userId: user.uid,
        createdByName: user.displayName || user.email || '',
      });
      // Roll the contact stage forward to follow-up (early stages only).
      if (prompt.contactId) {
        try {
          const snap = await getDoc(doc(db, 'contacts', prompt.contactId));
          const stage = String((snap.data() as any)?.leadStage || '');
          if (['not_called', 'attempted', 'contacted'].includes(stage)) {
            await updateDoc(doc(db, 'contacts', prompt.contactId), {
              leadStage: 'followup_required',
              status: 'followup_required',
            });
          }
        } catch { /* best-effort */ }
      }
      toast.success(`Follow-up set for ${label.toLowerCase()}`);
      dismiss();
    } catch (err: any) {
      toast.error(err?.message || 'Could not schedule the follow-up.');
      setSaving(false);
    }
  };

  if (!prompt) return null;
  const info = outcomeInfo(prompt.outcome);
  const isMissed = ['no-answer', 'no_answer', 'missed', 'busy', 'failed'].includes(
    String(prompt.outcome || '').toLowerCase(),
  );

  return (
    <>
      <div
        className="fade-up"
        style={{
          position: 'fixed', bottom: 24, right: 24, zIndex: 950, width: 330,
          background: '#fff', borderRadius: 18, overflow: 'hidden',
          border: '1px solid rgba(0,0,0,0.08)',
          boxShadow: '0 20px 50px rgba(0,0,0,0.18)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '16px 18px 12px' }}>
          <div style={{
            width: 38, height: 38, borderRadius: 11, flexShrink: 0,
            background: isMissed ? '#fef2f2' : '#eef2ff',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            {isMissed ? <PhoneMissed size={18} color="#dc2626" /> : <PhoneCall size={18} color="#4f46e5" />}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{ fontSize: 14.5, fontWeight: 800, color: '#0f172a', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {prompt.name}
            </p>
            <p style={{ fontSize: 12, fontWeight: 700, color: isMissed ? '#dc2626' : '#64748b', margin: '1px 0 0' }}>
              {info.label}
            </p>
          </div>
          <button
            onClick={dismiss}
            style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 4, color: '#94a3b8' }}
            aria-label="Dismiss"
          >
            <X size={15} />
          </button>
        </div>
        <p style={{ fontSize: 12.5, color: '#64748b', fontWeight: 500, margin: '0 18px 12px' }}>
          {info.hint}
        </p>
        <div style={{ display: 'flex', gap: 7, padding: '0 18px 14px', flexWrap: 'wrap' }}>
          {[
            { label: 'Tomorrow', days: 1 },
            { label: 'In 3 days', days: 3 },
            { label: 'Next week', days: 7 },
          ].map(({ label, days }) => (
            <button
              key={label}
              disabled={saving}
              onClick={() => quickSchedule(days, label)}
              style={{
                padding: '8px 13px', borderRadius: 10, fontSize: 12.5, fontWeight: 800,
                background: '#4f46e5', color: '#fff', border: 'none',
                cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.6 : 1,
              }}
            >
              {label}
            </button>
          ))}
          <button
            disabled={saving}
            onClick={() => setShowModal(true)}
            style={{
              display: 'flex', alignItems: 'center', gap: 5,
              padding: '8px 13px', borderRadius: 10, fontSize: 12.5, fontWeight: 800,
              background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0',
              cursor: saving ? 'not-allowed' : 'pointer',
            }}
          >
            Custom <ChevronRight size={12} />
          </button>
        </div>
      </div>

      {showModal && (
        <FollowUpModal
          onClose={() => { setShowModal(false); dismiss(); }}
          linkedType={prompt.contactId ? 'contact' : undefined}
          linkedId={prompt.contactId}
          linkedName={prompt.name}
          onSaved={() => dismiss()}
        />
      )}
    </>
  );
}
