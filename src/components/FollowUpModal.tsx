// ── FollowUpModal ───────────────────────────────────────────────────────────
// One-tap follow-up creation from any contact / company / deal / call log.
// HubSpot-style: preset chips (Tomorrow, 3 days, Next week) or a custom
// date+time, priority, and notes. For contacts, saving also moves the lead
// stage to 'followup_required' (only from earlier stages — never downgrades).

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X, CalendarClock, Flag, FileText } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { createTask, type TaskLinkedType, type TaskPriority } from '../lib/tasks';
import { db, doc, getDoc, updateDoc } from '../lib/firebase';
import { toast } from '../lib/toast';

interface FollowUpModalProps {
  onClose: () => void;
  linkedType?: TaskLinkedType;
  linkedId?: string;
  linkedName?: string;
  defaultTitle?: string;
  onSaved?: () => void;
}

function presetDate(kind: 'tomorrow' | '3days' | 'week'): string {
  const d = new Date();
  if (kind === 'tomorrow') d.setDate(d.getDate() + 1);
  if (kind === '3days') d.setDate(d.getDate() + 3);
  if (kind === 'week') d.setDate(d.getDate() + 7);
  d.setHours(9, 0, 0, 0);
  return d.toISOString();
}

// datetime-local gives "2026-10-20T09:00" (local) → ISO for storage.
function localInputToISO(local: string): string {
  if (!local) return new Date().toISOString();
  const d = new Date(local);
  return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function FollowUpModal({
  onClose,
  linkedType,
  linkedId,
  linkedName,
  defaultTitle,
  onSaved,
}: FollowUpModalProps) {
  useEscapeKey(onClose);
  const { user } = useAuth();
  const [preset, setPreset] = useState<'tomorrow' | '3days' | 'week' | 'custom'>('tomorrow');
  const [customWhen, setCustomWhen] = useState(() => isoToLocalInput(presetDate('tomorrow')));
  const [priority, setPriority] = useState<TaskPriority>('normal');
  const [title, setTitle] = useState(
    defaultTitle || (linkedName ? `Follow up with ${linkedName}` : 'Follow up'),
  );
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const dueAt = preset === 'custom' ? localInputToISO(customWhen) : presetDate(preset);

  const handleSave = async () => {
    if (!user?.uid) {
      toast.error('You must be signed in to create a follow-up.');
      return;
    }
    if (!title.trim()) {
      toast.error('Give the follow-up a title.');
      return;
    }
    setSaving(true);
    try {
      await createTask({
        title,
        dueAt,
        priority,
        linkedType,
        linkedId,
        linkedName,
        notes,
        userId: user.uid,
        createdByName: user.displayName || user.email || '',
      });
      // Contact-stage roll-forward: early stages → 'followup_required'.
      if (linkedType === 'contact' && linkedId) {
        try {
          const snap = await getDoc(doc(db, 'contacts', linkedId));
          const stage = String(snap.data()?.leadStage || snap.data()?.status || '');
          if (['not_called', 'attempted', 'contacted'].includes(stage)) {
            await updateDoc(doc(db, 'contacts', linkedId), {
              leadStage: 'followup_required',
              status: 'followup_required',
            });
          }
        } catch { /* stage update is best-effort */ }
      }
      toast.success('Follow-up scheduled');
      onSaved?.();
      onClose();
    } catch (e: any) {
      toast.error(e?.message || 'Could not save the follow-up.');
    } finally {
      setSaving(false);
    }
  };

  const chips: Array<{ key: typeof preset; label: string }> = [
    { key: 'tomorrow', label: 'Tomorrow' },
    { key: '3days', label: 'In 3 days' },
    { key: 'week', label: 'Next week' },
    { key: 'custom', label: 'Custom' },
  ];

  return createPortal(
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 1000,
        background: 'rgba(15,23,42,0.45)', backdropFilter: 'blur(4px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          background: '#fff', borderRadius: 20, width: '100%', maxWidth: 460,
          boxShadow: '0 24px 70px rgba(0,0,0,0.25)', overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '18px 22px 14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 36, height: 36, borderRadius: 10, background: '#eef2ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <CalendarClock size={18} color="#4f46e5" />
            </div>
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 800, color: '#0f172a', margin: 0 }}>Set follow-up</h3>
              {linkedName && (
                <p style={{ fontSize: 12.5, color: '#64748b', margin: 0, fontWeight: 600 }}>{linkedName}</p>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            style={{ width: 32, height: 32, borderRadius: 8, border: 'none', background: '#f1f5f9', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b' }}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '0 22px 18px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <label style={{ fontSize: 12, fontWeight: 800, color: '#475569', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
            When
          </label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {chips.map(c => (
              <button
                key={c.key}
                onClick={() => setPreset(c.key)}
                style={{
                  padding: '8px 16px', borderRadius: 99, fontSize: 13, fontWeight: 700,
                  cursor: 'pointer', transition: 'all 0.15s',
                  background: preset === c.key ? '#4f46e5' : '#f8fafc',
                  color: preset === c.key ? '#fff' : '#475569',
                  border: preset === c.key ? '1.5px solid #4f46e5' : '1.5px solid rgba(0,0,0,0.07)',
                }}
              >
                {c.label}
              </button>
            ))}
          </div>
          {preset === 'custom' && (
            <input
              type="datetime-local"
              value={customWhen}
              onChange={e => setCustomWhen(e.target.value)}
              style={{ padding: '10px 14px', borderRadius: 10, border: '1.5px solid rgba(0,0,0,0.1)', fontSize: 14, fontWeight: 600, color: '#0f172a', outline: 'none' }}
            />
          )}
          <p style={{ fontSize: 12, color: '#94a3b8', fontWeight: 600, margin: 0 }}>
            {new Date(dueAt).toLocaleString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })}
          </p>

          <label style={{ fontSize: 12, fontWeight: 800, color: '#475569', letterSpacing: '0.04em', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Flag size={12} /> Priority
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            {(['low', 'normal', 'high'] as TaskPriority[]).map(p => (
              <button
                key={p}
                onClick={() => setPriority(p)}
                style={{
                  padding: '7px 14px', borderRadius: 8, fontSize: 12.5, fontWeight: 700,
                  cursor: 'pointer', textTransform: 'capitalize',
                  background: priority === p ? '#eef2ff' : '#f8fafc',
                  color: priority === p ? '#4f46e5' : '#64748b',
                  border: priority === p ? '1.5px solid #4f46e5' : '1.5px solid rgba(0,0,0,0.07)',
                }}
              >
                {p}
              </button>
            ))}
          </div>

          <label style={{ fontSize: 12, fontWeight: 800, color: '#475569', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
            Title
          </label>
          <input
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="e.g. Call back about freight quote"
            style={{ padding: '10px 14px', borderRadius: 10, border: '1.5px solid rgba(0,0,0,0.1)', fontSize: 14, fontWeight: 600, color: '#0f172a', outline: 'none' }}
          />

          <label style={{ fontSize: 12, fontWeight: 800, color: '#475569', letterSpacing: '0.04em', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 6 }}>
            <FileText size={12} /> Notes <span style={{ fontWeight: 500, textTransform: 'none', color: '#94a3b8' }}>(optional)</span>
          </label>
          <textarea
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder="What should the follow-up cover?"
            rows={2}
            style={{ padding: '10px 14px', borderRadius: 10, border: '1.5px solid rgba(0,0,0,0.1)', fontSize: 14, color: '#0f172a', outline: 'none', resize: 'vertical' }}
          />
        </div>

        <div style={{ display: 'flex', gap: 10, padding: '16px 22px', borderTop: '1px solid #f1f5f9', background: '#fafbfc' }}>
          <button
            onClick={onClose}
            style={{ flex: 1, padding: '11px', borderRadius: 10, border: '1.5px solid rgba(0,0,0,0.1)', background: '#fff', fontSize: 14, fontWeight: 700, color: '#475569', cursor: 'pointer' }}
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            style={{
              flex: 2, padding: '11px', borderRadius: 10, border: 'none',
              background: saving ? '#a5b4fc' : '#4f46e5',
              fontSize: 14, fontWeight: 800, color: '#fff',
              cursor: saving ? 'not-allowed' : 'pointer',
            }}
          >
            {saving ? 'Saving…' : 'Schedule follow-up'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
