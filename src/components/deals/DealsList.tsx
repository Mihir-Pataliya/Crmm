import { ArrowUp, ArrowDown, Archive } from 'lucide-react';
import type { Deal } from '../../types/crm';
import { formatMoney, formatDate, ownerInitials, isOverdue } from './dealUtils';

export type DealSortKey = 'name' | 'value' | 'stage' | 'closeDate' | 'nextActivityDate' | 'createdAt';

interface DealsListProps {
  deals: Deal[];
  sortKey: DealSortKey;
  sortDir: 'asc' | 'desc';
  onSortChange: (key: DealSortKey) => void;
  onArchive: (deal: Deal) => void;
  onEditDeal: (deal: Deal) => void;
  finalStage: string;
}

const COLUMNS: { key: DealSortKey | null; label: string; align?: 'right' }[] = [
  { key: 'name', label: 'Deal' },
  { key: 'value', label: 'Value', align: 'right' },
  { key: 'stage', label: 'Stage' },
  { key: null, label: 'Organization' },
  { key: null, label: 'Contact person' },
  { key: 'closeDate', label: 'Expected close' },
  { key: 'nextActivityDate', label: 'Next activity' },
  { key: null, label: 'Owner' },
  { key: null, label: '' },
];

const thStyle: React.CSSProperties = {
  textAlign: 'left',
  fontSize: 11.5,
  fontWeight: 800,
  color: '#64748b',
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
  padding: '10px 14px',
  whiteSpace: 'nowrap',
  borderBottom: '1px solid rgba(15,23,100,0.08)',
  background: '#f8fafc',
  position: 'sticky',
  top: 0,
  zIndex: 1,
};

const tdStyle: React.CSSProperties = {
  padding: '12px 14px',
  fontSize: 13,
  color: '#0f172a',
  borderBottom: '1px solid rgba(15,23,100,0.05)',
  verticalAlign: 'middle',
};

export default function DealsList({ deals, sortKey, sortDir, onSortChange, onArchive, onEditDeal, finalStage }: DealsListProps) {
  if (deals.length === 0) {
    return (
      <div style={{
        background: '#fff', borderRadius: 16, border: '1px solid rgba(15,23,100,0.06)',
        padding: '72px 24px', textAlign: 'center',
      }}>
        <div style={{ fontSize: 15, fontWeight: 800, color: '#0f172a', marginBottom: 8 }}>
          No deals found to match your criteria
        </div>
        <div style={{ fontSize: 13, color: '#64748b' }}>
          Try resetting your filters or create a new deal.
        </div>
      </div>
    );
  }

  return (
    <div style={{
      background: '#fff', borderRadius: 16, border: '1px solid rgba(15,23,100,0.06)',
      overflow: 'hidden', boxShadow: '0 1px 3px rgba(15,23,100,0.04)',
    }}>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 1080 }}>
          <thead>
            <tr>
              {COLUMNS.map((col, i) => (
                <th key={i} style={{ ...thStyle, textAlign: col.align || 'left' }}>
                  {col.key ? (
                    <button
                      onClick={() => onSortChange(col.key as DealSortKey)}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: 5,
                        background: 'none', border: 'none', cursor: 'pointer',
                        fontSize: 11.5, fontWeight: 800, color: sortKey === col.key ? '#f97316' : '#64748b',
                        textTransform: 'uppercase', letterSpacing: '0.04em', padding: 0,
                      }}
                    >
                      {col.label}
                      {sortKey === col.key && (sortDir === 'asc'
                        ? <ArrowUp size={12} strokeWidth={2.5} />
                        : <ArrowDown size={12} strokeWidth={2.5} />)}
                    </button>
                  ) : col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {deals.map((deal) => {
              const overdue = isOverdue(deal, finalStage);
              return (
                <tr key={deal.id} style={{ transition: 'background 0.15s', cursor: 'pointer' }}
                  title="Click to edit deal"
                  onClick={() => onEditDeal(deal)}
                  onMouseEnter={(e) => { e.currentTarget.style.background = '#fff7ed'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}>
                  <td style={{ ...tdStyle, fontWeight: 700, minWidth: 220 }}>
                    <div style={{ fontWeight: 800, color: '#0d1b3e' }}>{deal.name}</div>
                    {(deal.companyName || deal.contactName) && (
                      <div style={{ fontSize: 11.5, color: '#64748b', fontWeight: 600, marginTop: 2 }}>
                        {[deal.contactName, deal.companyName].filter(Boolean).join(' · ')}
                      </div>
                    )}
                  </td>
                  <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 800, whiteSpace: 'nowrap' }}>
                    {formatMoney(deal.amount, deal.currency)}
                  </td>
                  <td style={tdStyle}>
                    <span style={{
                      display: 'inline-block', fontSize: 11, fontWeight: 800,
                      padding: '3px 9px', borderRadius: 999,
                      background: 'rgba(249,115,22,0.1)', color: '#c2410c', whiteSpace: 'nowrap',
                    }}>
                      {deal.stage}
                    </span>
                  </td>
                  <td style={{ ...tdStyle, color: '#475569', fontWeight: 600 }}>{deal.companyName || '—'}</td>
                  <td style={{ ...tdStyle, color: '#475569', fontWeight: 600 }}>{deal.contactName || '—'}</td>
                  <td style={{ ...tdStyle, fontWeight: 700, whiteSpace: 'nowrap', color: overdue ? '#dc2626' : '#0f172a' }}>
                    {formatDate(deal.closeDate)}
                    {overdue && (
                      <span style={{
                        marginLeft: 8, fontSize: 10, fontWeight: 800, padding: '2px 7px',
                        borderRadius: 999, background: 'rgba(220,38,38,0.1)', color: '#dc2626',
                      }}>
                        Overdue
                      </span>
                    )}
                  </td>
                  <td style={{ ...tdStyle, color: '#475569', fontWeight: 600, whiteSpace: 'nowrap' }}>
                    {formatDate(deal.nextActivityDate)}
                  </td>
                  <td style={tdStyle}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div style={{
                        width: 26, height: 26, borderRadius: 8,
                        background: 'rgba(99,130,255,0.12)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 11, fontWeight: 800, color: '#4f46e5', flexShrink: 0,
                      }}>
                        {deal.ownerAvatar || ownerInitials(deal.ownerName)}
                      </div>
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: '#475569', whiteSpace: 'nowrap' }}>
                        {deal.ownerName}
                      </span>
                    </div>
                  </td>
                  <td style={{ ...tdStyle, textAlign: 'right' }}>
                    <button
                      onClick={(e) => { e.stopPropagation(); onArchive(deal); }}
                      title="Archive deal"
                      style={{
                        background: 'none', border: '1px solid rgba(15,23,100,0.1)', borderRadius: 8,
                        padding: 7, cursor: 'pointer', color: '#64748b',
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.color = '#0f172a'; e.currentTarget.style.borderColor = 'rgba(15,23,100,0.25)'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.color = '#64748b'; e.currentTarget.style.borderColor = 'rgba(15,23,100,0.1)'; }}
                    >
                      <Archive size={14} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
