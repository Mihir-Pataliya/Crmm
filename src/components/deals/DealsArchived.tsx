import { RotateCcw, Trash2 } from 'lucide-react';
import type { Deal } from '../../types/crm';
import { formatMoney, formatDate } from './dealUtils';

interface DealsArchivedProps {
  deals: Deal[];
  onRestore: (deal: Deal) => void;
  onDelete: (deal: Deal) => void;
  onViewActive: () => void;
}

const tdStyle: React.CSSProperties = {
  padding: '12px 14px',
  fontSize: 13,
  color: '#0f172a',
  borderBottom: '1px solid rgba(15,23,100,0.05)',
  verticalAlign: 'middle',
};

export default function DealsArchived({ deals, onRestore, onDelete, onViewActive }: DealsArchivedProps) {
  if (deals.length === 0) {
    return (
      <div style={{ padding: '90px 24px', textAlign: 'center' }}>
        <div style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', marginBottom: 12, letterSpacing: '-0.01em' }}>
          No archived deals found to match your criteria
        </div>
        <div style={{ fontSize: 13.5, color: '#64748b' }}>
          Try resetting your filters or{' '}
          <button
            onClick={onViewActive}
            style={{
              background: 'none', border: 'none', padding: 0, cursor: 'pointer',
              color: '#2563eb', fontWeight: 700, fontSize: 13.5,
            }}
          >
            view all active deals
          </button>.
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
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 860 }}>
          <thead>
            <tr>
              {['Deal', 'Value', 'Stage', 'Archived', 'Owner', ''].map((label, i) => (
                <th key={i} style={{
                  textAlign: 'left', fontSize: 11.5, fontWeight: 800, color: '#64748b',
                  textTransform: 'uppercase', letterSpacing: '0.04em',
                  padding: '10px 14px', whiteSpace: 'nowrap',
                  borderBottom: '1px solid rgba(15,23,100,0.08)', background: '#f8fafc',
                }}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {deals.map((deal) => (
              <tr key={deal.id}>
                <td style={{ ...tdStyle, fontWeight: 800, color: '#0d1b3e' }}>{deal.name}</td>
                <td style={{ ...tdStyle, fontWeight: 800, whiteSpace: 'nowrap' }}>
                  {formatMoney(deal.amount, deal.currency)}
                </td>
                <td style={tdStyle}>
                  <span style={{
                    display: 'inline-block', fontSize: 11, fontWeight: 800,
                    padding: '3px 9px', borderRadius: 999,
                    background: 'rgba(100,116,139,0.12)', color: '#475569', whiteSpace: 'nowrap',
                  }}>
                    {deal.stage}
                  </span>
                </td>
                <td style={{ ...tdStyle, color: '#64748b', fontWeight: 600, whiteSpace: 'nowrap' }}>
                  {formatDate(deal.archivedAt)}
                </td>
                <td style={{ ...tdStyle, color: '#475569', fontWeight: 600 }}>{deal.ownerName}</td>
                <td style={{ ...tdStyle, textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <button
                    onClick={() => onRestore(deal)}
                    title="Restore deal"
                    style={{
                      background: 'none', border: '1px solid rgba(15,23,100,0.1)', borderRadius: 8,
                      padding: 7, cursor: 'pointer', color: '#16a34a', marginRight: 8,
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    }}
                  >
                    <RotateCcw size={14} />
                  </button>
                  <button
                    onClick={() => onDelete(deal)}
                    title="Delete permanently"
                    style={{
                      background: 'none', border: '1px solid rgba(15,23,100,0.1)', borderRadius: 8,
                      padding: 7, cursor: 'pointer', color: '#dc2626',
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
