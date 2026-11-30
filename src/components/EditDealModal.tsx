import { useState, useEffect, useContext } from 'react';
import { X, Archive, ArchiveRestore, Trash2, CalendarClock } from 'lucide-react';
import toast from 'react-hot-toast';
import { db, doc, updateDoc, deleteDoc, collection, query, where, onSnapshot } from '../lib/firebase';
import { DEAL_PIPELINES, DEAL_LABELS, DEFAULT_PIPELINE_ID, type Deal } from '../types/crm';
import { ErrorContext } from '../contexts/ErrorContextTypes';
import { Logger } from '../lib/logger';
import { logActivity } from '../lib/activityTracker';
import FollowUpModal from './FollowUpModal';
import { dueBucket, formatDue, type FollowUpTask } from '../lib/tasks';

interface EditDealModalProps {
  deal: Deal;
  onClose: () => void;
}

const FREIGHT_TYPES = ['General Freight', 'Heavy Haulage', 'Interstate Delivery', 'Air Freight', 'Sea Freight'];
const CURRENCIES = ['AUD', 'USD'];

const labelStyle: React.CSSProperties = {
  display: 'block', fontSize: 12, fontWeight: 800, color: '#475569', marginBottom: 5,
};

const inputStyle: React.CSSProperties = {
  width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 10,
  fontSize: 13, fontWeight: 500, color: '#0f172a', outline: 'none', background: '#fff',
};

export default function EditDealModal({ deal, onClose }: EditDealModalProps) {
  const { addError } = useContext(ErrorContext);
  const [pipelineId, setPipelineId] = useState(deal.pipelineId || DEFAULT_PIPELINE_ID);
  const pipeline = DEAL_PIPELINES.find((p) => p.id === pipelineId) || DEAL_PIPELINES[0];
  const isFreight = pipelineId === 'freight';

  const [formData, setFormData] = useState({
    name: deal.name || '',
    amount: deal.amount != null ? String(deal.amount) : '',
    currency: deal.currency || 'AUD',
    companyName: deal.companyName || '',
    contactName: deal.contactName || '',
    contactPhone: deal.contactPhone || '',
    contactEmail: deal.contactEmail || '',
    closeDate: deal.closeDate || '',
    nextActivityDate: deal.nextActivityDate || '',
    origin: deal.origin || '',
    destination: deal.destination || '',
    freightType: deal.freightType || FREIGHT_TYPES[0],
    stage: deal.stage || pipeline.stages[0],
    ownerName: deal.ownerName || '',
    notes: deal.notes || '',
  });
  const [labels, setLabels] = useState<string[]>(deal.labels || []);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [dealTasks, setDealTasks] = useState<FollowUpTask[]>([]);
  const [showFollowUp, setShowFollowUp] = useState(false);

  // Follow-ups linked to this deal
  useEffect(() => {
    if (!deal.id) return;
    const unsub = onSnapshot(
      query(collection(db, 'tasks'), where('linkedId', '==', deal.id)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as FollowUpTask));
        list.sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
        setDealTasks(list);
      },
      () => {}
    );
    return unsub;
  }, [deal.id]);

  // Keep stage valid when the pipeline changes
  useEffect(() => {
    const stages = (DEAL_PIPELINES.find((p) => p.id === pipelineId) || DEAL_PIPELINES[0]).stages;
    setFormData((prev) => (stages.includes(prev.stage) ? prev : { ...prev, stage: stages[0] }));
  }, [pipelineId]);

  // Escape closes the modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toggleLabel = (label: string) => {
    setLabels((prev) => prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label]);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const buildUpdateData = (): Record<string, unknown> => {
    const ownerName = formData.ownerName.trim() || 'Sales Rep';
    const data: Record<string, unknown> = {
      name: formData.name.trim(),
      amount: Number(formData.amount),
      currency: formData.currency,
      stage: formData.stage,
      pipelineId,
      closeDate: formData.closeDate,
      ownerName,
      ownerAvatar: ownerName.charAt(0).toUpperCase(),
      labels,
      companyName: formData.companyName.trim(),
      contactName: formData.contactName.trim(),
      contactPhone: formData.contactPhone.trim(),
      contactEmail: formData.contactEmail.trim(),
      nextActivityDate: formData.nextActivityDate,
      notes: formData.notes.trim(),
      updatedAt: new Date().toISOString(),
    };
    if (isFreight) {
      data.origin = formData.origin.trim();
      data.destination = formData.destination.trim();
      data.freightType = formData.freightType;
    } else {
      // Clear stale freight fields when leaving the freight pipeline
      data.origin = '';
      data.destination = '';
      data.freightType = '';
    }
    return data;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim() || !formData.amount || Number(formData.amount) <= 0 || !formData.closeDate) {
      toast.error('Please fill in title, a valid value, and expected close date');
      return;
    }
    setIsSubmitting(true);
    try {
      await updateDoc(doc(db, 'deals', deal.id), buildUpdateData());
      logActivity('deal_updated', `Updated deal: ${formData.name.trim()} (${formData.amount})`);
      Logger.info('Deal updated', { id: deal.id, name: formData.name });
      toast.success('Deal updated');
      onClose();
    } catch (error) {
      const err = error as { message?: string; code?: string };
      const message = err?.message || 'Failed to update deal';
      Logger.error('Deal update failed', { error: message });
      addError({ message, code: err?.code, severity: 'error', action: 'retry' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleArchiveToggle = async () => {
    try {
      if (deal.archived) {
        await updateDoc(doc(db, 'deals', deal.id), { archived: false });
        toast.success('Deal restored');
      } else {
        await updateDoc(doc(db, 'deals', deal.id), { archived: true, archivedAt: new Date().toISOString() });
        toast.success('Deal archived');
      }
      logActivity('deal_updated', `${deal.archived ? 'Restored' : 'Archived'} deal: ${deal.name}`);
      onClose();
    } catch (error) {
      console.error('Error archiving deal:', error);
      toast.error(deal.archived ? 'Could not restore deal' : 'Could not archive deal');
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(`Delete "${deal.name}" permanently? This cannot be undone.`)) return;
    setIsDeleting(true);
    try {
      await deleteDoc(doc(db, 'deals', deal.id));
      logActivity('deal_updated', `Deleted deal: ${deal.name}`);
      toast.success('Deal deleted');
      onClose();
    } catch (error) {
      console.error('Error deleting deal:', error);
      toast.error('Could not delete deal');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/30 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50/50 flex-shrink-0">
          <h2 className="text-lg font-bold text-gray-900">Edit deal</h2>
          <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-100 transition-colors">
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto custom-scrollbar">
          <div className="p-6 grid md:grid-cols-2 gap-6">
            {/* Left column — deal */}
            <div className="flex flex-col gap-4">
              <div>
                <label style={labelStyle}>Title *</label>
                <input required name="name" value={formData.name} onChange={handleChange}
                  style={inputStyle} placeholder={isFreight ? 'e.g. Acme Corp Sydney Run' : 'e.g. Website redesign'} />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label style={labelStyle}>Value *</label>
                  <input required type="number" min="0" step="any" name="amount" value={formData.amount}
                    onChange={handleChange} style={inputStyle} placeholder="2500" />
                </div>
                <div>
                  <label style={labelStyle}>Currency</label>
                  <select name="currency" value={formData.currency} onChange={handleChange} style={inputStyle}>
                    {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              </div>

              <div>
                <label style={labelStyle}>Pipeline</label>
                <select name="pipeline" value={pipelineId}
                  onChange={(e) => setPipelineId(e.target.value)} style={inputStyle}>
                  {DEAL_PIPELINES.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>

              <div>
                <label style={labelStyle}>Pipeline stage</label>
                <div className="flex flex-wrap gap-1.5">
                  {pipeline.stages.map((s, i) => (
                    <button key={s} type="button" onClick={() => setFormData({ ...formData, stage: s })}
                      title={s}
                      style={{
                        padding: '6px 10px', borderRadius: 8, fontSize: 11, fontWeight: 800,
                        border: formData.stage === s ? '1.5px solid #f97316' : '1px solid #e2e8f0',
                        background: formData.stage === s ? 'rgba(249,115,22,0.1)' : '#fff',
                        color: formData.stage === s ? '#c2410c' : '#64748b',
                        cursor: 'pointer',
                      }}>
                      {i + 1}. {s}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label style={labelStyle}>Labels</label>
                <div className="flex flex-wrap gap-1.5">
                  {DEAL_LABELS.map((l) => (
                    <button key={l} type="button" onClick={() => toggleLabel(l)}
                      style={{
                        padding: '5px 11px', borderRadius: 999, fontSize: 11, fontWeight: 800,
                        border: labels.includes(l) ? '1.5px solid #4f46e5' : '1px solid #e2e8f0',
                        background: labels.includes(l) ? 'rgba(79,70,229,0.1)' : '#fff',
                        color: labels.includes(l) ? '#4f46e5' : '#64748b',
                        cursor: 'pointer',
                      }}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label style={labelStyle}>Expected close *</label>
                  <input required type="date" name="closeDate" value={formData.closeDate}
                    onChange={handleChange} style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>Next activity</label>
                  <input type="date" name="nextActivityDate" value={formData.nextActivityDate}
                    onChange={handleChange} style={inputStyle} />
                </div>
              </div>

              <div>
                <label style={labelStyle}>Owner</label>
                <input name="ownerName" value={formData.ownerName} onChange={handleChange}
                  style={inputStyle} placeholder="Sales Rep" />
              </div>
            </div>

            {/* Right column — people + freight */}
            <div className="flex flex-col gap-4">
              <div>
                <label style={labelStyle}>Organization</label>
                <input name="companyName" value={formData.companyName} onChange={handleChange}
                  style={inputStyle} placeholder="e.g. Acme Corp" />
              </div>
              <div>
                <label style={labelStyle}>Contact person</label>
                <input name="contactName" value={formData.contactName} onChange={handleChange}
                  style={inputStyle} placeholder="e.g. Jane Smith" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label style={labelStyle}>Phone</label>
                  <input name="contactPhone" value={formData.contactPhone} onChange={handleChange}
                    style={inputStyle} placeholder="+61 ..." />
                </div>
                <div>
                  <label style={labelStyle}>Email</label>
                  <input type="email" name="contactEmail" value={formData.contactEmail} onChange={handleChange}
                    style={inputStyle} placeholder="jane@acme.com" />
                </div>
              </div>

              {isFreight && (
                <div className="flex flex-col gap-4 p-4 rounded-xl" style={{ background: '#f8fafc', border: '1px solid rgba(15,23,100,0.06)' }}>
                  <div className="text-xs font-extrabold text-slate-500 uppercase tracking-wide">Freight details</div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label style={labelStyle}>Origin *</label>
                      <input required={isFreight} name="origin" value={formData.origin} onChange={handleChange}
                        style={inputStyle} placeholder="e.g. Melbourne, VIC" />
                    </div>
                    <div>
                      <label style={labelStyle}>Destination *</label>
                      <input required={isFreight} name="destination" value={formData.destination} onChange={handleChange}
                        style={inputStyle} placeholder="e.g. Sydney, NSW" />
                    </div>
                  </div>
                  <div>
                    <label style={labelStyle}>Freight type</label>
                    <select name="freightType" value={formData.freightType} onChange={handleChange} style={inputStyle}>
                      {FREIGHT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label style={labelStyle}>Notes</label>
                <textarea name="notes" value={formData.notes} onChange={handleChange} rows={3}
                  style={{ ...inputStyle, resize: 'vertical' }} placeholder="Anything worth remembering about this deal..." />
              </div>
            </div>
          </div>

          {/* Follow-ups linked to this deal */}
          <div className="px-6 pb-4">
            <div className="rounded-xl p-4" style={{ background: '#f8fafc', border: '1px solid rgba(15,23,100,0.06)' }}>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <CalendarClock size={14} style={{ color: '#4f46e5' }} />
                  <span className="text-xs font-extrabold text-slate-700 uppercase tracking-wide">
                    Follow-ups ({dealTasks.filter(t => t.status === 'open').length} open)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowFollowUp(true)}
                  className="text-xs font-bold text-indigo-600 hover:text-indigo-800 hover:underline"
                >
                  + Add follow-up
                </button>
              </div>
              {dealTasks.length === 0 ? (
                <p className="text-xs text-slate-400 font-medium">No follow-ups yet for this deal.</p>
              ) : (
                <div className="space-y-1.5">
                  {dealTasks.slice(0, 4).map((t) => {
                    const bucket = dueBucket(t, Date.now());
                    return (
                      <div key={t.id} className="flex items-center justify-between gap-2 text-xs">
                        <span
                          className="font-semibold text-slate-700 truncate"
                          style={{ textDecoration: t.status === 'done' ? 'line-through' : 'none' }}
                        >
                          {t.title}
                        </span>
                        <span
                          className="font-bold flex-shrink-0"
                          style={{ color: bucket === 'overdue' ? '#dc2626' : bucket === 'today' ? '#d97706' : '#94a3b8' }}
                        >
                          {formatDue(t)}
                        </span>
                      </div>
                    );
                  })}
                  {dealTasks.length > 4 && (
                    <p className="text-[11px] text-slate-400 font-semibold">+{dealTasks.length - 4} more in Follow-ups tab</p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="px-6 py-4 border-t border-gray-100 flex items-center gap-2 flex-shrink-0 bg-white sticky bottom-0">
            <button type="button" onClick={handleDelete} disabled={isDeleting || isSubmitting}
              className="flex items-center gap-1.5 px-3 py-2 text-sm font-bold text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50">
              <Trash2 size={15} />
              {isDeleting ? 'Deleting...' : 'Delete'}
            </button>
            <button type="button" onClick={handleArchiveToggle} disabled={isSubmitting || isDeleting}
              className="flex items-center gap-1.5 px-3 py-2 text-sm font-bold text-gray-600 hover:bg-gray-100 rounded-lg transition-colors disabled:opacity-50">
              {deal.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
              {deal.archived ? 'Restore' : 'Archive'}
            </button>
            <div className="flex-1" />
            <button type="button" onClick={onClose}
              className="px-4 py-2 text-sm font-bold text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors">
              Cancel
            </button>
            <button type="submit" disabled={isSubmitting || isDeleting}
              className="bg-[var(--color-primary)] hover:bg-orange-700 text-white px-6 py-2 rounded-lg text-sm font-bold transition-all shadow-sm disabled:opacity-50">
              {isSubmitting ? 'Saving...' : 'Save changes'}
            </button>
          </div>
        </form>
      </div>
      {showFollowUp && (
        <FollowUpModal
          onClose={() => setShowFollowUp(false)}
          linkedType="deal"
          linkedId={deal.id}
          linkedName={deal.name}
        />
      )}
    </div>
  );
}
