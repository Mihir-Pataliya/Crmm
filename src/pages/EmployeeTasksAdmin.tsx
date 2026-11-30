import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { BarChart3, ClipboardList, LayoutGrid, List, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { EmployeeTaskCard } from '../components/EmployeeTaskCard';
import { EmployeeTaskComments } from '../components/EmployeeTaskComments';
import { db } from '../lib/firebase';
import { toast } from '../lib/toast';
import {
  createEmployeeTask,
  deleteEmployeeTask,
  loadEmployeeTaskMembers,
  reviewEmployeeTask,
  updateEmployeeTask,
  type EmployeeTask,
  type EmployeeTaskInput,
  type EmployeeTaskMember,
  type EmployeeTaskPriority,
  type EmployeeTaskStatus
} from '../services/employeeTasks';

const STATUSES: EmployeeTaskStatus[] = ['to_do', 'in_progress', 'in_review', 'completed'];
const PRIORITIES: EmployeeTaskPriority[] = ['low', 'medium', 'high', 'urgent'];
const STATUS_TITLES: Record<EmployeeTaskStatus, string> = {
  to_do: 'To Do',
  in_progress: 'In Progress',
  in_review: 'In Review',
  completed: 'Completed'
};

type ViewMode = 'board' | 'list';
type DueFilter = 'any' | 'overdue' | 'today' | 'next7';
type EditorState = { task?: EmployeeTask } | null;

function asDateInput(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function isOverdue(task: EmployeeTask, now: number): boolean {
  return task.status !== 'completed' && new Date(task.dueAt).getTime() < now;
}

function todayRange() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return { start: start.getTime(), end: start.getTime() + 24 * 60 * 60 * 1000 };
}

function TaskEditor({
  task,
  employees,
  onClose,
  onSave
}: {
  task?: EmployeeTask;
  employees: EmployeeTaskMember[];
  onClose: () => void;
  onSave: (input: EmployeeTaskInput) => Promise<void>;
}) {
  const [title, setTitle] = useState(task?.title || '');
  const [description, setDescription] = useState(task?.description || '');
  const [priority, setPriority] = useState<EmployeeTaskPriority>(task?.priority || 'medium');
  const [category, setCategory] = useState(task?.category || 'General');
  const [dueDate, setDueDate] = useState(asDateInput(task?.dueAt));
  const [assignedToId, setAssignedToId] = useState(task?.assignedToId || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await onSave({
        title,
        description,
        priority,
        category,
        assignedToId,
        dueAt: dueDate ? new Date(`${dueDate}T23:59:00`).toISOString() : ''
      });
    } catch (saveError) {
      const message = saveError instanceof Error ? saveError.message : 'Could not save this task.';
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-slate-950/60 p-3 sm:items-center sm:p-5">
      <form onSubmit={submit} className="my-auto w-full max-w-2xl space-y-4 rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
        <div>
          <h2 className="text-xl font-black text-slate-900">{task ? 'Edit task' : 'Assign task'}</h2>
          <p className="mt-1 text-sm text-slate-500">Assign one employee to this task. Employees can submit their work for review.</p>
        </div>
        <label className="block text-sm font-semibold text-slate-700">
          Task title
          <input required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal" />
        </label>
        <label className="block text-sm font-semibold text-slate-700">
          Description
          <textarea maxLength={5000} rows={4} value={description} onChange={(event) => setDescription(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal" />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-semibold text-slate-700">
            Priority
            <select value={priority} onChange={(event) => setPriority(event.target.value as EmployeeTaskPriority)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5">
              {PRIORITIES.map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
            </select>
          </label>
          <label className="block text-sm font-semibold text-slate-700">
            Category
            <input required maxLength={100} value={category} onChange={(event) => setCategory(event.target.value)} placeholder="e.g. Operations" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal" />
          </label>
          <label className="block text-sm font-semibold text-slate-700">
            Due date
            <input required type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal" />
          </label>
          <label className="block text-sm font-semibold text-slate-700">
            Assign to employee
            <select required value={assignedToId} onChange={(event) => setAssignedToId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5">
              <option value="">Select employee</option>
              {employees.map((employee) => (
                <option key={employee.uid} value={employee.uid}>{employee.name}{employee.email ? ` · ${employee.email}` : ''}</option>
              ))}
            </select>
          </label>
        </div>
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
          <button type="button" onClick={onClose} disabled={saving} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700">Cancel</button>
          <button type="submit" disabled={saving || employees.length === 0} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
            {saving ? 'Saving…' : task ? 'Save changes' : 'Assign'}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function EmployeeTasksAdmin() {
  const [tasks, setTasks] = useState<EmployeeTask[]>([]);
  const [now, setNow] = useState(0);
  const [employees, setEmployees] = useState<EmployeeTaskMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [employeesLoading, setEmployeesLoading] = useState(true);
  const [error, setError] = useState('');
  const [view, setView] = useState<ViewMode>('board');
  const [editor, setEditor] = useState<EditorState>(null);
  const [expandedTask, setExpandedTask] = useState('');
  const [search, setSearch] = useState('');
  const [employeeFilter, setEmployeeFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dueFilter, setDueFilter] = useState<DueFilter>('any');

  useEffect(() => {
    const initialTimer = window.setTimeout(() => setNow(Date.now()), 0);
    const interval = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    const tasksQuery = query(collection(db, 'tasks'), where('taskType', '==', 'employee'));
    return onSnapshot(tasksQuery, (snapshot) => {
      setTasks(snapshot.docs.map((document) => ({
        id: document.id,
        ...document.data()
      } as EmployeeTask)));
      setLoading(false);
      setError('');
    }, (snapshotError) => {
      console.error('[Employee Tasks] Failed to load tasks:', snapshotError);
      setError('Could not load employee tasks. Check your account permissions and connection.');
      setLoading(false);
    });
  }, []);

  useEffect(() => {
    let active = true;
    loadEmployeeTaskMembers()
      .then((list) => { if (active) setEmployees(list); })
      .catch((loadError) => {
        console.error('[Employee Tasks] Failed to load employees:', loadError);
        if (active) toast.error(loadError instanceof Error ? loadError.message : 'Could not load employees.');
      })
      .finally(() => { if (active) setEmployeesLoading(false); });
    return () => { active = false; };
  }, []);

  const categories = useMemo(
    () => Array.from(new Set(tasks.map((task) => task.category).filter(Boolean))).sort(),
    [tasks]
  );

  const filteredTasks = useMemo(() => {
    const term = search.trim().toLowerCase();
    const { start, end } = todayRange();
    return tasks.filter((task) => {
      if (employeeFilter !== 'all' && task.assignedToId !== employeeFilter) return false;
      if (priorityFilter !== 'all' && task.priority !== priorityFilter) return false;
      if (categoryFilter !== 'all' && task.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && task.status !== statusFilter) return false;
      const due = new Date(task.dueAt).getTime();
      if (dueFilter === 'overdue' && (!now || !isOverdue(task, now))) return false;
      if (dueFilter === 'today' && !(due >= start && due < end)) return false;
      if (dueFilter === 'next7' && !(due >= now && due < now + 7 * 24 * 60 * 60 * 1000)) return false;
      if (term && ![task.title, task.description, task.category, task.assignedToName].some((value) => value?.toLowerCase().includes(term))) return false;
      return true;
    }).sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
  }, [tasks, employeeFilter, priorityFilter, categoryFilter, statusFilter, dueFilter, search, now]);

  const activeCount = tasks.filter((task) => task.status !== 'completed').length;
  const inProgressCount = tasks.filter((task) => task.status === 'in_progress').length;
  const reviewCount = tasks.filter((task) => task.status === 'in_review').length;
  const overdueCount = now ? tasks.filter((task) => isOverdue(task, now)).length : 0;
  const completedCount = tasks.filter((task) => task.status === 'completed').length;
  const completionPercent = tasks.length ? Math.round((completedCount / tasks.length) * 100) : 0;

  async function saveTask(input: EmployeeTaskInput) {
    if (editor?.task) await updateEmployeeTask(editor.task.id, input);
    else await createEmployeeTask(input);
    setEditor(null);
    toast.success(editor?.task ? 'Task updated.' : 'Task assigned.');
  }

  async function deleteTask(task: EmployeeTask) {
    if (!window.confirm(`Delete "${task.title}"? This also removes its progress comments.`)) return;
    try {
      await deleteEmployeeTask(task.id);
      toast.success('Task deleted.');
    } catch (deleteError) {
      toast.error(deleteError instanceof Error ? deleteError.message : 'Could not delete task.');
    }
  }

  async function reviewTask(task: EmployeeTask, decision: 'approve' | 'reject') {
    const comment = decision === 'reject'
      ? window.prompt('Explain what changes are needed before resubmission:')?.trim()
      : '';
    if (decision === 'reject' && !comment) return;
    try {
      await reviewEmployeeTask(task.id, decision, comment || '');
      toast.success(decision === 'approve' ? 'Task approved and completed.' : 'Task returned to In Progress.');
    } catch (reviewError) {
      toast.error(reviewError instanceof Error ? reviewError.message : 'Could not review task.');
    }
  }

  const filters = (
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-6">
      <label className="relative sm:col-span-2 xl:col-span-2">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title, description, employee…" className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-indigo-400" />
      </label>
      <select aria-label="Filter by employee" value={employeeFilter} onChange={(event) => setEmployeeFilter(event.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
        <option value="all">All employees</option>
        {employees.map((employee) => <option key={employee.uid} value={employee.uid}>{employee.name}</option>)}
      </select>
      <select aria-label="Filter by priority" value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
        <option value="all">All priorities</option>
        {PRIORITIES.map((priority) => <option key={priority} value={priority}>{priority}</option>)}
      </select>
      <select aria-label="Filter by category" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
        <option value="all">All categories</option>
        {categories.map((category) => <option key={category} value={category}>{category}</option>)}
      </select>
      <select aria-label="Filter by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
        <option value="all">All statuses</option>
        {STATUSES.map((status) => <option key={status} value={status}>{STATUS_TITLES[status]}</option>)}
      </select>
      <select aria-label="Filter by due date" value={dueFilter} onChange={(event) => setDueFilter(event.target.value as DueFilter)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm sm:col-span-2 xl:col-span-1">
        <option value="any">Any due date</option>
        <option value="overdue">Overdue</option>
        <option value="today">Due today</option>
        <option value="next7">Next 7 days</option>
      </select>
    </div>
  );

  function taskActions(task: EmployeeTask) {
    return (
      <>
        {task.status === 'in_review' && (
          <>
            <button type="button" onClick={() => void reviewTask(task, 'approve')} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white">Approve</button>
            <button type="button" onClick={() => void reviewTask(task, 'reject')} className="rounded-lg border border-amber-300 px-3 py-1.5 text-xs font-bold text-amber-800">Request changes</button>
          </>
        )}
        <button type="button" onClick={() => setExpandedTask(expandedTask === task.id ? '' : task.id)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700">
          {expandedTask === task.id ? 'Hide updates' : 'Updates'}
        </button>
        <button type="button" aria-label="Edit task" onClick={() => setEditor({ task })} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700"><Pencil size={12} /> Edit</button>
        <button type="button" aria-label="Delete task" onClick={() => void deleteTask(task)} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-700"><Trash2 size={12} /> Delete</button>
      </>
    );
  }

  function renderTask(task: EmployeeTask, compact = false) {
    return (
      <EmployeeTaskCard key={task.id} task={task} showAssignee compact={compact} now={now} actions={taskActions(task)}>
        {expandedTask === task.id && <EmployeeTaskComments taskId={task.id} />}
      </EmployeeTaskCard>
    );
  }

  return (
    <main className="mx-auto w-full max-w-[1500px] space-y-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-indigo-600">Admin Portal</p>
          <h1 className="mt-1 text-2xl font-black text-slate-900 sm:text-3xl">Employee Tasks</h1>
          <p className="mt-1 text-sm text-slate-500">Assign work, review progress, and monitor team workload.</p>
        </div>
        <button type="button" onClick={() => setEditor({})} disabled={employeesLoading || employees.length === 0} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50">
          <Plus size={16} /> Assign Task
        </button>
      </header>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[
          ['Total Active', activeCount, 'text-slate-900'],
          ['In Progress', inProgressCount, 'text-blue-700'],
          ['Pending Review', reviewCount, 'text-violet-700'],
          ['Overdue', overdueCount, overdueCount ? 'text-rose-700' : 'text-slate-900'],
          ['Completion', `${completionPercent}%`, 'text-emerald-700']
        ].map(([label, value, color]) => (
          <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p>
            <p className={`mt-2 text-2xl font-black ${color}`}>{value}</p>
          </div>
        ))}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-black text-slate-900"><BarChart3 size={16} /> Employee workload</h2>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {employees.map((employee) => {
            const assigned = tasks.filter((task) => task.assignedToId === employee.uid);
            const active = assigned.filter((task) => task.status !== 'completed').length;
            return (
              <button key={employee.uid} type="button" onClick={() => setEmployeeFilter(employee.uid)} className="min-w-40 rounded-lg border border-slate-200 px-3 py-2 text-left hover:border-indigo-300">
                <span className="block truncate text-xs font-bold text-slate-800">{employee.name}</span>
                <span className="mt-1 block text-[11px] text-slate-500">{assigned.length} tasks · {active} active</span>
              </button>
            );
          })}
          {employees.length === 0 && <p className="text-sm text-slate-500">{employeesLoading ? 'Loading employees…' : 'No active employees found.'}</p>}
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-black text-slate-900"><ClipboardList size={16} /> Task board</h2>
          <div className="flex rounded-lg border border-slate-200 p-1">
            <button type="button" onClick={() => setView('board')} aria-pressed={view === 'board'} className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-bold ${view === 'board' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500'}`}><LayoutGrid size={13} /> Board</button>
            <button type="button" onClick={() => setView('list')} aria-pressed={view === 'list'} className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-bold ${view === 'list' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500'}`}><List size={13} /> List</button>
          </div>
        </div>
        {filters}
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {loading ? <p className="py-8 text-center text-sm text-slate-500">Loading tasks…</p> : filteredTasks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">No tasks match these filters.</div>
        ) : view === 'board' ? (
          <div className="grid gap-4 xl:grid-cols-4">
            {STATUSES.map((status) => (
              <section key={status} className="min-w-0 rounded-xl bg-slate-50 p-3">
                <h3 className="mb-3 flex items-center justify-between text-xs font-black uppercase tracking-wide text-slate-600">
                  {STATUS_TITLES[status]}
                  <span className="rounded-full bg-white px-2 py-0.5">{filteredTasks.filter((task) => task.status === status).length}</span>
                </h3>
                <div className="space-y-3">
                  {filteredTasks.filter((task) => task.status === status).map((task) => renderTask(task, true))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="space-y-3">{filteredTasks.map((task) => renderTask(task))}</div>
        )}
      </section>

      {editor && (
        <TaskEditor
          key={editor.task?.id || 'new'}
          task={editor.task}
          employees={employees}
          onClose={() => setEditor(null)}
          onSave={saveTask}
        />
      )}
    </main>
  );
}
