/**
 * Job Tracking Page (/tracking)
 * Company-wide shipment & freight tracking console for tracking/operations staff.
 * Shows ALL jobs and ALL operational/tracking details across every sales rep,
 * with full end-to-end visibility of carrier costs, customer pricing, and margins.
 */

import { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { createPortal } from 'react-dom';
import {
  Truck, Search, Package, MapPin,
  Calendar, User, ChevronRight, AlertTriangle,
  CheckCircle2, Clock, X, Loader2, Trash2,
  Building2, Phone, FileText, Zap, ExternalLink, Navigation, Eye, ChevronDown,
  DollarSign, TrendingUp, Coins
} from 'lucide-react';
import { db } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import {
  collection, onSnapshot, query,
  serverTimestamp, doc, updateDoc, writeBatch, limit
} from 'firebase/firestore';
import { logActivity } from '../lib/activityTracker';
import { toast } from '../lib/toast';
import { useRole } from '../contexts/RoleContext';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { jobSchema } from '../lib/schemas';
import { deleteJobService } from '../services/dbCleanup';

// ── Types (End-to-End Tracking & Financials) ─────────────────────────────────
export type JobStatus = 'pending' | 'booked' | 'simulated' | 'booking_failed' | 'in_transit' | 'delivered' | 'cancelled' | 'escalated';

export interface TrackingJob {
  id: string;
  jobRef: string;
  platform: string;
  shipper: string;
  shipperContact: string;
  carrier: string;
  carrierContact: string;
  pickupAddress: string;
  pickupDate: string;
  deliveryAddress: string;
  deliveryDate: string;
  etaDate: string;
  bookedDate: string;
  goodsDescription: string;
  weight: string;
  status: JobStatus;
  assignedTo: string;
  assignedToId: string;
  notes: string;
  userId: string;
  createdAt: any;
  updatedAt: any;
  customerPrice: number;
  carrierCost: number;
  profit: number;
  trackingNumber: string;
  trackingLink: string;
  portalLink: string;
  bookingReference?: string;
  owcNumber?: string;
  oneWorldBooking?: {
    meta?: {
      bookingStatus?: string;
      simulation?: boolean;
    };
    BookingReference?: string | null;
    OwcNumber?: string | null;
    CarrierTrackingNumber?: string | null;
  };
  pickupDateColor?: string | null;
  etaDateColor?: string | null;
}

/**
 * Normalizes a raw Firestore freight_job document into a TrackingJob,
 * maintaining all operational tracking data alongside end-to-end carrier costs and customer pricing.
 */
export function toTrackingJob(id: string, raw: Record<string, any>): TrackingJob {
  const custPrice = typeof raw.customerPrice === 'number' ? raw.customerPrice : (parseFloat(String(raw.customerPrice || '0')) || 0);
  const carrCost = typeof raw.carrierCost === 'number' ? raw.carrierCost : (parseFloat(String(raw.carrierCost || '0')) || 0);
  const rawProfit = typeof raw.profit === 'number' ? raw.profit : (parseFloat(String(raw.profit || '0')) || 0);
  const netProfit = raw.profit !== undefined ? rawProfit : (custPrice - carrCost);

  return {
    id,
    jobRef: raw.jobRef || '',
    platform: raw.platform || 'Loadshift',
    shipper: raw.shipper || '',
    shipperContact: raw.shipperContact || '',
    carrier: raw.carrier || '',
    carrierContact: raw.carrierContact || '',
    pickupAddress: raw.pickupAddress || '',
    pickupDate: raw.pickupDate || '',
    deliveryAddress: raw.deliveryAddress || '',
    deliveryDate: raw.deliveryDate || '',
    etaDate: raw.etaDate || '',
    bookedDate: raw.bookedDate || '',
    goodsDescription: raw.goodsDescription || '',
    weight: raw.weight || '',
    status: (raw.status as JobStatus) || 'pending',
    assignedTo: raw.assignedTo || 'Unassigned',
    assignedToId: raw.assignedToId || '',
    notes: raw.notes || '',
    userId: raw.userId || '',
    createdAt: raw.createdAt || null,
    updatedAt: raw.updatedAt || null,
    customerPrice: custPrice,
    carrierCost: carrCost,
    profit: netProfit,
    trackingNumber: raw.trackingNumber || '',
    trackingLink: raw.trackingLink || '',
    portalLink: raw.portalLink || '',
    bookingReference: raw.bookingReference || '',
    owcNumber: raw.owcNumber || raw.oneWorldBooking?.OwcNumber || '',
    oneWorldBooking: raw.oneWorldBooking || undefined,
    pickupDateColor: raw.pickupDateColor ?? null,
    etaDateColor: raw.etaDateColor ?? null,
  };
}

const STATUS_CONFIG: Record<JobStatus, { label: string; color: string; bg: string; border: string; icon: any }> = {
  pending:    { label: 'Pending',    color: 'text-amber-700',  bg: 'bg-amber-50',   border: 'border-amber-200', icon: Clock },
  booked:     { label: 'Booked',     color: 'text-blue-700',   bg: 'bg-blue-50',    border: 'border-blue-200',  icon: CheckCircle2 },
  simulated:  { label: 'Test Simulated', color: 'text-orange-700', bg: 'bg-orange-50', border: 'border-orange-200', icon: CheckCircle2 },
  booking_failed: { label: 'Booking Failed', color: 'text-red-700', bg: 'bg-red-50', border: 'border-red-200', icon: AlertTriangle },
  in_transit: { label: 'In Transit', color: 'text-violet-700', bg: 'bg-violet-50',  border: 'border-violet-200',icon: Truck },
  delivered:  { label: 'Delivered',  color: 'text-emerald-700',bg: 'bg-emerald-50', border: 'border-emerald-200',icon: CheckCircle2 },
  cancelled:  { label: 'Cancelled',  color: 'text-slate-500',  bg: 'bg-slate-100',  border: 'border-slate-200', icon: X },
  escalated:  { label: 'Escalated',  color: 'text-red-700',    bg: 'bg-red-50',     border: 'border-red-200',   icon: AlertTriangle },
};

const STATUS_FLOW: Record<JobStatus, JobStatus[]> = {
  pending:    ['booked', 'cancelled'],
  booked:     ['in_transit', 'cancelled', 'escalated'],
  simulated:  [],
  booking_failed: [],
  in_transit: ['delivered', 'escalated'],
  delivered:  [],
  cancelled:  [],
  escalated:  ['in_transit', 'cancelled'],
};

const PLATFORM_COLORS: Record<string, { bg: string; text: string; border: string }> = {
  'B2B':       { bg: 'bg-blue-50',   text: 'text-blue-700',   border: 'border-blue-200' },
  'Loadshift': { bg: 'bg-orange-50', text: 'text-orange-700', border: 'border-orange-200' },
  'Truckit':   { bg: 'bg-green-50',  text: 'text-green-700',  border: 'border-green-200' },
};

// ── Stat Card ────────────────────────────────────────────────────────────────
function StatCard({ label, value, icon: Icon, gradient }: { label: string; value: string | number; icon: any; gradient: string }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 p-5 flex items-center gap-4 shadow-sm hover:shadow-md transition-shadow">
      <div className={`w-11 h-11 rounded-xl ${gradient} flex items-center justify-center flex-shrink-0`}>
        <Icon size={20} className="text-white" strokeWidth={2} />
      </div>
      <div>
        <p className="text-[22px] font-black text-slate-900 leading-none">{value}</p>
        <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mt-1">{label}</p>
      </div>
    </div>
  );
}

// ── Status Badge ─────────────────────────────────────────────────────────────
function StatusBadge({ status }: { status: JobStatus }) {
  const cfg = STATUS_CONFIG[status] || STATUS_CONFIG.pending;
  const Icon = cfg.icon;
  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${cfg.bg} ${cfg.border} ${cfg.color}`}>
      <Icon size={10} strokeWidth={2.5} /> {cfg.label}
    </span>
  );
}

// ── Interactive Status Selector Pill ─────────────────────────────────────────
function StatusSelect({
  status,
  onChange,
  disabled = false,
  className = '',
}: {
  status: JobStatus;
  onChange: (s: JobStatus) => void;
  disabled?: boolean;
  className?: string;
}) {
  const cfg = STATUS_CONFIG[status] || STATUS_CONFIG.pending;
  const Icon = cfg.icon;

  return (
    <div className={`relative inline-flex items-center group ${className}`}>
      <select
        value={status}
        onChange={(e) => onChange(e.target.value as JobStatus)}
        disabled={disabled}
        onClick={(e) => e.stopPropagation()}
        className={`appearance-none cursor-pointer pl-6 pr-6 py-1 rounded-full text-[11px] font-bold border transition-all shadow-2xs hover:shadow-xs outline-none focus:ring-2 focus:ring-orange-500/25 ${cfg.bg} ${cfg.border} ${cfg.color} disabled:cursor-not-allowed`}
        title="Change shipment status"
      >
        {(Object.keys(STATUS_CONFIG) as JobStatus[]).map((s) => (
          <option key={s} value={s} className="bg-white text-slate-900 font-bold py-1">
            {STATUS_CONFIG[s].label}
          </option>
        ))}
      </select>
      <div className="absolute left-2 pointer-events-none flex items-center">
        <Icon size={11} strokeWidth={2.5} className={cfg.color} />
      </div>
      <div className="absolute right-1.5 pointer-events-none flex items-center">
        <ChevronDown size={11} strokeWidth={2.5} className={`${cfg.color} opacity-70 group-hover:opacity-100 transition-opacity`} />
      </div>
    </div>
  );
}

// ── Platform Badge ────────────────────────────────────────────────────────────
function PlatformBadge({ platform }: { platform: string }) {
  const col = PLATFORM_COLORS[platform] || { bg: 'bg-slate-100', text: 'text-slate-600', border: 'border-slate-200' };
  return (
    <span className={`inline-flex px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider border ${col.bg} ${col.text} ${col.border}`}>
      {platform || '—'}
    </span>
  );
}

// ── Field Component ──────────────────────────────────────────────────────────
interface FieldProps {
  label: string;
  value: string;
  onChange: (val: string) => void;
  type?: string;
  placeholder?: string;
  required?: boolean;
  full?: boolean;
}

function Field({ label, value, onChange, type = 'text', placeholder = '', required = false, full = false }: FieldProps) {
  return (
    <div className={full ? 'col-span-2' : ''}>
      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">
        {label}{required && <span className="text-red-400 ml-0.5">*</span>}
      </label>
      <input
        type={type} value={value} onChange={e => onChange(e.target.value)}
        placeholder={placeholder} required={required}
        className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/25 focus:border-orange-400 bg-slate-50 transition-all placeholder:text-slate-400"
      />
    </div>
  );
}

// ── Edit Job Tracking Form (Zero Rate/Money Fields) ──────────────────────────
function EditTrackingJobForm({
  job,
  onSave,
  onCancel,
  usersList,
}: {
  job: TrackingJob;
  onSave: (data: Partial<TrackingJob>) => Promise<void>;
  onCancel: () => void;
  usersList: { uid: string; name: string }[];
}) {
  const resolvedAssignedToId =
    job.assignedToId ||
    (job.assignedTo ? usersList.find(u => u.name.toLowerCase() === job.assignedTo?.toLowerCase())?.uid : '') ||
    '';

  const editUsersList = useMemo(() => {
    const list = [...usersList];
    if (resolvedAssignedToId && !list.find(u => u.uid === resolvedAssignedToId)) {
      list.push({ uid: resolvedAssignedToId, name: job.assignedTo || resolvedAssignedToId });
    }
    return list;
  }, [usersList, job, resolvedAssignedToId]);

  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    jobRef: job.jobRef || '',
    platform: job.platform || 'Loadshift',
    bookedDate:
      job.bookedDate ||
      (job.createdAt
        ? typeof job.createdAt === 'string'
          ? job.createdAt.split('T')[0]
          : new Date().toISOString().split('T')[0]
        : new Date().toISOString().split('T')[0]),
    shipper: job.shipper || '',
    shipperContact: job.shipperContact || '',
    carrier: job.carrier || '',
    carrierContact: job.carrierContact || '',
    pickupAddress: job.pickupAddress || '',
    pickupDate: job.pickupDate || '',
    deliveryAddress: job.deliveryAddress || '',
    deliveryDate: job.deliveryDate || '',
    etaDate: job.etaDate || '',
    goodsDescription: job.goodsDescription || '',
    weight: job.weight || '',
    trackingNumber: job.trackingNumber || '',
    trackingLink: job.trackingLink || '',
    portalLink: job.portalLink || '',
    notes: job.notes || '',
    assignedToId: resolvedAssignedToId,
    customerPrice: (job.customerPrice !== undefined && job.customerPrice !== null ? job.customerPrice : '').toString(),
    carrierCost: (job.carrierCost !== undefined && job.carrierCost !== null ? job.carrierCost : '').toString(),
  });

  const set = (k: string, v: string) => setForm(p => ({ ...p, [k]: v }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const selectedUser = editUsersList.find(u => u.uid === form.assignedToId);
      const custPrice = parseFloat(form.customerPrice || '0') || 0;
      const carrCost = parseFloat(form.carrierCost || '0') || 0;
      const profit = custPrice - carrCost;

      await onSave({
        ...form,
        customerPrice: custPrice,
        carrierCost: carrCost,
        profit,
        bookedDate: form.bookedDate || new Date().toISOString().split('T')[0],
        assignedTo: selectedUser ? selectedUser.name : (job.assignedTo || 'Unassigned'),
        assignedToId: form.assignedToId || job.assignedToId || '',
      });
    } catch (err: any) {
      console.error('Failed to update tracking details:', err);
      toast.error('Failed to update tracking details: ' + (err.message || 'Unknown error'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="overflow-y-auto flex-1 p-6 space-y-5">
      <div>
        <p className="text-[10px] font-black text-orange-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
          <Building2 size={10} /> Platform & Shipper
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">Platform</label>
            <select
              value={form.platform}
              onChange={e => set('platform', e.target.value)}
              className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/25 focus:border-orange-400 bg-slate-50"
            >
              <option value="Loadshift">Loadshift</option>
              <option value="Truckit">Truckit</option>
              <option value="B2B">B2B</option>
              <option value="Other">Other</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">Sales Rep</label>
            <select
              value={form.assignedToId}
              onChange={e => set('assignedToId', e.target.value)}
              className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/25 focus:border-orange-400 bg-slate-50"
            >
              <option value="">Unassigned</option>
              {editUsersList.map(u => (
                <option key={u.uid} value={u.uid}>{u.name}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
          <Field label="Booked Date *" value={form.bookedDate} onChange={val => set('bookedDate', val)} type="date" required />
          <Field label="Job Reference" value={form.jobRef} onChange={val => set('jobRef', val)} placeholder="Job Reference" />
          <Field label="Shipper (Customer Name)" value={form.shipper} onChange={val => set('shipper', val)} placeholder="Customer name" />
        </div>
        <div className="grid grid-cols-1 mt-3">
          <Field label="Shipper Contact / Phone" value={form.shipperContact} onChange={val => set('shipperContact', val)} placeholder="Customer phone or email" />
        </div>
      </div>

      <div>
        <p className="text-[10px] font-black text-amber-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
          <DollarSign size={10} /> Pricing & Carrier Cost ($ AUD)
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-2">
          <Field
            label="Customer Price ($ AUD)"
            value={form.customerPrice}
            onChange={val => set('customerPrice', val)}
            type="number"
            placeholder="e.g. 1400"
          />
          <Field
            label="Carrier Cost ($ AUD)"
            value={form.carrierCost}
            onChange={val => set('carrierCost', val)}
            type="number"
            placeholder="e.g. 1100"
          />
        </div>
        <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200/80 flex items-center justify-between text-xs">
          <span className="font-bold text-slate-500 uppercase tracking-wider text-[10px]">Estimated Profit:</span>
          <span className={`font-black ${((parseFloat(form.customerPrice) || 0) - (parseFloat(form.carrierCost) || 0)) >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
            ${((parseFloat(form.customerPrice) || 0) - (parseFloat(form.carrierCost) || 0)).toFixed(2)}
          </span>
        </div>
      </div>

      <div>
        <p className="text-[10px] font-black text-blue-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
          <Truck size={10} /> Carrier Details
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Carrier / Transport Co." value={form.carrier} onChange={val => set('carrier', val)} required placeholder="Carrier name" />
          <Field label="Carrier Contact / Driver Phone" value={form.carrierContact} onChange={val => set('carrierContact', val)} placeholder="Driver / carrier contact" />
        </div>
      </div>

      <div>
        <p className="text-[10px] font-black text-emerald-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
          <MapPin size={10} /> Route & Schedule
        </p>
        <div className="grid grid-cols-2 gap-3 mb-3">
          <Field label="Pickup Location" value={form.pickupAddress} onChange={val => set('pickupAddress', val)} placeholder="City, State" />
          <Field label="Delivery Location" value={form.deliveryAddress} onChange={val => set('deliveryAddress', val)} placeholder="City, State" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Pickup Date" value={form.pickupDate} onChange={val => set('pickupDate', val)} type="date" />
          <Field label="ETA Date" value={form.etaDate} onChange={val => set('etaDate', val)} type="date" required />
        </div>
      </div>

      <div>
        <p className="text-[10px] font-black text-indigo-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
          <Navigation size={10} /> Tracking & Links
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="Tracking Number" value={form.trackingNumber} onChange={val => set('trackingNumber', val)} placeholder="e.g. TRA29341" />
          <Field label="Tracking Link" value={form.trackingLink} onChange={val => set('trackingLink', val)} placeholder="https://..." />
          <Field label="Portal Link" value={form.portalLink} onChange={val => set('portalLink', val)} placeholder="https://..." />
        </div>
      </div>

      <div>
        <p className="text-[10px] font-black text-slate-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
          <Package size={10} /> Cargo & Operational Notes
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
          <Field label="Goods Description" value={form.goodsDescription} onChange={val => set('goodsDescription', val)} placeholder="Pallet / machinery details" />
          <Field label="Weight / Dimensions" value={form.weight} onChange={val => set('weight', val)} placeholder="e.g. 1200 kg" />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">Tracking / Internal Notes</label>
          <textarea
            value={form.notes}
            onChange={e => set('notes', e.target.value)}
            rows={3}
            placeholder="Add tracking updates, driver notes, delivery instructions…"
            className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/25 focus:border-orange-400 bg-slate-50 transition-all placeholder:text-slate-400"
          />
        </div>
      </div>

      <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3 flex-shrink-0">
        <button onClick={onCancel} type="button" className="px-4 py-2 border border-slate-200 text-slate-600 font-semibold text-sm rounded-xl hover:bg-slate-50 transition-all">
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="flex items-center gap-2 px-5 py-2 bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white font-bold text-sm rounded-xl transition-all shadow-md shadow-orange-500/20 active:scale-95 disabled:opacity-50"
        >
          {saving ? <><Loader2 size={15} className="animate-spin" /> Saving...</> : 'Save Tracking Details'}
        </button>
      </div>
    </form>
  );
}

// ── Job Details Modal (Complete 360° Tracking View — Zero Financials) ────────
function TrackingJobDetailsModal({
  job,
  onClose,
  onEdit,
  onStatusChange,
}: {
  job: TrackingJob;
  onClose: () => void;
  onEdit?: () => void;
  onStatusChange?: (id: string, s: JobStatus) => void;
}) {
  useEscapeKey(onClose);
  const [copiedTracking, setCopiedTracking] = useState(false);

  const copyTracking = () => {
    if (!job.trackingNumber) return;
    navigator.clipboard.writeText(job.trackingNumber);
    setCopiedTracking(true);
    setTimeout(() => setCopiedTracking(false), 2000);
  };

  const pickupQuery = encodeURIComponent(job.pickupAddress || '');
  const deliveryQuery = encodeURIComponent(job.deliveryAddress || '');

  return createPortal(
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[9999] flex items-center justify-center p-4 sm:p-6 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] border border-slate-100 animate-in zoom-in-95 duration-200"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-slate-900 text-white px-6 py-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <PlatformBadge platform={job.platform} />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-black text-white">Job #{job.jobRef}</h2>
                {onStatusChange ? (
                  <StatusSelect
                    status={job.status}
                    onChange={(newStatus) => onStatusChange(job.id, newStatus)}
                  />
                ) : (
                  <StatusBadge status={job.status} />
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Assigned to: <span className="text-slate-200 font-semibold">{job.assignedTo || 'Unassigned'}</span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onEdit && (
              <button
                onClick={() => {
                  onClose();
                  onEdit();
                }}
                className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                Edit Tracking
              </button>
            )}
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-white/10 transition-all cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Content Scroll */}
        <div className="p-6 overflow-y-auto space-y-6">
          {/* Route Card */}
          <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 space-y-3">
            <h4 className="text-[11px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
              <MapPin size={12} className="text-indigo-600" /> Route & Destinations
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                    Origin / Pickup
                  </span>
                  {job.pickupDate && (
                    <span className="text-xs font-bold text-slate-600">
                      {new Date(job.pickupDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </span>
                  )}
                </div>
                <p className="text-sm font-semibold text-slate-800 leading-snug">
                  {job.pickupAddress || 'No pickup address specified'}
                </p>
                {job.pickupAddress && (
                  <a
                    href={`https://maps.google.com/?q=${pickupQuery}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-700 mt-2 hover:underline"
                  >
                    <ExternalLink size={10} /> View on Google Maps
                  </a>
                )}
              </div>

              <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-black uppercase tracking-wider text-blue-700 bg-blue-50 px-2 py-0.5 rounded">
                    Destination / ETA
                  </span>
                  {job.etaDate && (
                    <span className="text-xs font-bold text-slate-600">
                      {new Date(job.etaDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </span>
                  )}
                </div>
                <p className="text-sm font-semibold text-slate-800 leading-snug">
                  {job.deliveryAddress || 'No delivery address specified'}
                </p>
                {job.deliveryAddress && (
                  <a
                    href={`https://maps.google.com/?q=${deliveryQuery}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-700 mt-2 hover:underline"
                  >
                    <ExternalLink size={10} /> View on Google Maps
                  </a>
                )}
              </div>
            </div>
          </div>

          {/* Financials & End-to-End Cost Breakdown */}
          <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 rounded-2xl p-4 sm:p-5 text-white shadow-md border border-slate-700/60 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-[11px] font-black text-slate-300 uppercase tracking-widest flex items-center gap-1.5">
                <DollarSign size={13} className="text-emerald-400" /> End-to-End Costs & Revenue
              </h4>
              {job.customerPrice > 0 && (
                <span className="text-[11px] font-bold text-slate-300 bg-white/10 px-2.5 py-0.5 rounded-full">
                  Margin: {Math.round(((Number(job.profit || (job.customerPrice - job.carrierCost))) / job.customerPrice) * 100)}%
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-white/5 rounded-xl p-3 border border-white/10">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Customer Price</p>
                <p className="text-lg font-black text-white">
                  ${(job.customerPrice || 0).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
              <div className="bg-white/5 rounded-xl p-3 border border-white/10">
                <p className="text-[10px] font-bold text-amber-300 uppercase tracking-wider mb-1">Carrier Cost</p>
                <p className="text-lg font-black text-amber-200">
                  ${(job.carrierCost || 0).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
              <div className="bg-white/5 rounded-xl p-3 border border-white/10">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Gross Profit</p>
                <p className={`text-lg font-black ${Number(job.profit || (Number(job.customerPrice || 0) - Number(job.carrierCost || 0)) || 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                  ${Number(job.profit || (Number(job.customerPrice || 0) - Number(job.carrierCost || 0)) || 0).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
            </div>
          </div>

          {/* Logistics & Tracking */}
          <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 space-y-3">
            <h4 className="text-[11px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
              <Truck size={12} className="text-orange-500" /> Carrier & Tracking Details
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-white p-3 rounded-xl border border-slate-200">
                <p className="text-[10px] font-bold text-slate-400 uppercase">Carrier</p>
                <p className="text-sm font-bold text-slate-900 mt-0.5">{job.carrier || 'Not assigned'}</p>
                {job.carrierContact && (
                  <p className="text-xs text-slate-500 mt-1 flex items-center gap-1 font-mono">
                    <Phone size={10} /> {job.carrierContact}
                  </p>
                )}
              </div>

              <div className="bg-white p-3 rounded-xl border border-slate-200">
                <p className="text-[10px] font-bold text-slate-400 uppercase">Tracking Number / Connote</p>
                <div className="flex items-center justify-between mt-0.5">
                  <span className="font-mono text-sm font-bold text-slate-800">
                    {job.trackingNumber || '—'}
                  </span>
                  {job.trackingNumber && (
                    <button
                      onClick={copyTracking}
                      className="text-[11px] font-bold text-indigo-600 hover:text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded cursor-pointer"
                    >
                      {copiedTracking ? 'Copied ✓' : 'Copy'}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Links */}
            {(job.portalLink || job.trackingLink) && (
              <div className="flex gap-2 pt-1">
                {job.portalLink && (
                  <a
                    href={job.portalLink}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-xs font-bold rounded-xl transition-all"
                  >
                    <ExternalLink size={13} /> Open Platform Portal
                  </a>
                )}
                {job.trackingLink && (
                  <a
                    href={job.trackingLink}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-xs font-bold rounded-xl transition-all"
                  >
                    <Navigation size={13} /> Track Live Shipment
                  </a>
                )}
              </div>
            )}
          </div>

          {/* Shipper */}
          <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 space-y-2">
            <h4 className="text-[11px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
              <Building2 size={12} className="text-slate-500" /> Customer / Shipper Information
            </h4>
            <div className="bg-white p-3.5 rounded-xl border border-slate-200 flex items-center justify-between">
              <div>
                <p className="text-sm font-bold text-slate-900">{job.shipper || 'Customer'}</p>
                {job.shipperContact && (
                  <p className="text-xs text-slate-500 mt-1 flex items-center gap-1 font-mono">
                    <Phone size={10} /> {job.shipperContact}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Cargo Details & Notes */}
          {(job.goodsDescription || job.weight || job.notes) && (
            <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 space-y-3">
              <h4 className="text-[11px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                <Package size={12} className="text-blue-500" /> Cargo & Notes
              </h4>
              {job.goodsDescription && (
                <div className="bg-white p-3 rounded-xl border border-slate-200">
                  <p className="text-[10px] font-bold text-slate-400 uppercase">Goods Description</p>
                  <p className="text-sm font-medium text-slate-800 mt-0.5">{job.goodsDescription}</p>
                  {job.weight && <p className="text-xs text-slate-500 mt-1">Weight: {job.weight}</p>}
                </div>
              )}
              {job.notes && (
                <div className="bg-amber-50 p-3 rounded-xl border border-amber-200/80">
                  <p className="text-[10px] font-bold text-amber-700 uppercase">Internal Notes</p>
                  <p className="text-sm text-amber-950 mt-0.5">{job.notes}</p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="bg-slate-50 border-t border-slate-200 px-6 py-3.5 flex items-center justify-end">
          <button
            onClick={onClose}
            className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition-all cursor-pointer shadow-sm active:scale-95"
          >
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ── Tracking Job Detail Drawer (Zero Financials) ─────────────────────────────
function TrackingJobDrawer({
  job,
  onClose,
  onStatusChange,
  onUpdate,
  onDelete,
  usersList,
}: {
  job: TrackingJob;
  onClose: () => void;
  onStatusChange: (id: string, s: JobStatus) => void;
  onUpdate: (id: string, data: Partial<TrackingJob>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  usersList: { uid: string; name: string }[];
}) {
  useEscapeKey(onClose);
  const nextStatuses = STATUS_FLOW[job.status];
  const [isEditing, setIsEditing] = useState(false);
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const { isAdmin, isITAdmin } = useRole();
  const canDelete = isAdmin || isITAdmin;

  return createPortal(
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex justify-end" onClick={onClose}>
      <div
        className="w-full max-w-md bg-white h-full shadow-2xl overflow-y-auto animate-in slide-in-from-right duration-300 flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        <div className="sticky top-0 bg-white border-b border-slate-100 px-6 py-4 flex items-center justify-between z-10 flex-shrink-0">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <PlatformBadge platform={job.platform} />
              <p className="text-xs text-slate-400 font-mono">{job.jobRef}</p>
            </div>
            <h3 className="text-base font-black text-slate-900">{job.carrier || job.shipper || 'Job Details'}</h3>
            <div className="flex items-center gap-1.5 text-xs text-slate-500 font-medium mt-1">
              <User size={13} /> {job.assignedTo || 'Unassigned'}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!isEditing && (
              <>
                <button
                  onClick={() => setShowDetailsModal(true)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-bold transition-all cursor-pointer shadow-xs active:scale-95"
                  title="View details"
                >
                  <Eye size={13} />
                  View details
                </button>
                {canDelete && (
                  <button
                    onClick={() => {
                      if (window.confirm('Are you sure you want to delete this job?')) {
                        onDelete(job.id);
                        onClose();
                      }
                    }}
                    className="px-2 py-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all cursor-pointer"
                    title="Delete Job"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
                <button
                  onClick={() => setIsEditing(true)}
                  className="px-3 py-1.5 bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900 rounded-lg text-xs font-bold transition-all cursor-pointer"
                >
                  Edit
                </button>
              </>
            )}
            <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition-all cursor-pointer">
              <X size={18} />
            </button>
          </div>
        </div>

        {showDetailsModal && (
          <TrackingJobDetailsModal
            job={job}
            onClose={() => setShowDetailsModal(false)}
            onEdit={() => {
              setShowDetailsModal(false);
              setIsEditing(true);
            }}
            onStatusChange={onStatusChange}
          />
        )}

        {isEditing ? (
          <EditTrackingJobForm
            job={job}
            onSave={async (data) => {
              await onUpdate(job.id, data);
              setIsEditing(false);
            }}
            onCancel={() => setIsEditing(false)}
            usersList={usersList}
          />
        ) : (
          <div className="p-6 space-y-5 overflow-y-auto">
            {/* Status */}
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-black text-slate-400 uppercase tracking-wider">Status:</span>
              <StatusSelect
                status={job.status}
                onChange={(newStatus) => onStatusChange(job.id, newStatus)}
              />
              {/* Quick status transitions */}
              {nextStatuses && nextStatuses.length > 0 && (
                <div className="flex items-center gap-1.5 ml-auto sm:ml-0 flex-wrap">
                  {nextStatuses.map(ns => {
                    const nCfg = STATUS_CONFIG[ns];
                    const NIcon = nCfg.icon;
                    return (
                      <button
                        key={ns}
                        onClick={() => onStatusChange(job.id, ns)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold border ${nCfg.bg} ${nCfg.border} ${nCfg.color} hover:brightness-95 active:scale-95 transition-all cursor-pointer shadow-2xs`}
                        title={`Advance to ${nCfg.label}`}
                      >
                        <NIcon size={9} strokeWidth={2.5} />
                        Mark {nCfg.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Dates */}
            <div className="grid grid-cols-3 gap-3">
              {[
                { label: 'Booked', val: job.bookedDate },
                { label: 'Pickup', val: job.pickupDate },
                { label: 'ETA', val: job.etaDate },
              ].map(({ label, val }) => (
                <div key={label} className="bg-slate-50 rounded-xl p-3 border border-slate-100 text-center">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide mb-1 flex items-center justify-center gap-1">
                    <Calendar size={9} /> {label}
                  </p>
                  <p className="text-sm font-black text-slate-800">
                    {val ? new Date(val).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—'}
                  </p>
                </div>
              ))}
            </div>

            {/* Route Locations */}
            {(job.pickupAddress || job.deliveryAddress) && (
              <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/80 space-y-2.5">
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                  <MapPin size={11} className="text-indigo-600" /> Route Locations
                </p>
                {job.pickupAddress && (
                  <div className="bg-white rounded-xl p-3 border border-slate-200">
                    <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                      Origin / Pickup
                    </span>
                    <p className="text-xs font-bold text-slate-800 mt-1">{job.pickupAddress}</p>
                  </div>
                )}
                {job.deliveryAddress && (
                  <div className="bg-white rounded-xl p-3 border border-slate-200">
                    <span className="text-[10px] font-black uppercase tracking-wider text-blue-700 bg-blue-50 px-2 py-0.5 rounded">
                      Destination / Delivery
                    </span>
                    <p className="text-xs font-bold text-slate-800 mt-1">{job.deliveryAddress}</p>
                  </div>
                )}
              </div>
            )}

            {/* End-to-End Costs & Financials */}
            <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 rounded-2xl p-4 text-white shadow-md border border-slate-700/60">
              <div className="flex items-center justify-between mb-3">
                <p className="text-[10px] font-black text-slate-300 uppercase tracking-widest flex items-center gap-1.5">
                  <DollarSign size={12} className="text-emerald-400" /> End-to-End Financials
                </p>
                {job.customerPrice > 0 && (
                  <span className="text-[10px] font-bold text-slate-300 bg-white/10 px-2.5 py-0.5 rounded-full">
                    Margin: {Math.round(((Number(job.profit || (job.customerPrice - job.carrierCost))) / job.customerPrice) * 100)}%
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="bg-white/5 rounded-xl p-2.5 border border-white/10">
                  <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">Customer Price</p>
                  <p className="text-sm sm:text-base font-black text-white">
                    ${(job.customerPrice || 0).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                </div>
                <div className="bg-white/5 rounded-xl p-2.5 border border-white/10">
                  <p className="text-[9px] font-bold text-amber-300 uppercase tracking-wider mb-1">Carrier Cost</p>
                  <p className="text-sm sm:text-base font-black text-amber-200">
                    ${(job.carrierCost || 0).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                </div>
                <div className="bg-white/5 rounded-xl p-2.5 border border-white/10">
                  <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">Gross Profit</p>
                  <p className={`text-sm sm:text-base font-black ${Number(job.profit || (Number(job.customerPrice || 0) - Number(job.carrierCost || 0)) || 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    ${Number(job.profit || (Number(job.customerPrice || 0) - Number(job.carrierCost || 0)) || 0).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                </div>
              </div>
            </div>

            {/* Details Grid */}
            <div className="grid grid-cols-2 gap-3">
              {[
                { label: 'Platform',        value: job.platform,         icon: Package },
                { label: 'Carrier',         value: job.carrier,          icon: Truck },
                { label: 'Carrier Cost',    value: (job.carrierCost || job.customerPrice) ? `$${(job.carrierCost || 0).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : null, icon: DollarSign },
                { label: 'Customer Price',  value: job.customerPrice ? `$${job.customerPrice.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : null, icon: DollarSign },
                { label: 'Booking Ref.',    value: job.bookingReference, icon: FileText },
                { label: 'OWC Number',      value: job.owcNumber,        icon: FileText },
                { label: 'Booking Mode',    value: job.oneWorldBooking?.meta?.simulation ? 'TEST · SIMULATED' : null, icon: FileText },
                { label: 'Tracking No.',    value: job.trackingNumber,   icon: MapPin },
                { label: 'Assigned To',     value: job.assignedTo,       icon: User },
                { label: 'Carrier Contact', value: job.carrierContact,   icon: Phone },
                { label: 'Shipper',         value: job.shipper,          icon: Building2 },
                { label: 'Shipper Contact', value: job.shipperContact,   icon: Phone },
                { label: 'Goods',           value: job.goodsDescription, icon: Package },
                { label: 'Weight',          value: job.weight,           icon: Package },
              ].map(({ label, value, icon: Icon }) =>
                value ? (
                  <div key={label} className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                    <div className="flex items-center gap-1.5 mb-1">
                      <Icon size={10} className="text-slate-400" />
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">{label}</p>
                    </div>
                    <p className="text-sm font-bold text-slate-800 break-words">{value}</p>
                  </div>
                ) : null
              )}
            </div>

            {/* Links */}
            {(job.portalLink || job.trackingLink) && (
              <div className="flex gap-2">
                {job.portalLink && (
                  <a
                    href={job.portalLink}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs font-bold rounded-xl hover:bg-indigo-100 transition-all"
                  >
                    <ExternalLink size={13} /> Open Portal
                  </a>
                )}
                {job.trackingLink && (
                  <a
                    href={job.trackingLink}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold rounded-xl hover:bg-emerald-100 transition-all"
                  >
                    <Navigation size={13} /> Track Shipment
                  </a>
                )}
              </div>
            )}

            {/* Notes */}
            {job.notes && (
              <div className="bg-amber-50 border border-amber-100 rounded-xl p-4">
                <p className="text-[10px] font-bold text-amber-600 uppercase mb-1 flex items-center gap-1">
                  <FileText size={10} /> Notes
                </p>
                <p className="text-sm text-amber-900">{job.notes}</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

// ── Main Job Tracking Page ───────────────────────────────────────────────────
export default function JobTracking() {
  const { user } = useAuth();
  const { isAdmin, isITAdmin } = useRole();
  const canDeleteJobs = isAdmin || isITAdmin;

  const [searchParams] = useSearchParams();
  const [jobs, setJobs] = useState<TrackingJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<JobStatus | 'all'>('all');
  const [filterPlatform, setFilterPlatform] = useState<string>('all');
  const [filterAgent, setFilterAgent] = useState<string>('all');
  const [selectedJob, setSelectedJob] = useState<TrackingJob | null>(null);
  const [currentTime] = useState(() => Date.now());

  // Deep-linking: auto-select job if jobId is in URL, or prefill search
  useEffect(() => {
    const jobIdParam = searchParams.get('jobId');
    const searchParam = searchParams.get('search');

    if (searchParam && !search) {
      setSearch(searchParam);
    }

    if (jobIdParam && jobs.length > 0) {
      const found = jobs.find(j => j.id === jobIdParam || j.jobRef?.toLowerCase() === jobIdParam.toLowerCase());
      if (found) {
        setSelectedJob(found);
      }
    }
  }, [searchParams, jobs]);

  // ── Load ALL jobs across the entire company (sanitized to zero financials) ──
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'freight_jobs'), limit(5000));

    const unsub = onSnapshot(
      q,
      snap => {
        const fetched = snap.docs.map(d => toTrackingJob(d.id, d.data()));
        fetched.sort((a, b) => {
          const getMs = (v: any) => {
            if (!v) return 0;
            if (v?.seconds) return v.seconds * 1000;
            return new Date(v).getTime();
          };
          return getMs(b.createdAt) - getMs(a.createdAt);
        });
        setJobs(fetched);
        setLoading(false);
      },
      err => {
        console.error('freight_jobs tracking load error:', err);
        setLoading(false);
      }
    );
    return unsub;
  }, [user?.uid]);

  // ── Live agents list from Firestore 'agents' collection ────────────────────
  const [usersList, setUsersList] = useState<{ uid: string; name: string }[]>([
    { uid: 'carwyn',  name: 'Carwyn'  },
    { uid: 'natasha', name: 'Natasha' },
    { uid: 'foram',   name: 'Foram'   },
    { uid: 'meshwa',  name: 'Meshwa'  },
    { uid: 'aldo',    name: 'Aldo'    },
    { uid: 'kristy',  name: 'Kristy'  },
    { uid: 'sam',     name: 'Sam'     },
  ]);

  useEffect(() => {
    const DEFAULTS = [
      { id: 'carwyn',  name: 'Carwyn'  },
      { id: 'natasha', name: 'Natasha' },
      { id: 'foram',   name: 'Foram'   },
      { id: 'meshwa',  name: 'Meshwa'  },
      { id: 'aldo',    name: 'Aldo'    },
      { id: 'kristy',  name: 'Kristy'  },
      { id: 'sam',     name: 'Sam'     },
    ];

    const unsub = onSnapshot(collection(db, 'agents'), async snap => {
      const existingIds = new Set(snap.docs.map(d => d.id));
      const missing = DEFAULTS.filter(a => !existingIds.has(a.id));
      if (missing.length > 0) {
        const batch = writeBatch(db);
        missing.forEach(a => {
          batch.set(doc(collection(db, 'agents'), a.id), { id: a.id, name: a.name }, { merge: true });
        });
        await batch.commit().catch(() => {});
        return;
      }

      const agents = snap.docs
        .map(d => ({ uid: d.id, name: d.data().name as string }))
        .filter(a => a.name)
        .sort((a, b) => a.name.localeCompare(b.name));
      setUsersList(agents);
    });
    return unsub;
  }, []);

  // ── Update status (All team members have access to update shipment status) ──
  const handleStatusChange = async (id: string, newStatus: JobStatus) => {
    try {
      setSelectedJob(prev => (prev?.id === id ? { ...prev, status: newStatus } : prev));
      setJobs(prev => prev.map(j => (j.id === id ? { ...j, status: newStatus } : j)));

      const updatePromise = updateDoc(doc(db, 'freight_jobs', id), {
        status: newStatus,
        updatedAt: serverTimestamp(),
      });

      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Status update timed out. Please check your internet connection.')), 8000)
      );

      await Promise.race([updatePromise, timeoutPromise]);

      const job = jobs.find(j => j.id === id);
      logActivity('job_updated', `Job ${job?.jobRef || id} status → ${STATUS_CONFIG[newStatus].label}`).catch(() => {});
      toast.success(`Status updated to ${STATUS_CONFIG[newStatus].label}`);
    } catch (err: any) {
      console.error('Failed to change status:', err);
      toast.error('Failed to update status: ' + (err.message || 'Unknown error'));
    }
  };

  // ── Update tracking & financial details ──
  const handleJobUpdate = async (id: string, data: Partial<TrackingJob>) => {
    const safeData: Record<string, any> = { ...data };
    if ('customerPrice' in safeData) safeData.customerPrice = Number(safeData.customerPrice || 0);
    if ('carrierCost' in safeData) safeData.carrierCost = Number(safeData.carrierCost || 0);
    if ('profit' in safeData || ('customerPrice' in safeData && 'carrierCost' in safeData)) {
      safeData.profit = Number(safeData.profit !== undefined ? safeData.profit : ((safeData.customerPrice || 0) - (safeData.carrierCost || 0)));
    }

    const parsed = jobSchema.partial().safeParse(safeData);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || 'Validation error';
      toast.error(msg);
      throw new Error(msg);
    }

    const updatePayload: Record<string, any> = {};
    for (const [key, val] of Object.entries(parsed.data)) {
      if (key in safeData && val !== undefined) {
        updatePayload[key] = val;
      }
    }

    const cleanPayload = JSON.parse(JSON.stringify(updatePayload));

    const updatePromise = updateDoc(doc(db, 'freight_jobs', id), {
      ...cleanPayload,
      updatedAt: serverTimestamp(),
    });

    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Save timed out. Please check your internet connection.')), 8000)
    );

    await Promise.race([updatePromise, timeoutPromise]);

    const job = jobs.find(j => j.id === id);
    logActivity('job_updated', `Job ${job?.jobRef || id} tracking details updated`).catch(() => {});
    toast.success(`Job ${job?.jobRef || ''} tracking updated`);
    setSelectedJob(prev => (prev?.id === id ? { ...prev, ...cleanPayload } : prev));
  };

  const handleToggleDateColor = (id: string, field: 'pickupDateColor' | 'etaDateColor', currentColor?: string | null) => {
    let nextColor: string | null = 'red';
    if (currentColor === 'red') nextColor = 'green';
    else if (currentColor === 'green') nextColor = null;
    else nextColor = 'red';

    handleJobUpdate(id, { [field]: nextColor });
  };

  const handleDeleteJob = async (id: string) => {
    if (!canDeleteJobs) {
      toast.error('Only administrators have permission to delete jobs');
      return;
    }
    try {
      const job = jobs.find(j => j.id === id);
      await deleteJobService(id, job?.jobRef || '');
      toast.success('Job deleted successfully');
      setSelectedJob(null);
    } catch (err: any) {
      console.error('Failed to delete job:', err);
      toast.error('Failed to delete job: ' + (err.message || 'Unknown error'));
    }
  };

  // ── Filter & Unique Lists (All company jobs visible to tracking) ───────────
  const uniqueAgents = Array.from(new Set(jobs.map(j => j.assignedTo?.trim() || 'Unassigned'))).filter(Boolean).sort();
  const uniquePlatforms = Array.from(new Set(jobs.map(j => j.platform?.trim() || 'Other'))).filter(Boolean).sort();

  const filtered = jobs.filter(j => {
    const matchStatus = filterStatus === 'all' || j.status === filterStatus;
    const matchPlatform = filterPlatform === 'all' || (j.platform?.trim() || 'Other') === filterPlatform;
    const matchAgent = filterAgent === 'all' || (j.assignedTo?.trim() || 'Unassigned') === filterAgent;

    const s = search.toLowerCase().trim();
    const safeStr = (v: any) => (v === null || v === undefined ? '' : String(v)).toLowerCase();
    const matchSearch =
      !s ||
      [
        j.id,
        j.jobRef,
        j.trackingNumber,
        (j as any).consignmentNumber,
        (j as any).consignmentNo,
        (j as any).connote,
        (j as any).jobNumber,
        (j as any).jobNo,
        j.assignedTo,
        j.carrier,
        j.carrierContact,
        j.platform,
        j.shipper,
        j.shipperContact,
        j.pickupAddress,
        j.deliveryAddress,
        j.goodsDescription,
        j.notes,
      ].some(v => safeStr(v).includes(s));

    return matchStatus && matchPlatform && matchAgent && matchSearch;
  });

  if (filterStatus === 'booked') {
    filtered.sort((a, b) => {
      if (!a.pickupDate) return 1;
      if (!b.pickupDate) return -1;
      return new Date(b.pickupDate).getTime() - new Date(a.pickupDate).getTime();
    });
  } else if (filterStatus === 'in_transit') {
    filtered.sort((a, b) => {
      if (!a.etaDate) return 1;
      if (!b.etaDate) return -1;
      return new Date(b.etaDate).getTime() - new Date(a.etaDate).getTime();
    });
  }

  // ── Operational & Financial Stats ──────────────────────────────
  const stats = {
    total:            jobs.length,
    pending:          jobs.filter(j => j.status === 'pending').length,
    inTransit:        jobs.filter(j => j.status === 'in_transit').length,
    delivered:        jobs.filter(j => j.status === 'delivered').length,
    totalCarrierCost: filtered.reduce((acc, j) => acc + (j.carrierCost || 0), 0),
    totalRevenue:     filtered.reduce((acc, j) => acc + (j.customerPrice || 0), 0),
    totalProfit:      filtered.reduce((acc, j) => acc + (Number(j.profit) || (Number(j.customerPrice || 0) - Number(j.carrierCost || 0)) || 0), 0),
  };

  return (
    <div className="min-h-screen bg-slate-50/50 p-6 space-y-6 pb-20">
      {/* ── Page Header ────────────────────────────────────────────────── */}
      <div className="flex items-start justify-between">
        <div>
          <nav className="flex items-center gap-1 text-[11px] font-bold text-slate-400 uppercase tracking-widest mb-2">
            <span>Hume Freight</span>
            <ChevronRight size={10} />
            <span className="text-orange-500">Job Tracking</span>
          </nav>
          <h1 className="text-[28px] font-black text-slate-900 tracking-tight leading-none">Job Tracking</h1>
          <p className="text-slate-500 text-[13px] mt-1.5 font-medium">
            {loading ? 'Loading shipments…' : `${jobs.length} shipments across all platforms & sales reps`}
          </p>
        </div>
      </div>

      {/* ── Stats Row (Operational & End-to-End Financial Visibility) ── */}
      {!loading && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Total Jobs" value={stats.total} icon={Truck} gradient="bg-gradient-to-br from-slate-600 to-slate-800" />
            <StatCard label="In Transit" value={stats.inTransit} icon={Zap} gradient="bg-gradient-to-br from-violet-500 to-indigo-600" />
            <StatCard label="Carrier Cost (filtered)" value={`$${stats.totalCarrierCost.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} icon={Truck} gradient="bg-gradient-to-br from-amber-500 to-orange-600" />
            <StatCard label="Gross Profit (filtered)" value={`$${stats.totalProfit.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} icon={DollarSign} gradient="bg-gradient-to-br from-emerald-500 to-green-600" />
          </div>

          {/* ── Filters ──────────────────────────────────────────────── */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3 shadow-sm flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search by job no., tracking/connote, carrier, shipper, route, sales rep…"
                  className="w-full pl-9 pr-4 py-2.5 border border-slate-200 rounded-xl text-[13px] bg-slate-50 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400 transition-all"
                />
              </div>

              <div className="flex gap-2">
                <select
                  value={filterPlatform}
                  onChange={e => setFilterPlatform(e.target.value)}
                  className="px-3 py-2.5 border border-slate-200 rounded-xl text-[13px] font-semibold bg-slate-50 text-slate-600 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400 cursor-pointer outline-none"
                >
                  <option value="all">All Platforms</option>
                  {uniquePlatforms.map(p => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>

                <select
                  value={filterAgent}
                  onChange={e => setFilterAgent(e.target.value)}
                  className="px-3 py-2.5 border border-slate-200 rounded-xl text-[13px] font-semibold bg-slate-50 text-slate-600 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400 cursor-pointer outline-none"
                >
                  <option value="all">All Agents</option>
                  {uniqueAgents.map(a => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex gap-1.5 flex-wrap">
              {(['all', 'pending', 'booked', 'in_transit', 'delivered', 'escalated', 'cancelled'] as const).map(s => {
                const count = s === 'all' ? jobs.length : jobs.filter(j => j.status === s).length;
                const isActive = filterStatus === s;
                return (
                  <button
                    key={s}
                    onClick={() => setFilterStatus(s)}
                    className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold transition-all border ${
                      isActive
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700'
                    }`}
                  >
                    {s === 'all' ? 'All' : STATUS_CONFIG[s as JobStatus]?.label || s}
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-black ${isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* ── Table (Shipments & End-to-End Financial Columns) ── */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm">
          <div className="flex items-center justify-center gap-3 text-slate-400">
            <Loader2 size={22} className="animate-spin" />
            <span className="text-sm font-semibold">Loading tracking jobs…</span>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <div className="w-16 h-16 bg-orange-50 rounded-full flex items-center justify-center mb-4 border-4 border-white shadow">
                <Truck size={28} className="text-orange-400" />
              </div>
              <h3 className="text-base font-bold text-slate-800 mb-1">No shipments found</h3>
              <p className="text-sm text-slate-400 max-w-sm">
                {search || filterStatus !== 'all' ? 'Try adjusting your search or filters.' : 'No shipments recorded yet.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px] border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/80">
                    {['Platform', 'Job No.', 'Sales', 'Booked', 'Pickup', 'ETA', 'Shipper', 'Route', 'Carrier', 'Carrier Cost', 'Customer Price', 'Gross Profit', 'Tracking', 'Status', 'Actions'].map(h => (
                      <th key={h} className="text-left px-3.5 py-3 text-[10px] font-black text-slate-400 uppercase tracking-widest whitespace-nowrap first:rounded-none">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((job, i) => {
                    const isUrgent = job.etaDate && new Date(job.etaDate).getTime() < currentTime + 86400000 && job.status !== 'delivered';
                    const isOverdue = job.etaDate && new Date(job.etaDate).getTime() < currentTime && job.status !== 'delivered';

                    const isUrgentPickup =
                      job.pickupDate &&
                      new Date(job.pickupDate).getTime() < currentTime + 86400000 &&
                      (job.status === 'pending' || job.status === 'booked');
                    const isOverduePickup =
                      job.pickupDate &&
                      new Date(job.pickupDate).getTime() < currentTime &&
                      (job.status === 'pending' || job.status === 'booked');

                    return (
                      <tr
                        key={job.id}
                        className={`cursor-pointer transition-colors duration-100 border-b border-slate-100/80 hover:bg-orange-50/30 ${
                          i % 2 === 0 ? 'bg-white' : 'bg-slate-50/30'
                        }`}
                        onClick={() => setSelectedJob(job)}
                      >
                        {/* Platform */}
                        <td className="px-4 py-3 whitespace-nowrap">
                          <PlatformBadge platform={job.platform} />
                        </td>
                        {/* Job No. */}
                        <td className="px-4 py-3 whitespace-nowrap font-mono text-[12px] font-bold text-indigo-600">
                          {job.jobRef}
                        </td>
                        {/* Sales */}
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <div className="w-6 h-6 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-[9px] font-black text-slate-600 flex-shrink-0">
                              {(job.assignedTo || 'U').charAt(0).toUpperCase()}
                            </div>
                            <span className="font-semibold text-slate-700 text-[12px]">{job.assignedTo?.split(' ')[0] || '—'}</span>
                          </div>
                        </td>
                        {/* Booked */}
                        <td className="px-4 py-3 whitespace-nowrap text-slate-500 text-[12px]">
                          {job.bookedDate ? new Date(job.bookedDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—'}
                        </td>
                        {/* Pickup */}
                        <td className="px-4 py-3 whitespace-nowrap">
                          {job.pickupDate ? (
                            <span
                              onClick={e => {
                                e.stopPropagation();
                                handleToggleDateColor(job.id, 'pickupDateColor', job.pickupDateColor);
                              }}
                              className={`inline-flex px-2 py-0.5 rounded text-[11px] font-bold border cursor-pointer select-none transition-colors ${
                                job.pickupDateColor === 'red'
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : job.pickupDateColor === 'green'
                                  ? 'bg-green-50 text-green-700 border-green-200'
                                  : isOverduePickup
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : isUrgentPickup
                                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {new Date(job.pickupDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        {/* ETA */}
                        <td className="px-4 py-3 whitespace-nowrap">
                          {job.etaDate ? (
                            <span
                              onClick={e => {
                                e.stopPropagation();
                                handleToggleDateColor(job.id, 'etaDateColor', job.etaDateColor);
                              }}
                              className={`inline-flex px-2 py-0.5 rounded text-[11px] font-bold border cursor-pointer select-none transition-colors ${
                                job.etaDateColor === 'red'
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : job.etaDateColor === 'green'
                                  ? 'bg-green-50 text-green-700 border-green-200'
                                  : isOverdue
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : isUrgent
                                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {new Date(job.etaDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        {/* Shipper */}
                        <td className="px-4 py-3 whitespace-nowrap max-w-[160px] truncate font-medium text-slate-700 text-[12px]" title={job.shipper || ''}>
                          {job.shipper || '—'}
                        </td>
                        {/* Route */}
                        <td className="px-4 py-3 whitespace-nowrap max-w-[200px] truncate text-slate-600 text-[12px]" title={`${job.pickupAddress || '—'} → ${job.deliveryAddress || '—'}`}>
                          {job.pickupAddress || job.deliveryAddress ? (
                            <span>
                              {job.pickupAddress || '—'} <span className="text-slate-400">→</span> {job.deliveryAddress || '—'}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        {/* Carrier */}
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="inline-flex px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wide bg-slate-100 text-slate-600 border border-slate-200">
                            {job.carrier || '—'}
                          </span>
                        </td>
                        {/* Carrier Cost */}
                        <td className="px-3.5 py-3 whitespace-nowrap font-mono text-[12px] font-bold text-amber-700">
                          {job.carrierCost ? `$${job.carrierCost.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                        </td>
                        {/* Customer Price */}
                        <td className="px-3.5 py-3 whitespace-nowrap font-mono text-[12px] font-bold text-slate-800">
                          {job.customerPrice ? `$${job.customerPrice.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                        </td>
                        {/* Gross Profit */}
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          {job.customerPrice || job.carrierCost ? (
                            <span className={`inline-flex items-center px-2 py-0.5 rounded font-mono text-[11px] font-black ${
                              Number(job.profit || 0) >= 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-red-50 text-red-700 border border-red-200'
                            }`}>
                              ${Number(job.profit || 0).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          ) : (
                            <span className="text-slate-400 text-xs">—</span>
                          )}
                        </td>
                        {/* Tracking */}
                        <td className="px-4 py-3 whitespace-nowrap font-mono text-[11px] text-slate-600 font-semibold">
                          {job.trackingNumber && job.trackingNumber.trim() ? job.trackingNumber : '—'}
                        </td>
                        {/* Status */}
                        <td className="px-4 py-3 whitespace-nowrap" onClick={e => e.stopPropagation()}>
                          <StatusSelect
                            status={job.status}
                            onChange={newStatus => handleStatusChange(job.id, newStatus)}
                          />
                        </td>
                        {/* Actions */}
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={e => {
                                e.stopPropagation();
                                setSelectedJob(job);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold border border-indigo-200/70 transition-all cursor-pointer shadow-xs active:scale-95"
                              title="View details"
                            >
                              <Eye size={12} />
                              View details
                            </button>
                            {job.portalLink && job.portalLink.startsWith('http') ? (
                              <a
                                href={job.portalLink}
                                target="_blank"
                                rel="noreferrer"
                                onClick={e => e.stopPropagation()}
                                className="p-1.5 rounded-lg bg-slate-100 text-slate-600 hover:bg-indigo-50 hover:text-indigo-600 transition-colors"
                                title="Open Portal"
                              >
                                <ExternalLink size={13} />
                              </a>
                            ) : null}
                            {job.trackingLink && job.trackingLink.startsWith('http') ? (
                              <a
                                href={job.trackingLink}
                                target="_blank"
                                rel="noreferrer"
                                onClick={e => e.stopPropagation()}
                                className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-100 transition-colors"
                                title="Track Shipment"
                              >
                                <Navigation size={13} />
                              </a>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {/* Footer */}
              <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between">
                <p className="text-[12px] text-slate-400 font-medium">
                  Showing <span className="font-bold text-slate-600">{filtered.length}</span> of{' '}
                  <span className="font-bold text-slate-600">{jobs.length}</span> shipments
                </p>
                <p className="text-[11px] text-slate-400 font-medium">
                  Company-wide tracking view · All platforms
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Drawer */}
      {selectedJob && (
        <TrackingJobDrawer
          job={selectedJob}
          onClose={() => setSelectedJob(null)}
          onStatusChange={handleStatusChange}
          onUpdate={handleJobUpdate}
          onDelete={handleDeleteJob}
          usersList={usersList}
        />
      )}
    </div>
  );
}
