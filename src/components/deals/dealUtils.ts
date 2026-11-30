import type { Deal } from '../../types/crm';
import { DEFAULT_CURRENCY } from '../../types/crm';

export function formatMoney(amount: number, currency?: string): string {
  const cur = currency || DEFAULT_CURRENCY;
  try {
    return new Intl.NumberFormat('en-AU', {
      style: 'currency',
      currency: cur,
      maximumFractionDigits: 0,
    }).format(amount || 0);
  } catch {
    return `$${(amount || 0).toLocaleString('en-AU')}`;
  }
}

export function formatDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-AU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function isOverdue(deal: Deal, finalStage: string): boolean {
  if (!deal.closeDate || deal.stage === finalStage) return false;
  const d = new Date(deal.closeDate);
  if (isNaN(d.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return d < today;
}

export function ownerInitials(name?: string): string {
  if (!name || !name.trim()) return '?';
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join('');
}
