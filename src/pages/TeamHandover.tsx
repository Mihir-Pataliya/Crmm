import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowDownLeft, ArrowUpRight, CheckCircle2, Clock3, LoaderCircle,
  MessageSquareText, Pencil, Send, Trash2, Users, Workflow, X
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { collection, db, limit, onSnapshot, query, where } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { CANONICAL_TEAM_MEMBERS, useRole } from '../contexts/RoleContext';
import { TEAM_CONFIG } from '../config/teamConfig';
import { toast } from '../lib/toast';
import {
  createTeamHandover,
  deleteTeamHandover,
  updateTeamHandoverDescription,
  updateTeamHandoverStatus
} from '../services/teamHandover';
import type { HandoverStatus, TeamHandover } from '../services/teamHandover';

interface Employee {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
}

type HandoverTab = 'received' | 'sent';

const STATUS_OPTIONS: HandoverStatus[] = ['New', 'In Progress', 'Completed'];
const STATUS_STYLE: Record<HandoverStatus, string> = {
  New: 'bg-blue-50 text-blue-700 ring-blue-200',
  'In Progress': 'bg-amber-50 text-amber-800 ring-amber-200',
  Completed: 'bg-emerald-50 text-emerald-700 ring-emerald-200'
};

function employeeName(data: Record<string, unknown>, email: string): string {
  const candidates = [data.name, data.displayName, data.fullName];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  const configName = email ? TEAM_CONFIG[email.toLowerCase()]?.name : '';
  return configName || email.split('@')[0] || 'Employee';
}

function normalizeStatus(value: unknown): string {
  if (typeof value !== 'string') return 'active';
  const trimmed = value.trim().toLowerCase();
  return trimmed || 'active';
}

function isActiveEmployeeStatus(status: string): boolean {
  return status !== 'inactive' && status !== 'suspended' && status !== 'disabled';
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Just now';
  return date.toLocaleString('en-AU', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit'
  });
}

export default function TeamHandover() {
  const { user } = useAuth();
  const { teamMembers } = useRole();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab: HandoverTab = searchParams.get('tab') === 'sent' ? 'sent' : 'received';
  const [firestoreEmployees, setFirestoreEmployees] = useState<Employee[]>([]);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
  const [description, setDescription] = useState('');
  const [received, setReceived] = useState<TeamHandover[]>([]);
  const [sent, setSent] = useState<TeamHandover[]>([]);
  const [loadingEmployees, setLoadingEmployees] = useState(true);
  const [loadingReceived, setLoadingReceived] = useState(true);
  const [loadingSent, setLoadingSent] = useState(true);
  const [transferring, setTransferring] = useState(false);
  const [updatingId, setUpdatingId] = useState('');
  const [editingHandover, setEditingHandover] = useState<TeamHandover | null>(null);
  const [editDescription, setEditDescription] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingId, setDeletingId] = useState('');
  const [employeeError, setEmployeeError] = useState('');
  const [handoverError, setHandoverError] = useState('');
  const highlightedId = searchParams.get('workId') || '';

  useEffect(() => {
    if (!user?.uid) return;
    const unsubscribe = onSnapshot(
      query(collection(db, 'users'), limit(200)),
      (snapshot) => {
        const loaded = snapshot.docs.map((document) => {
          const data = document.data() as Record<string, unknown>;
          const email = typeof data.email === 'string' ? data.email.trim() : '';
          return {
            id: document.id,
            name: employeeName(data, email),
            email,
            role: typeof data.role === 'string' ? data.role : '',
            status: normalizeStatus(data.status)
          };
        });
        setFirestoreEmployees(loaded);
        setLoadingEmployees(false);
        setEmployeeError('');
      },
      (error) => {
        console.error('[Team Handover] Failed to load employees:', error);
        setEmployeeError('Could not sync live directory; showing team roster.');
        setLoadingEmployees(false);
      }
    );
    return unsubscribe;
  }, [user?.uid]);

  const currentUid = user?.uid || '';
  const currentEmail = (user?.email || '').trim().toLowerCase();

  const employees = useMemo(() => {
    const byKey = new Map<string, Employee>();
    const addEmployee = (emp: Employee) => {
      const key = emp.email ? emp.email.toLowerCase() : emp.id;
      byKey.set(key, emp);
    };

    for (const member of CANONICAL_TEAM_MEMBERS) {
      addEmployee({
        id: member.uid,
        name: member.name || member.email.split('@')[0] || 'Employee',
        email: member.email || '',
        role: member.role || '',
        status: normalizeStatus(member.status)
      });
    }

    for (const member of teamMembers || []) {
      addEmployee({
        id: member.uid,
        name: employeeName(member as unknown as Record<string, unknown>, member.email || ''),
        email: member.email || '',
        role: member.role || '',
        status: normalizeStatus(member.status)
      });
    }

    for (const member of firestoreEmployees) {
      addEmployee(member);
    }

    return Array.from(byKey.values())
      .filter((employee) => {
        if (currentUid && employee.id === currentUid) return false;
        if (currentEmail && employee.email.toLowerCase() === currentEmail) return false;
        return isActiveEmployeeStatus(employee.status);
      })
      .sort((left, right) => left.name.localeCompare(right.name));
  }, [firestoreEmployees, teamMembers, currentUid, currentEmail]);

  useEffect(() => {
    if (!user?.uid) return;
    const unsubscribe = onSnapshot(
      query(collection(db, 'team_handovers'), where('recipientId', '==', user.uid), limit(200)),
      (snapshot) => {
        setReceived(snapshot.docs.map((document) => ({
          id: document.id,
          ...document.data()
        } as TeamHandover)).sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || ''))));
        setLoadingReceived(false);
        setHandoverError('');
      },
      (error) => {
        console.error('[Team Handover] Failed to load received work:', error);
        setHandoverError('Could not load handover records. Check your connection and permissions.');
        setLoadingReceived(false);
      }
    );
    return unsubscribe;
  }, [user?.uid]);

  useEffect(() => {
    if (!user?.uid) return;
    const unsubscribe = onSnapshot(
      query(collection(db, 'team_handovers'), where('senderId', '==', user.uid), limit(200)),
      (snapshot) => {
        setSent(snapshot.docs.map((document) => ({
          id: document.id,
          ...document.data()
        } as TeamHandover)).sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || ''))));
        setLoadingSent(false);
        setHandoverError('');
      },
      (error) => {
        console.error('[Team Handover] Failed to load sent work:', error);
        setHandoverError('Could not load handover records. Check your connection and permissions.');
        setLoadingSent(false);
      }
    );
    return unsubscribe;
  }, [user?.uid]);

  const selectedEmployee = employees.find((employee) => employee.id === selectedEmployeeId);
  const activeItems = activeTab === 'received' ? received : sent;
  const loading = activeTab === 'received' ? loadingReceived : loadingSent;
  const counts = useMemo(() => ({
    received: received.filter((item) => item.status !== 'Completed').length,
    sent: sent.length
  }), [received, sent]);

  function chooseTab(tab: HandoverTab) {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('tab', tab);
      return next;
    }, { replace: true });
  }

  async function handleTransfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user?.uid || !selectedEmployee) {
      toast.error('Select an employee to receive this work.');
      return;
    }
    if (!description.trim()) {
      toast.error('Enter a description of the work to transfer.');
      return;
    }
    setTransferring(true);
    try {
      await createTeamHandover({
        senderId: user.uid,
        senderName: user.displayName || user.email?.split('@')[0] || 'CRM employee',
        senderEmail: user.email || '',
        recipientId: selectedEmployee.id,
        recipientName: selectedEmployee.name,
        recipientEmail: selectedEmployee.email,
        description
      });
      setDescription('');
      setSelectedEmployeeId('');
      toast.success(`Work transferred to ${selectedEmployee.name}.`);
    } catch (error) {
      console.error('[Team Handover] Failed to transfer work:', error);
      toast.error(error instanceof Error ? error.message : 'Could not transfer work. Please try again.');
    } finally {
      setTransferring(false);
    }
  }

  async function handleStatusChange(id: string, status: HandoverStatus) {
    setUpdatingId(id);
    try {
      await updateTeamHandoverStatus(id, status);
      toast.success(`Work marked ${status.toLowerCase()}.`);
    } catch (error) {
      console.error('[Team Handover] Failed to update status:', error);
      toast.error('Could not update work status. Please try again.');
    } finally {
      setUpdatingId('');
    }
  }

  function openEdit(item: TeamHandover) {
    setEditingHandover(item);
    setEditDescription(item.description);
  }

  async function handleEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingHandover) return;
    setSavingEdit(true);
    try {
      await updateTeamHandoverDescription(editingHandover.id, editDescription);
      setEditingHandover(null);
      toast.success('Handover updated.');
    } catch (error) {
      console.error('[Team Handover] Failed to update handover:', error);
      toast.error(error instanceof Error ? error.message : 'Could not update handover. Please try again.');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDelete(item: TeamHandover) {
    if (!window.confirm('Delete this handover? This action cannot be undone.')) return;
    setDeletingId(item.id);
    try {
      await deleteTeamHandover(item.id);
      toast.success('Handover deleted.');
    } catch (error) {
      console.error('[Team Handover] Failed to delete handover:', error);
      toast.error(error instanceof Error ? error.message : 'Could not delete handover. Please try again.');
    } finally {
      setDeletingId('');
    }
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 p-4 pb-10 sm:p-6 lg:p-8">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700">
            <Workflow size={14} /> TEAM WORKFLOW
          </div>
          <h1 className="text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">Team Handover</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            Pass work to a teammate and keep progress visible from assignment through completion.
          </p>
        </div>
        <div className="flex gap-3">
          <StatCard label="Received to do" value={counts.received} icon={ArrowDownLeft} />
          <StatCard label="Sent" value={counts.sent} icon={ArrowUpRight} />
        </div>
      </header>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-5 py-4 sm:px-6">
          <div className="flex items-start gap-3">
            <span className="rounded-xl bg-indigo-50 p-2.5 text-indigo-700"><Send size={19} /></span>
            <div>
              <h2 className="font-black text-slate-900">Transfer work</h2>
              <p className="mt-0.5 text-sm text-slate-500">Choose an active employee and describe what needs to be done.</p>
            </div>
          </div>
        </div>
        <form onSubmit={handleTransfer} className="grid gap-3 p-4 sm:grid-cols-[minmax(200px,0.8fr)_minmax(0,2fr)_auto] sm:items-start sm:gap-4 sm:px-6 sm:py-5">
          <label className="block text-xs font-bold text-slate-600">
            Assign to <span className="text-rose-500">*</span>
            <select
              value={selectedEmployeeId}
              onChange={(event) => setSelectedEmployeeId(event.target.value)}
              disabled={employees.length === 0}
              required
              className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-50"
            >
              <option value="">
                {Boolean(user?.uid) && loadingEmployees && employees.length === 0
                  ? 'Loading employees…'
                  : employees.length
                    ? 'Select an employee'
                    : 'No active employees found'}
              </option>
              {employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}{employee.email ? ` · ${employee.email}` : ''}
                </option>
              ))}
            </select>
            {selectedEmployee && <span className="mt-1 block text-xs font-normal text-slate-500">{selectedEmployee.role.replace(/_/g, ' ')}</span>}
          </label>

          <label className="block text-xs font-bold text-slate-600">
            Work description <span className="text-rose-500">*</span>
            <input
              type="text"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              required
              maxLength={2000}
              placeholder="What needs to be done? Add task details..."
              className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 px-3 text-sm font-medium text-slate-800 outline-none transition placeholder:font-normal placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
          </label>

          <button
            type="submit"
            disabled={transferring || employees.length === 0 || !description.trim()}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 text-sm font-black text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 sm:mt-[1.625rem]"
          >
            {transferring ? <LoaderCircle size={17} className="animate-spin" /> : <Send size={16} />}
            Transfer Work
          </button>
          {employeeError && <p role="alert" className="text-sm text-rose-600 sm:col-span-3">{employeeError}</p>}
        </form>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:px-6">
          <div>
            <h2 className="font-black text-slate-900">Work activity</h2>
            <p className="mt-0.5 text-sm text-slate-500">Track work received from or sent to your team.</p>
          </div>
          <div className="flex w-full rounded-xl bg-slate-100 p-1 sm:w-auto">
            <TabButton active={activeTab === 'received'} onClick={() => chooseTab('received')} icon={ArrowDownLeft} count={received.length}>
              Received Work
            </TabButton>
            <TabButton active={activeTab === 'sent'} onClick={() => chooseTab('sent')} icon={ArrowUpRight} count={sent.length}>
              Sent Work
            </TabButton>
          </div>
        </div>

        {handoverError && <p role="alert" className="m-5 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{handoverError}</p>}

        <div className="divide-y divide-slate-100">
          {loading ? (
            <div className="flex items-center justify-center gap-2 p-12 text-sm font-semibold text-slate-500">
              <LoaderCircle size={18} className="animate-spin" /> Loading {activeTab} work…
            </div>
          ) : activeItems.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-14 text-center">
              <span className="rounded-2xl bg-slate-100 p-4 text-slate-400">
                {activeTab === 'received' ? <MessageSquareText size={25} /> : <Users size={25} />}
              </span>
              <h3 className="mt-4 font-black text-slate-800">No {activeTab} work yet</h3>
              <p className="mt-1 max-w-sm text-sm text-slate-500">
                {activeTab === 'received'
                  ? 'When a teammate assigns work to you, it will appear here with an in-app notification.'
                  : 'Work you transfer to teammates will appear here so you can follow its progress.'}
              </p>
            </div>
          ) : activeItems.map((item) => (
            <article
              key={item.id}
              id={`handover-${item.id}`}
              className={`p-5 transition-colors sm:px-6 ${highlightedId === item.id ? 'bg-indigo-50/60' : 'hover:bg-slate-50/70'}`}
            >
              <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={item.status} />
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
                      <Clock3 size={13} /> {formatDate(item.createdAt)}
                    </span>
                    {highlightedId === item.id && <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-black uppercase text-indigo-700">New handover</span>}
                  </div>
                  <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-slate-800">{item.description}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                    {activeTab === 'received' ? (
                      <span>From <strong className="font-bold text-slate-700">{item.senderName}</strong>{item.senderEmail ? ` · ${item.senderEmail}` : ''}</span>
                    ) : (
                      <span>To <strong className="font-bold text-slate-700">{item.recipientName}</strong>{item.recipientEmail ? ` · ${item.recipientEmail}` : ''}</span>
                    )}
                    <span>Updated {formatDate(item.updatedAt || item.createdAt)}</span>
                  </div>
                </div>
                {activeTab === 'received' ? (
                  <label className="flex shrink-0 items-center gap-2 text-xs font-bold text-slate-600">
                    Status
                    <select
                      value={item.status}
                      disabled={updatingId === item.id}
                      onChange={(event) => void handleStatusChange(item.id, event.target.value as HandoverStatus)}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-800 outline-none focus:border-indigo-400 disabled:opacity-60"
                    >
                      {STATUS_OPTIONS.map((status) => <option key={status} value={status}>{status}</option>)}
                    </select>
                    {updatingId === item.id && <LoaderCircle size={15} className="animate-spin text-indigo-600" />}
                  </label>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={item.status} />
                    <button
                      type="button"
                      aria-label={`Edit handover to ${item.recipientName}`}
                      onClick={() => openEdit(item)}
                      disabled={deletingId === item.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Pencil size={13} /> Edit
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete handover to ${item.recipientName}`}
                      onClick={() => void handleDelete(item)}
                      disabled={deletingId === item.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
                    >
                      {deletingId === item.id ? <LoaderCircle size={13} className="animate-spin" /> : <Trash2 size={13} />}
                      Delete
                    </button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>

      {editingHandover && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-handover-title"
            className="my-auto w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl sm:p-6"
          >
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <h2 id="edit-handover-title" className="text-lg font-black text-slate-900">Edit handover</h2>
                <p className="mt-1 text-sm text-slate-500">Assigned to {editingHandover.recipientName}</p>
              </div>
              <button
                type="button"
                aria-label="Close edit handover"
                onClick={() => setEditingHandover(null)}
                disabled={savingEdit}
                className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleEdit} className="space-y-4">
              <label className="block text-sm font-bold text-slate-700">
                Work description <span className="text-rose-500">*</span>
                <textarea
                  autoFocus
                  value={editDescription}
                  onChange={(event) => setEditDescription(event.target.value)}
                  required
                  maxLength={2000}
                  rows={5}
                  className="mt-1.5 w-full resize-y rounded-xl border border-slate-300 px-3 py-3 text-sm font-medium outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
                <span className="mt-1 block text-right text-xs font-normal text-slate-400">{editDescription.length}/2000</span>
              </label>
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setEditingHandover(null)}
                  disabled={savingEdit}
                  className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit || !editDescription.trim()}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingEdit && <LoaderCircle size={15} className="animate-spin" />}
                  Save changes
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, icon: Icon }: { label: string; value: number; icon: LucideIcon }) {
  return (
    <div className="flex min-w-[120px] items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
      <span className="rounded-lg bg-slate-100 p-2 text-slate-600"><Icon size={16} /></span>
      <div>
        <p className="text-lg font-black leading-5 text-slate-900">{value}</p>
        <p className="mt-0.5 text-[10px] font-bold text-slate-500">{label}</p>
      </div>
    </div>
  );
}

function TabButton({
  active, onClick, icon: Icon, count, children
}: {
  active: boolean;
  onClick: () => void;
  icon: LucideIcon;
  count: number;
  children: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-black transition sm:flex-none sm:text-sm ${active ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
    >
      <Icon size={15} />
      {children}
      <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${active ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-200 text-slate-600'}`}>{count}</span>
    </button>
  );
}

function StatusBadge({ status }: { status: HandoverStatus }) {
  const Icon = status === 'Completed' ? CheckCircle2 : status === 'In Progress' ? Clock3 : MessageSquareText;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-black ring-1 ring-inset ${STATUS_STYLE[status]}`}>
      <Icon size={13} /> {status}
    </span>
  );
}
