/**
 * Freight Jobs Page
 * Book, track, assign, and manage freight jobs.
 * Hume Freight specific — shipper, carrier, pickup/delivery, status tracking.
 * All authenticated users see ALL jobs (company-wide visibility).
 */

import { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { createPortal } from 'react-dom';
import {
  Plus, Truck, Search, Package, MapPin,
  Calendar, User, ChevronRight, AlertTriangle,
  CheckCircle2, Clock, X, Loader2, Trash2,
  ArrowRight, Building2, Phone, FileText, Zap, ExternalLink, Navigation, Eye, ChevronDown
} from 'lucide-react';
import { db } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import {
  collection, onSnapshot, query, getDocs, where,
  serverTimestamp, doc, updateDoc, orderBy, writeBatch, getDoc, limit, addDoc
} from 'firebase/firestore';
import { logActivity } from '../lib/activityTracker';
import { toast } from '../lib/toast';
import { useRole } from '../contexts/RoleContext';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { getBackendUrl } from '../lib/backendUrl';
import { apiFetch } from '../lib/api';

import { jobSchema } from '../lib/schemas';
import { deleteJobService } from '../services/dbCleanup';
import { isJobAssignedToUser } from '../lib/userScope';

// ── Types ───────────────────────────────────────────────────────────────────
type JobStatus = 'pending' | 'booked' | 'simulated' | 'booking_failed' | 'in_transit' | 'delivered' | 'cancelled' | 'escalated';

interface FreightJob {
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
  pickupDateColor?: string | null;
  etaDateColor?: string | null;
  oneWorldBooking?: {
    meta?: {
      bookingStatus?: string;
      simulation?: boolean;
    };
    BookingReference?: string | null;
    OwcNumber?: string | null;
    CarrierTrackingNumber?: string | null;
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

function generateRef(): string {
  const d = new Date();
  const random = new Uint32Array(1);
  crypto.getRandomValues(random);
  const suffix = String(100000 + (random[0] % 900000));
  return `HF-${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}-${suffix}`;
}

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
  const cfg = STATUS_CONFIG[status];
  const Icon = cfg.icon;
  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${cfg.bg} ${cfg.border} ${cfg.color}`}>
      <Icon size={10} strokeWidth={2.5} /> {cfg.label}
    </span>
  );
}

// ── Interactive Status Selector Pill (Available to all team members) ─────────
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
  onBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
  type?: string;
  placeholder?: string;
  required?: boolean;
  full?: boolean;
}

function Field({ label, value, onChange, onBlur, type = 'text', placeholder = '', required = false, full = false }: FieldProps) {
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

// ── New Job Modal ────────────────────────────────────────────────────────────
interface NewJobModalProps {
  onClose: () => void;
  onSave: (data: Partial<FreightJob>) => Promise<void>;
  usersList: { uid: string, name: string }[];
}

function NewJobModal({ onClose, onSave, usersList }: NewJobModalProps) {
  useEscapeKey(onClose);
  const { user } = useAuth();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    jobRef: '',
    platform: 'Loadshift',
    bookedDate: new Date().toISOString().split('T')[0],
    shipper: '', shipperContact: '',
    carrier: '', carrierContact: '',
    pickupAddress: '', pickupDate: '',
    deliveryAddress: '', deliveryDate: '', etaDate: '',
    goodsDescription: '', weight: '',
    customerPrice: '', carrierCost: '',
    trackingNumber: '', trackingLink: '', portalLink: '', notes: '',
    assignedToId: user?.uid || '',
  });

  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));

  const handleJobRefBlur = async (e: React.FocusEvent<HTMLInputElement>) => {
    const refValue = e.target.value.trim();
    if (!refValue) return;

    try {
      // Look up quote by reference
      const q = query(collection(db, 'quotes'), where('reference', '==', refValue), limit(1));
      const snap = await getDocs(q);
      
      if (!snap.empty) {
        const quoteDoc = snap.docs[0].data();
        const pickup = quoteDoc.route?.pickup;
        const delivery = quoteDoc.route?.delivery;
        const pickupStr = pickup ? `${pickup.suburb || ''} ${pickup.state || ''}`.trim() : '';
        const deliveryStr = delivery ? `${delivery.suburb || ''} ${delivery.state || ''}`.trim() : '';
        
        setForm(f => ({
          ...f,
          jobRef: refValue,
          pickupAddress: f.pickupAddress || pickupStr,
          deliveryAddress: f.deliveryAddress || deliveryStr,
          shipper: f.shipper || quoteDoc.customer?.name || '',
          carrier: f.carrier || quoteDoc.quote?.carrier || '',
        }));
        toast.success(`Autofilled details from Quote ${refValue}`);
      }
    } catch (err) {
      console.error('Failed to auto-fetch quote details:', err);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const custPrice = parseFloat(form.customerPrice || '0') || 0;
      const carrCost = parseFloat(form.carrierCost || '0') || 0;
      const profit = custPrice - carrCost;

      const selectedUser = usersList.find(u => u.uid === form.assignedToId);
      
      await onSave({
        ...form,
        carrier: form.carrier.trim() || 'TBD',
        customerPrice: custPrice,
        carrierCost: carrCost,
        profit: profit,
        bookedDate: form.bookedDate || new Date().toISOString().split('T')[0],
        jobRef: form.jobRef || generateRef(),
        status: 'pending',
        assignedTo: selectedUser ? selectedUser.name : (user?.displayName || user?.email || 'Unassigned'),
        assignedToId: form.assignedToId || user?.uid || '',
      } as any);
      onClose();
    } catch (err: any) {
      console.error("Failed to book job:", err);
      toast.error('Failed to book job: ' + (err.message || 'Unknown error'));
    } finally { setSaving(false); }
  };

  return createPortal(
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-500 to-orange-600 flex items-center justify-center">
              <Truck size={18} className="text-white" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900">Book New Job</h2>
              <p className="text-xs text-slate-400">Create a new freight job record</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition-all">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto flex-1 p-6 space-y-5">
          <div>
            <p className="text-[10px] font-black text-orange-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
              <Building2 size={10} /> Platform & Shipper
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">Platform</label>
                <select
                  value={form.platform} onChange={e => set('platform', e.target.value)}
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
                  value={form.assignedToId} onChange={e => set('assignedToId', e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/25 focus:border-orange-400 bg-slate-50"
                >
                  <option value="">Unassigned</option>
                  {usersList.map(u => (
                    <option key={u.uid} value={u.uid}>{u.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
              <Field label="Booked Date" value={form.bookedDate} onChange={val => set('bookedDate', val)} type="date" />
              <Field label="Job Reference (Optional)" value={form.jobRef} onChange={(val: string) => set('jobRef', val)} onBlur={handleJobRefBlur} placeholder="Leave blank to auto-generate" />
              <Field label="Shipper (Customer Name)" value={form.shipper} onChange={(val: string) => set('shipper', val)} placeholder="Customer name" />
            </div>
          </div>

          <div>
            <p className="text-[10px] font-black text-blue-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
              <Truck size={10} /> Carrier Details
            </p>
            <div className="grid grid-cols-1 gap-3">
              <Field label="Carrier / Transport Co." value={form.carrier} onChange={val => set('carrier', val)} placeholder="Carrier name (or leave TBD)" />
            </div>
          </div>

          <div>
            <p className="text-[10px] font-black text-emerald-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
              <MapPin size={10} /> Route
            </p>
            <div className="grid grid-cols-2 gap-3 mb-3">
              <Field label="Pickup Location" value={form.pickupAddress} onChange={val => set('pickupAddress', val)} placeholder="City, State" />
              <Field label="Delivery Location" value={form.deliveryAddress} onChange={val => set('deliveryAddress', val)} placeholder="City, State" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Pickup Date" value={form.pickupDate} onChange={val => set('pickupDate', val)} type="date" />
              <Field label="ETA Date" value={form.etaDate} onChange={val => set('etaDate', val)} type="date" />
            </div>
          </div>

          <div>
            <p className="text-[10px] font-black text-purple-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
              <Package size={10} /> Rate Details
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Customer Price ($)" value={form.customerPrice} onChange={val => set('customerPrice', val)} type="number" placeholder="e.g. 1200" />
              <Field label="Carrier Cost ($)" value={form.carrierCost} onChange={val => set('carrierCost', val)} type="number" placeholder="e.g. 800" />
            </div>
          </div>

          <div>
            <p className="text-[10px] font-black text-indigo-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
              <Navigation size={10} /> Tracking
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Field label="Tracking Number" value={form.trackingNumber} onChange={val => set('trackingNumber', val)} placeholder="e.g. TRA29341" />
              <Field label="Tracking Link" value={form.trackingLink} onChange={val => set('trackingLink', val)} placeholder="https://..." />
              <Field label="Portal Link" value={form.portalLink} onChange={val => set('portalLink', val)} placeholder="https://..." />
            </div>
          </div>

          <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-end gap-3 flex-shrink-0">
            <button onClick={onClose} type="button" className="px-4 py-2 border border-slate-200 text-slate-600 font-semibold text-sm rounded-xl hover:bg-slate-50 transition-all">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 px-5 py-2 bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white font-bold text-sm rounded-xl transition-all shadow-md shadow-orange-500/20 active:scale-95 disabled:opacity-50"
            >
              {saving ? <><Loader2 size={15} className="animate-spin" /> Saving...</> : <><Truck size={15} /> Book Job</>}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}

function EditJobForm({ job, onSave, onCancel, usersList }: { job: FreightJob; onSave: (data: Partial<FreightJob>) => Promise<void>; onCancel: () => void; usersList: {uid: string, name: string}[] }) {
  const resolvedAssignedToId = job.assignedToId || 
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
    bookedDate: job.bookedDate || (job.createdAt ? (typeof job.createdAt === 'string' ? job.createdAt.split('T')[0] : new Date().toISOString().split('T')[0]) : new Date().toISOString().split('T')[0]),
    shipper: job.shipper || '', shipperContact: job.shipperContact || '',
    carrier: job.carrier || '', carrierContact: job.carrierContact || '',
    pickupAddress: job.pickupAddress || '', pickupDate: job.pickupDate || '',
    deliveryAddress: job.deliveryAddress || '', deliveryDate: job.deliveryDate || '', etaDate: job.etaDate || '',
    goodsDescription: job.goodsDescription || '', weight: job.weight || '',
    customerPrice: (job.customerPrice || '').toString(), carrierCost: (job.carrierCost || '').toString(),
    trackingNumber: job.trackingNumber || '', trackingLink: job.trackingLink || '', portalLink: job.portalLink || '', notes: job.notes || '',
    assignedToId: resolvedAssignedToId,
  });

  const set = (k: string, v: string) => setForm(p => ({ ...p, [k]: v }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const custPrice = parseFloat(form.customerPrice || '0') || 0;
      const carrCost = parseFloat(form.carrierCost || '0') || 0;
      const profit = custPrice - carrCost;
      const selectedUser = editUsersList.find(u => u.uid === form.assignedToId);

      await onSave({
        ...form,
        bookedDate: form.bookedDate || new Date().toISOString().split('T')[0],
        customerPrice: custPrice,
        carrierCost: carrCost,
        profit: profit,
        assignedTo: selectedUser ? selectedUser.name : (job.assignedTo || 'Unassigned'),
        assignedToId: form.assignedToId || job.assignedToId || '',
      });
    } catch (err: any) {
      console.error("Failed to update job:", err);
      toast.error('Failed to update job: ' + (err.message || 'Unknown error'));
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
              value={form.platform} onChange={e => set('platform', e.target.value)}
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
              value={form.assignedToId} onChange={e => set('assignedToId', e.target.value)}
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
          <Field label="Job Reference (Optional)" value={form.jobRef} onChange={val => set('jobRef', val)} placeholder="Leave blank to auto-generate" />
          <Field label="Shipper (Customer Name)" value={form.shipper} onChange={val => set('shipper', val)} placeholder="Customer name" />
        </div>
      </div>

      <div>
        <p className="text-[10px] font-black text-blue-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
          <Truck size={10} /> Carrier Details
        </p>
        <div className="grid grid-cols-1 gap-3">
          <Field label="Carrier / Transport Co." value={form.carrier} onChange={val => set('carrier', val)} required placeholder="Carrier name" />
        </div>
      </div>

      <div>
        <p className="text-[10px] font-black text-emerald-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
          <MapPin size={10} /> Route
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
        <p className="text-[10px] font-black text-purple-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
          <Package size={10} /> Rate Details
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Customer Price ($)" value={form.customerPrice} onChange={val => set('customerPrice', val)} type="number" placeholder="e.g. 1200" required />
          <Field label="Carrier Cost ($)" value={form.carrierCost} onChange={val => set('carrierCost', val)} type="number" placeholder="e.g. 800" required />
        </div>
      </div>

      <div>
        <p className="text-[10px] font-black text-indigo-600 uppercase tracking-widest mb-3 flex items-center gap-1.5">
          <Navigation size={10} /> Tracking
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="Tracking Number" value={form.trackingNumber} onChange={val => set('trackingNumber', val)} placeholder="e.g. TRA29341" />
          <Field label="Tracking Link" value={form.trackingLink} onChange={val => set('trackingLink', val)} placeholder="https://..." />
          <Field label="Portal Link" value={form.portalLink} onChange={val => set('portalLink', val)} placeholder="https://..." />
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
          {saving ? <><Loader2 size={15} className="animate-spin" /> Saving...</> : 'Save Changes'}
        </button>
      </div>
    </form>
  );
}
// ── Job Details Modal (Complete Expanded 360° View) ─────────────────────────
function JobDetailsModal({
  job,
  onClose,
  canManage,
  onEdit,
  onStatusChange,
}: {
  job: FreightJob;
  onClose: () => void;
  canManage?: boolean;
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
            {canManage && onEdit && (
              <button
                onClick={() => {
                  onClose();
                  onEdit();
                }}
                className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                Edit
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

          {/* Financials */}
          <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 rounded-2xl p-5 text-white shadow-md">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-3">Financial Performance</p>
            <div className="grid grid-cols-3 gap-4">
              <div>
                <p className="text-[11px] text-slate-400">Customer Price</p>
                <p className="text-xl font-black text-white mt-0.5">${(job.customerPrice || 0).toFixed(2)}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Operating Cost</p>
                <p className="text-xl font-black text-slate-300 mt-0.5">${(job.carrierCost || 0).toFixed(2)}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Net Profit</p>
                <p className={`text-xl font-black mt-0.5 ${Number(job.profit || 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                  ${Number(job.profit || (Number(job.customerPrice || 0) - Number(job.carrierCost || 0)) || 0).toFixed(2)}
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

// ── Job Detail Drawer ────────────────────────────────────────────────────────
function JobDrawer({ job, onClose, onStatusChange, onUpdate, onDelete, usersList }: { job: FreightJob; onClose: () => void; onStatusChange: (id: string, s: JobStatus) => void; onUpdate: (id: string, data: Partial<FreightJob>) => Promise<void>; onDelete: (id: string) => Promise<void>; usersList: {uid: string, name: string}[] }) {
  useEscapeKey(onClose);
  const nextStatuses = STATUS_FLOW[job.status];
  const [isEditing, setIsEditing] = useState(false);
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [showBookingConfirmation, setShowBookingConfirmation] = useState(false);
  const [bookingSimulationLoading, setBookingSimulationLoading] = useState(false);
  const [bookingSimulationError, setBookingSimulationError] = useState('');
  const [bookingSimulation, setBookingSimulation] = useState<FreightJob['oneWorldBooking'] | null>(null);
  const { isAdmin, isITAdmin } = useRole();
  const canManage = isAdmin || isITAdmin;
  const isOneWorldJob = /one[\s-]*world/i.test(job.carrier || '');

  const handleBookingSimulation = async () => {
    setBookingSimulationLoading(true);
    setBookingSimulationError('');
    try {
      const response = await apiFetch(`${getBackendUrl()}/api/v3/booking`, {
        method: 'POST',
        body: JSON.stringify({
          freightJobId: job.id,
          simulation: true,
          confirmed: true
        })
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Booking simulation failed.');
      }

      setBookingSimulation(data.booking);
      setShowBookingConfirmation(false);
      toast.success('Local One World booking simulation saved.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Booking simulation failed.';
      setBookingSimulationError(message);
      toast.error(message);
    } finally {
      setBookingSimulationLoading(false);
    }
  };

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
            {!isEditing && canManage && (
              <>
                <button
                  onClick={() => setShowDetailsModal(true)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-bold transition-all cursor-pointer shadow-xs active:scale-95"
                  title="View details"
                >
                  <Eye size={13} />
                  View details
                </button>
                <button onClick={() => { if(window.confirm('Are you sure you want to delete this job?')) { onDelete(job.id); onClose(); } }} className="px-2 py-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all cursor-pointer" title="Delete Job">
                  <Trash2 size={16} />
                </button>
                <button onClick={() => setIsEditing(true)} className="px-3 py-1.5 bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900 rounded-lg text-xs font-bold transition-all cursor-pointer">
                  Edit
                </button>
              </>
            )}
            {!canManage && (
              <button
                onClick={() => setShowDetailsModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 text-xs font-bold transition-all cursor-pointer shadow-sm active:scale-95"
                title="View full job details"
              >
                <Eye size={13} />
                View details
              </button>
            )}
            <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition-all cursor-pointer">
              <X size={18} />
            </button>
          </div>
        </div>

        {showDetailsModal && (
          <JobDetailsModal
            job={job}
            onClose={() => setShowDetailsModal(false)}
            canManage={canManage}
            onEdit={() => {
              setShowDetailsModal(false);
              setIsEditing(true);
            }}
            onStatusChange={onStatusChange}
          />
        )}

        {isEditing && canManage ? (
          <EditJobForm 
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

          {isOneWorldJob && (
            <section className="rounded-xl border border-orange-200 bg-orange-50/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-black uppercase tracking-wider text-orange-800">One World Booking</p>
                  {job.oneWorldBooking?.meta?.simulation && (
                    <p className="mt-1 text-xs font-semibold text-orange-700">
                      Local simulation saved · {job.oneWorldBooking.BookingReference}
                      {job.oneWorldBooking.OwcNumber ? ` · OWC ${job.oneWorldBooking.OwcNumber}` : ''}
                    </p>
                  )}
                  {bookingSimulation && (
                    <p className="mt-1 text-xs font-semibold text-orange-700">
                      Local simulation saved · {bookingSimulation.BookingReference}
                    </p>
                  )}
                </div>
                {!job.oneWorldBooking && !bookingSimulation && (
                  <button
                    onClick={() => setShowBookingConfirmation(true)}
                    className="rounded-lg border border-orange-300 bg-white px-3 py-2 text-xs font-bold text-orange-800 transition-colors hover:bg-orange-100"
                  >
                    Book Shipment (mock)
                  </button>
                )}
              </div>

              {showBookingConfirmation && (
                <div className="mt-3 rounded-lg border border-amber-200 bg-white p-3">
                  <p className="text-xs leading-relaxed text-slate-700">
                    This is a local simulation only. It will save a mock record to the Firebase Emulator and will not contact One World or create a shipment. Live booking is disabled until the API schema and carrier service ID are verified.
                  </p>
                  <div className="mt-3 flex justify-end gap-2">
                    <button
                      onClick={() => setShowBookingConfirmation(false)}
                      disabled={bookingSimulationLoading}
                      className="rounded-lg px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={handleBookingSimulation}
                      disabled={bookingSimulationLoading}
                      className="rounded-lg bg-orange-600 px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-orange-700 disabled:opacity-50"
                    >
                      {bookingSimulationLoading ? 'Saving simulation…' : 'Confirm simulation'}
                    </button>
                  </div>
                </div>
              )}

              {bookingSimulationError && (
                <p role="alert" className="mt-2 text-xs font-semibold text-red-700">{bookingSimulationError}</p>
              )}
            </section>
          )}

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

          {/* Financials */}
          <div className="bg-gradient-to-br from-slate-900 to-slate-800 rounded-2xl p-4 text-white">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-3">Financials</p>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <p className="text-[10px] text-slate-400 mb-1">Cx Price</p>
                <p className="text-base font-black text-white">${(job.customerPrice || 0).toFixed(2)}</p>
              </div>
              <div>
                <p className="text-[10px] text-slate-400 mb-1">Cost</p>
                <p className="text-base font-black text-slate-300">${(job.carrierCost || 0).toFixed(2)}</p>
              </div>
              <div>
                <p className="text-[10px] text-slate-400 mb-1">Profit</p>
                <p className={`text-base font-black ${Number(job.profit || (Number(job.customerPrice || 0) - Number(job.carrierCost || 0)) || 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                  ${Number(job.profit || (Number(job.customerPrice || 0) - Number(job.carrierCost || 0)) || 0).toFixed(2)}
                </p>
              </div>
            </div>
          </div>

          {/* Details Grid */}
          <div className="grid grid-cols-2 gap-3">
            {[
              { label: 'Platform',        value: job.platform,        icon: Package },
              { label: 'Carrier',         value: job.carrier,         icon: Truck },
              { label: 'Booking Ref.',    value: job.bookingReference, icon: FileText },
              { label: 'OWC Number',      value: job.owcNumber,        icon: FileText },
              { label: 'Tracking No.',    value: job.trackingNumber,  icon: MapPin },
              { label: 'Assigned To',     value: job.assignedTo,      icon: User },
              { label: 'Shipper Contact', value: job.shipperContact,  icon: Phone },
            ].map(({ label, value, icon: Icon }) => value ? (
              <div key={label} className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                <div className="flex items-center gap-1.5 mb-1">
                  <Icon size={10} className="text-slate-400" />
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">{label}</p>
                </div>
                <p className="text-sm font-bold text-slate-800">{value}</p>
              </div>
            ) : null)}
          </div>

          {/* Links */}
          {(job.portalLink || job.trackingLink) && (
            <div className="flex gap-2">
              {job.portalLink && (
                <a href={job.portalLink} target="_blank" rel="noreferrer"
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs font-bold rounded-xl hover:bg-indigo-100 transition-all">
                  <ExternalLink size={13} /> Open Portal
                </a>
              )}
              {job.trackingLink && (
                <a href={job.trackingLink} target="_blank" rel="noreferrer"
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold rounded-xl hover:bg-emerald-100 transition-all">
                  <Navigation size={13} /> Track Shipment
                </a>
              )}
            </div>
          )}

          {/* Notes */}
          {job.notes && (
            <div className="bg-amber-50 border border-amber-100 rounded-xl p-4">
              <p className="text-[10px] font-bold text-amber-600 uppercase mb-1 flex items-center gap-1"><FileText size={10} /> Notes</p>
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

// ── Main Page ────────────────────────────────────────────────────────────────
export default function FreightJobs() {
  const { user } = useAuth();
  const { role, isAdmin, isITAdmin } = useRole();
  const canManageJobs = isAdmin || isITAdmin;

  const [searchParams] = useSearchParams();
  const [jobs, setJobs]               = useState<FreightJob[]>([]);
  const [loading, setLoading]         = useState(true);
  const [search, setSearch]           = useState('');
  const [filterStatus, setFilterStatus] = useState<JobStatus | 'all'>('all');
  const [filterPlatform, setFilterPlatform] = useState<string>('all');
  const [filterAgent, setFilterAgent] = useState<string>('all');
  const [showNew, setShowNew]         = useState(false);
  const [selectedJob, setSelectedJob] = useState<FreightJob | null>(null);
  const [currentTime]                 = useState(() => Date.now());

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

  // ── Load ALL jobs — every authenticated user sees the full company view ──────
  useEffect(() => {
    if (!user) return;
    // Fetching up to 5000 jobs without orderBy to avoid string/timestamp segregation issues in Firestore.
    // The client-side sort below will properly order them by date regardless of type.
    const q = query(collection(db, 'freight_jobs'), limit(5000));

    const unsub = onSnapshot(q, snap => {
      const fetched = snap.docs.map(d => ({ id: d.id, ...d.data() } as FreightJob));
      // Sort: imported jobs (string createdAt) vs new jobs (Firestore Timestamp)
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
    }, (err) => {
      console.error('freight_jobs load error:', err);
      setLoading(false);
    });
    return unsub;
  }, [user?.uid]);

  // ── Live agents list from Firestore 'agents' collection ────────────────────
  // Seeded with 4 default agents; new agents added via ADD AGENT appear here
  // automatically and show up in the Sales Rep dropdown immediately.
  const [usersList, setUsersList] = useState<{uid: string, name: string}[]>([
    { uid: 'carwyn', name: 'Carwyn' },
    { uid: 'aldo',   name: 'Aldo'   },
    { uid: 'kristy', name: 'Kristy' },
    { uid: 'sam',    name: 'Sam'    },
  ]);

  useEffect(() => {
    // Default agents that must always exist
    const DEFAULTS = [
      { id: 'carwyn', name: 'Carwyn' },
      { id: 'aldo',   name: 'Aldo'   },
      { id: 'kristy', name: 'Kristy' },
      { id: 'sam',    name: 'Sam'    },
    ];

    // Subscribe to agents collection — updates Sales Rep dropdown in real-time
    const unsub = onSnapshot(collection(db, 'agents'), async (snap) => {
      const existingIds = new Set(snap.docs.map(d => d.id));

      // Always ensure the 4 core agents exist (merge so we don't overwrite extras)
      const missing = DEFAULTS.filter(a => !existingIds.has(a.id));
      if (missing.length > 0) {
        const batch = writeBatch(db);
        missing.forEach(a => {
          batch.set(doc(collection(db, 'agents'), a.id), { id: a.id, name: a.name }, { merge: true });
        });
        await batch.commit().catch(() => {});
        // snapshot will re-fire automatically after write — no need to setUsersList here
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


  // ── Create job ─────────────────────────────────────────────────────────────
  const handleCreate = async (data: Partial<FreightJob>) => {
    const jobRefVal = data.jobRef?.trim() || generateRef();
    const cxPrice = typeof data.customerPrice === 'number' ? data.customerPrice : (parseFloat(String(data.customerPrice || '0')) || 0);
    const carrCost = typeof data.carrierCost === 'number' ? data.carrierCost : (parseFloat(String(data.carrierCost || '0')) || 0);
    const profit = cxPrice - carrCost;

    const jobData: any = {
      jobRef: jobRefVal,
      platform: data.platform || 'Loadshift',
      shipper: data.shipper?.trim() || '',
      shipperContact: data.shipperContact?.trim() || '',
      carrier: data.carrier?.trim() || 'TBD',
      carrierContact: data.carrierContact?.trim() || '',
      pickupAddress: data.pickupAddress?.trim() || '',
      pickupDate: data.pickupDate || '',
      deliveryAddress: data.deliveryAddress?.trim() || '',
      deliveryDate: data.deliveryDate || '',
      etaDate: data.etaDate || '',
      bookedDate: data.bookedDate || new Date().toISOString().split('T')[0],
      goodsDescription: data.goodsDescription?.trim() || '',
      weight: data.weight?.trim() || '',
      status: data.status || 'pending',
      assignedTo: data.assignedTo || user?.displayName || user?.email?.split('@')[0] || 'Unassigned',
      assignedToId: data.assignedToId || user?.uid || '',
      notes: data.notes?.trim() || '',
      customerPrice: cxPrice,
      carrierCost: carrCost,
      profit: profit,
      trackingNumber: data.trackingNumber?.trim() || '',
      trackingLink: data.trackingLink?.trim() || '',
      portalLink: data.portalLink?.trim() || '',
      userId: user?.uid || 'company',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    // 1. Direct write to freight_jobs
    const newDocRef = await addDoc(collection(db, 'freight_jobs'), jobData);
    console.log('[FreightJobs] Successfully created job in Firestore with ID:', newDocRef.id);
    toast.success(`Job ${jobRefVal} booked successfully!`);

    // 2. Activity log in background
    try {
      await addDoc(collection(db, 'activity_log'), {
        userId: user?.uid || '',
        userEmail: user?.email || '',
        userName: user?.displayName || user?.email?.split('@')[0] || 'Unknown',
        type: 'job_created',
        description: `Booked job ${jobRefVal} — ${jobData.carrier}`,
        meta: { jobId: newDocRef.id, jobRef: jobRefVal },
        timestamp: serverTimestamp(),
      });
    } catch (actErr) {
      console.warn('[FreightJobs] Activity log non-fatal warning:', actErr);
    }

    // Notify Slack
    try {
      if (user) {
        const idToken = await user.getIdToken();
        await fetch(`${getBackendUrl()}/api/slack/notify-event`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${idToken}` },
          body: JSON.stringify({
            eventType: 'new_job',
            data: {
              jobRef: jobRefVal,
              shipper: jobData.shipper,
              carrier: jobData.carrier,
              origin: jobData.pickupAddress,
              destination: jobData.deliveryAddress,
              assignedTo: user.displayName || user.email?.split('@')[0] || 'Unknown',
            }
          })
        });
      }
    } catch (err) {
      console.error('Slack notification failed:', err);
    }
  };

  // ── Update status (All team members have access to update status) ───────────
  const handleStatusChange = async (id: string, newStatus: JobStatus) => {
    try {
      // Instant optimistic update across all components
      setSelectedJob(prev => prev?.id === id ? { ...prev, status: newStatus } : prev);
      setJobs(prev => prev.map(j => j.id === id ? { ...j, status: newStatus } : j));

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

  // ── Update job details ─────────────────────────────────────────────────────
  const handleJobUpdate = async (id: string, data: Partial<FreightJob>) => {
    if (!canManageJobs) {
      toast.error('Only administrators have permission to edit job details');
      throw new Error('Only administrators have permission to edit job details');
    }
    const parsed = jobSchema.partial().safeParse(data);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || 'Validation error';
      toast.error(msg);
      throw new Error(msg);
    }

    // Prevent Zod partial() from injecting default values for fields not provided
    const updatePayload: Record<string, any> = {};
    for (const [key, val] of Object.entries(parsed.data)) {
      if (key in data && val !== undefined) {
        updatePayload[key] = val;
      }
    }

    // Strip any undefined values to avoid Firestore updateDoc crashes
    const cleanPayload = JSON.parse(JSON.stringify(updatePayload));

    // Update with timeout protection so save button never hangs
    const updatePromise = updateDoc(doc(db, 'freight_jobs', id), {
      ...cleanPayload,
      updatedAt: serverTimestamp(),
    });

    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Save timed out. Please check your internet connection.')), 8000)
    );

    await Promise.race([updatePromise, timeoutPromise]);

    const job = jobs.find(j => j.id === id);
    logActivity('job_updated', `Job ${job?.jobRef || id} details updated`).catch(() => {});
    toast.success(`Job ${job?.jobRef || ''} updated successfully`);
    setSelectedJob(prev => prev?.id === id ? { ...prev, ...cleanPayload } : prev);
  };

  const handleToggleDateColor = (id: string, field: 'pickupDateColor' | 'etaDateColor', currentColor?: string | null) => {
    if (!canManageJobs) return;
    let nextColor: string | null = 'red';
    if (currentColor === 'red') nextColor = 'green';
    else if (currentColor === 'green') nextColor = null;
    else nextColor = 'red';
    
    // Pass it cleanly without null error by merging it carefully.
    // Ensure the data satisfies our schema
    handleJobUpdate(id, { [field]: nextColor });
  };

  const handleDeleteJob = async (id: string) => {
    if (!canManageJobs) {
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

  // ── Accessible Jobs (Admin sees all, sales reps only see their assigned jobs) ──
  const accessibleJobs = useMemo(() => {
    if (isAdmin) return jobs;
    return jobs.filter(j => isJobAssignedToUser(j, user));
  }, [jobs, isAdmin, user]);

  // ── Filter & Unique Lists ──────────────────────────────────────────────────
  const uniqueAgents = Array.from(new Set(accessibleJobs.map(j => j.assignedTo?.trim() || 'Unassigned'))).filter(Boolean).sort();
  const uniquePlatforms = Array.from(new Set(accessibleJobs.map(j => j.platform?.trim() || 'Other'))).filter(Boolean).sort();

  let filtered = accessibleJobs.filter(j => {
    const matchStatus = filterStatus === 'all' || j.status === filterStatus;
    const matchPlatform = filterPlatform === 'all' || (j.platform?.trim() || 'Other') === filterPlatform;
    const matchAgent = !isAdmin || filterAgent === 'all' || (j.assignedTo?.trim() || 'Unassigned') === filterAgent;
    
    const s = search.toLowerCase().trim();
    const safeStr = (v: any) => (v === null || v === undefined ? '' : String(v)).toLowerCase();
    const matchSearch = !s || [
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
      j.notes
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

  // ── Stats ──────────────────────────────────────────────────────────────────
  const stats = {
    total:      accessibleJobs.length,
    pending:    accessibleJobs.filter(j => j.status === 'pending').length,
    inTransit:  accessibleJobs.filter(j => j.status === 'in_transit').length,
    delivered:  accessibleJobs.filter(j => j.status === 'delivered').length,
    profit:     filtered.reduce((acc, j) => acc + (Number(j.profit) || (Number(j.customerPrice || 0) - Number(j.carrierCost || 0)) || 0), 0),
  };

  const isAdminView = role === 'admin' || role === 'team_lead';

  return (
    <div className="min-h-screen bg-slate-50/50 p-6 space-y-6 pb-20">

      {/* ── Page Header ────────────────────────────────────────────────── */}
      <div className="flex items-start justify-between">
        <div>
          <nav className="flex items-center gap-1 text-[11px] font-bold text-slate-400 uppercase tracking-widest mb-2">
            <span>Hume Freight</span>
            <ChevronRight size={10} />
            <span className="text-orange-500">{isAdmin ? 'All Jobs' : 'My Jobs'}</span>
          </nav>
          <h1 className="text-[28px] font-black text-slate-900 tracking-tight leading-none">{isAdmin ? 'All Jobs' : 'My Jobs'}</h1>
          <p className="text-slate-500 text-[13px] mt-1.5 font-medium">
            {loading ? 'Loading…' : isAdmin ? `${jobs.length} jobs across all platforms` : `${accessibleJobs.length} jobs assigned to you`}
          </p>
        </div>
        <button
          onClick={() => setShowNew(true)}
          className="flex items-center gap-2 px-4 py-2.5 bg-orange-500 hover:bg-orange-600 text-white font-bold text-sm rounded-xl transition-all shadow-md shadow-orange-500/25 active:scale-95"
        >
          <Plus size={16} /> Book New Job
        </button>
      </div>

      {/* ── Stats Row ──────────────────────────────────────────────────── */}
      {!loading && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            {/* Profit card — dark, wide */}
            <div className="lg:col-span-1 bg-gradient-to-br from-slate-900 to-slate-800 rounded-2xl p-5 flex items-center gap-4 shadow-lg text-white border border-slate-700">
              <div className="w-11 h-11 rounded-xl bg-emerald-500/20 flex items-center justify-center flex-shrink-0">
                <Zap size={20} className="text-emerald-400" />
              </div>
              <div>
                <p className="text-xl font-black leading-none">
                  ${stats.profit >= 0
                    ? stats.profit.toLocaleString(undefined, { maximumFractionDigits: 0 })
                    : `-${Math.abs(stats.profit).toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
                </p>
                <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mt-1">Profit (filtered)</p>
              </div>
            </div>
            <StatCard label="Total Jobs"  value={stats.total}      icon={Truck}        gradient="bg-gradient-to-br from-slate-600 to-slate-800" />
            <StatCard label="Pending"     value={stats.pending}    icon={Clock}        gradient="bg-gradient-to-br from-amber-500 to-orange-600" />
            <StatCard label="In Transit"  value={stats.inTransit}  icon={Zap}          gradient="bg-gradient-to-br from-violet-500 to-indigo-600" />
            <StatCard label="Delivered"   value={stats.delivered}  icon={CheckCircle2} gradient="bg-gradient-to-br from-emerald-500 to-green-600" />
          </div>

          {/* ── Filters ──────────────────────────────────────────────── */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3 shadow-sm flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={search} onChange={e => setSearch(e.target.value)}
                  placeholder="Search by job no., carrier, sales rep, platform…"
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
                  {uniquePlatforms.map(p => <option key={p} value={p}>{p}</option>)}
                </select>

                {isAdmin && (
                  <select
                    value={filterAgent}
                    onChange={e => setFilterAgent(e.target.value)}
                    className="px-3 py-2.5 border border-slate-200 rounded-xl text-[13px] font-semibold bg-slate-50 text-slate-600 focus:outline-none focus:ring-2 focus:ring-orange-500/20 focus:border-orange-400 cursor-pointer outline-none"
                  >
                    <option value="all">All Agents</option>
                    {uniqueAgents.map(a => <option key={a} value={a}>{a}</option>)}
                  </select>
                )}
              </div>
            </div>

            <div className="flex gap-1.5 flex-wrap">
              {(['all', 'pending', 'booked', 'in_transit', 'delivered', 'escalated', 'cancelled'] as const).map(s => {
                const count = s === 'all' ? accessibleJobs.length : accessibleJobs.filter(j => j.status === s).length;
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

      {/* ── Table ──────────────────────────────────────────────────────── */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm">
          <div className="flex items-center justify-center gap-3 text-slate-400">
            <Loader2 size={22} className="animate-spin" />
            <span className="text-sm font-semibold">Loading jobs…</span>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <div className="w-16 h-16 bg-orange-50 rounded-full flex items-center justify-center mb-4 border-4 border-white shadow">
                <Truck size={28} className="text-orange-400" />
              </div>
              <h3 className="text-base font-bold text-slate-800 mb-1">No jobs found</h3>
              <p className="text-sm text-slate-400 max-w-sm">
                {search || filterStatus !== 'all' ? 'Try adjusting your search or filters.' : 'Book your first freight job to get started.'}
              </p>
              {!search && filterStatus === 'all' && (
                <button onClick={() => setShowNew(true)} className="mt-5 flex items-center gap-2 px-5 py-2.5 bg-orange-500 text-white text-sm font-bold rounded-xl hover:bg-orange-600 transition-all shadow-md shadow-orange-500/20 active:scale-95">
                  <Plus size={15} /> Book First Job
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px] border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/80">
                    {['Platform', 'Job No.', 'Sales', 'Booked', 'Pickup', 'ETA', 'Carrier', 'Tracking', 'Status', 'Cx Price', 'Cost', 'Actions'].map(h => (
                      <th key={h} className="text-left px-4 py-3 text-[10px] font-black text-slate-400 uppercase tracking-widest whitespace-nowrap first:rounded-none">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((job, i) => {
                    const isUrgent = job.etaDate && new Date(job.etaDate).getTime() < currentTime + 86400000 && job.status !== 'delivered';
                    const isOverdue = job.etaDate && new Date(job.etaDate).getTime() < currentTime && job.status !== 'delivered';
                    
                    const isUrgentPickup = job.pickupDate && new Date(job.pickupDate).getTime() < currentTime + 86400000 && (job.status === 'pending' || job.status === 'booked');
                    const isOverduePickup = job.pickupDate && new Date(job.pickupDate).getTime() < currentTime && (job.status === 'pending' || job.status === 'booked');

                    return (
                      <tr
                        key={job.id}
                        className={`cursor-pointer transition-colors duration-100 border-b border-slate-100/80 hover:bg-orange-50/30 ${i % 2 === 0 ? 'bg-white' : 'bg-slate-50/30'}`}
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
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleDateColor(job.id, 'pickupDateColor', job.pickupDateColor);
                              }}
                              className={`inline-flex px-2 py-0.5 rounded text-[11px] font-bold border cursor-pointer select-none transition-colors ${
                              job.pickupDateColor === 'red' ? 'bg-red-50 text-red-700 border-red-200' :
                              job.pickupDateColor === 'green' ? 'bg-green-50 text-green-700 border-green-200' :
                              isOverduePickup ? 'bg-red-50 text-red-700 border-red-200' :
                              isUrgentPickup  ? 'bg-amber-50 text-amber-700 border-amber-200' :
                                                'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                            }`}>
                              {new Date(job.pickupDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                            </span>
                          ) : '—'}
                        </td>
                        {/* ETA */}
                        <td className="px-4 py-3 whitespace-nowrap">
                          {job.etaDate ? (
                            <span 
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleDateColor(job.id, 'etaDateColor', job.etaDateColor);
                              }}
                              className={`inline-flex px-2 py-0.5 rounded text-[11px] font-bold border cursor-pointer select-none transition-colors ${
                              job.etaDateColor === 'red' ? 'bg-red-50 text-red-700 border-red-200' :
                              job.etaDateColor === 'green' ? 'bg-green-50 text-green-700 border-green-200' :
                              isOverdue ? 'bg-red-50 text-red-700 border-red-200' :
                              isUrgent  ? 'bg-amber-50 text-amber-700 border-amber-200' :
                                          'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                            }`}>
                              {new Date(job.etaDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                            </span>
                          ) : '—'}
                        </td>
                        {/* Carrier */}
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="inline-flex px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wide bg-slate-100 text-slate-600 border border-slate-200">
                            {job.carrier || '—'}
                          </span>
                        </td>
                        {/* Tracking */}
                        <td className="px-4 py-3 whitespace-nowrap font-mono text-[11px] text-slate-400">
                          {job.trackingNumber && job.trackingNumber.trim() ? job.trackingNumber : '—'}
                        </td>
                        {/* Status */}
                        <td className="px-4 py-3 whitespace-nowrap" onClick={e => e.stopPropagation()}>
                          <StatusSelect
                            status={job.status}
                            onChange={(newStatus) => handleStatusChange(job.id, newStatus)}
                          />
                        </td>
                        {/* Cx Price */}
                        <td className="px-4 py-3 whitespace-nowrap font-bold text-slate-900">
                          ${(job.customerPrice || 0).toFixed(2)}
                        </td>
                        {/* Cost */}
                        <td className="px-4 py-3 whitespace-nowrap font-semibold text-slate-500">
                          ${(job.carrierCost || 0).toFixed(2)}
                        </td>
                        {/* Actions */}
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={(e) => {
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
                              <a href={job.portalLink} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}
                                className="p-1.5 rounded-lg bg-slate-100 text-slate-600 hover:bg-indigo-50 hover:text-indigo-600 transition-colors" title="Open Portal">
                                <ExternalLink size={13} />
                              </a>
                            ) : null}
                            {job.trackingLink && job.trackingLink.startsWith('http') ? (
                              <a href={job.trackingLink} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}
                                className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-100 transition-colors" title="Track Shipment">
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
                  Showing <span className="font-bold text-slate-600">{filtered.length}</span> of <span className="font-bold text-slate-600">{jobs.length}</span> jobs
                </p>
                {isAdminView && (
                  <p className="text-[11px] text-slate-400 font-medium">
                    Company-wide view · All platforms
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      {selectedJob && (
        <JobDrawer
          job={selectedJob}
          onClose={() => setSelectedJob(null)}
          onStatusChange={handleStatusChange}
          onUpdate={handleJobUpdate}
          onDelete={handleDeleteJob}
          usersList={usersList}
        />
      )}
      {showNew && <NewJobModal onClose={() => setShowNew(false)} onSave={handleCreate} usersList={usersList} />}
    </div>
  );
}
