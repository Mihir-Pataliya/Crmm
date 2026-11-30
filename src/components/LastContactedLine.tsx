// ── LastContactedLine ────────────────────────────────────────────────────────
// Compact "contact memory" line used in Contacts / Companies rows and detail
// headers. Reads the fields the contacted engine stamps on the record:
//   lastContactedAt (ISO), lastContactedBy, lastCallOutcome.
// Renders "Never contacted" when the record has no calls yet.

import React from 'react';

export function relativeTime(iso?: string | null): string {
  if (!iso) return '';
  const ms = new Date(iso).getTime();
  if (!ms) return '';
  const diff = Date.now() - ms;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
}

function outcomeLabel(outcome?: string): string {
  const o = String(outcome || '').toLowerCase();
  if (o === 'completed') return 'answered';
  if (o === 'no-answer' || o === 'no_answer') return 'no answer';
  if (o === 'busy') return 'busy';
  if (o === 'missed') return 'missed';
  if (o === 'failed') return 'failed';
  return o;
}

export default function LastContactedLine({
  record,
  style,
}: {
  record: any;
  style?: React.CSSProperties;
}) {
  if (!record?.lastContactedAt) {
    return (
      <span
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 5,
          fontSize: 11, fontWeight: 600, color: '#b0b7c3',
          ...style,
        }}
      >
        <span style={{ width: 6, height: 6, borderRadius: 99, background: '#d1d5db', flexShrink: 0 }} />
        Never contacted
      </span>
    );
  }
  const rel = relativeTime(record.lastContactedAt);
  const recent = Date.now() - new Date(record.lastContactedAt).getTime() < 7 * 24 * 3600 * 1000;
  const parts = [`Last contacted ${rel}`];
  if (record.lastContactedBy) parts.push(`by ${record.lastContactedBy}`);
  const outcome = outcomeLabel(record.lastCallOutcome);
  const title = outcome ? `${parts.join(' ')} · ${outcome}` : parts.join(' ');
  return (
    <span
      title={title}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        fontSize: 11, fontWeight: 600, color: '#64748b',
        ...style,
      }}
    >
      <span
        style={{
          width: 6, height: 6, borderRadius: 99, flexShrink: 0,
          background: recent ? '#22c55e' : '#94a3b8',
        }}
      />
      {parts.join(' · ')}
      {outcome && record.lastCallOutcome && (
        <span style={{ color: '#94a3b8' }}>· {outcome}</span>
      )}
    </span>
  );
}
