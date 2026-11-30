import { useRef } from 'react';
import { Draggable } from '@hello-pangea/dnd';
import type { Deal } from '../types/crm';
import { Calendar, ArrowRight, Package } from 'lucide-react';
import { formatMoney, ownerInitials } from './deals/dealUtils';

interface DealCardProps {
  deal: Deal;
  index: number;
  overdue?: boolean;
  onEdit: (deal: Deal) => void;
}

export default function DealCard({ deal, index, overdue, onEdit }: DealCardProps) {
  const formattedAmount = formatMoney(deal.amount, deal.currency);
  // Distinguish a click from a drag: only open the editor when the pointer barely moved
  const downPos = useRef<{ x: number; y: number } | null>(null);

  return (
    <Draggable draggableId={deal.id} index={index}>
      {(provided, snapshot) => (
        <div
          ref={provided.innerRef}
          {...provided.draggableProps}
          {...provided.dragHandleProps}
          style={{
            background: '#fff',
            padding: 16,
            borderRadius: 14,
            border: snapshot.isDragging ? '1.5px solid #f97316' : '1px solid rgba(15,23,100,0.06)',
            boxShadow: snapshot.isDragging
              ? '0 12px 32px rgba(249,115,22,0.15), 0 4px 12px rgba(0,0,0,0.05)'
              : '0 1px 3px rgba(15,23,100,0.04)',
            marginBottom: 12,
            cursor: snapshot.isDragging ? 'grabbing' : 'grab',
            transition: 'box-shadow 0.2s, border 0.2s, transform 0.2s',
            transform: snapshot.isDragging ? 'scale(1.02)' : 'scale(1)',
          }}
          className="group"
          title="Click to edit deal"
          onPointerDown={(e) => { downPos.current = { x: e.clientX, y: e.clientY }; }}
          onClick={(e) => {
            const p = downPos.current;
            downPos.current = null;
            // Ignore clicks that were actually drags
            if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6) return;
            onEdit(deal);
          }}
          onMouseEnter={e => {
            if (!snapshot.isDragging) {
              e.currentTarget.style.borderColor = 'rgba(249,115,22,0.4)';
              e.currentTarget.style.boxShadow = '0 4px 12px rgba(15,23,100,0.06)';
              e.currentTarget.style.transform = 'translateY(-1px)';
            }
          }}
          onMouseLeave={e => {
            if (!snapshot.isDragging) {
              e.currentTarget.style.borderColor = 'rgba(15,23,100,0.06)';
              e.currentTarget.style.boxShadow = '0 1px 3px rgba(15,23,100,0.04)';
              e.currentTarget.style.transform = 'scale(1)';
            }
          }}
        >
          {/* Title */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6, gap: 8 }}>
            <h4 style={{ margin: 0, fontSize: 13.5, fontWeight: 800, color: '#0d1b3e', lineHeight: 1.3, letterSpacing: '-0.01em' }}>
              {deal.name}
            </h4>
            {overdue && (
              <span style={{
                flexShrink: 0, fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 999,
                background: 'rgba(220,38,38,0.1)', color: '#dc2626',
              }}>
                Overdue
              </span>
            )}
          </div>

          {(deal.contactName || deal.companyName) && (
            <div style={{ fontSize: 11.5, fontWeight: 600, color: '#64748b', marginBottom: 8 }}>
              {[deal.contactName, deal.companyName].filter(Boolean).join(' · ')}
            </div>
          )}

          <div style={{ fontSize: 16, fontWeight: 900, color: '#f97316', marginBottom: deal.labels?.length ? 8 : 12, letterSpacing: '-0.02em' }}>
            {formattedAmount}
          </div>

          {deal.labels && deal.labels.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
              {deal.labels.map((label) => (
                <span key={label} style={{
                  fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 999,
                  background: 'rgba(79,70,229,0.08)', color: '#4f46e5',
                }}>
                  {label}
                </span>
              ))}
            </div>
          )}

          {(deal.origin && deal.destination) && (
            <div style={{
              background: '#f8fafc',
              padding: '8px 10px',
              borderRadius: 8,
              border: '1px solid rgba(15,23,100,0.04)',
              marginBottom: 14,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 700, color: '#1e293b' }}>
                <span className="truncate">{deal.origin}</span>
                <ArrowRight size={10} style={{ color: '#94a3b8', flexShrink: 0 }} />
                <span className="truncate">{deal.destination}</span>
              </div>
              {deal.freightType && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 4, fontSize: 10.5, fontWeight: 600, color: '#64748b' }}>
                  <Package size={10} />
                  {deal.freightType}
                </div>
              )}
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto' }}>
            <div style={{
              display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 600,
              color: overdue ? '#dc2626' : '#94a3b8',
            }}>
              <Calendar size={12} />
              <span>{deal.closeDate ? new Date(deal.closeDate).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date'}</span>
            </div>

            <div
              style={{
                width: 24, height: 24, borderRadius: 6,
                background: 'rgba(99,130,255,0.12)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 10.5, fontWeight: 800, color: '#4f46e5',
              }}
              title={deal.ownerName}
            >
              {deal.ownerAvatar || ownerInitials(deal.ownerName)}
            </div>
          </div>
        </div>
      )}
    </Draggable>
  );
}
