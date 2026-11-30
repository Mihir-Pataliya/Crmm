import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { ClipboardList, LayoutGrid, List } from 'lucide-react';
import { EmployeeTaskCard } from '../components/EmployeeTaskCard';
import { EmployeeTaskComments } from '../components/EmployeeTaskComments';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import {
  updateEmployeeTaskStatus,
  type EmployeeTask,
  type EmployeeTaskStatus
} from '../services/employeeTasks';
import { toast } from '../lib/toast';

const STATUSES: EmployeeTaskStatus[] = ['to_do', 'in_progress', 'in_review', 'completed'];
const STATUS_TITLES: Record<EmployeeTaskStatus, string> = {
  to_do: 'To Do',
  in_progress: 'In Progress',
  in_review: 'In Review',
  completed: 'Completed'
};

export default function MyTasks() {
  const { user } = useAuth();
  const [tasks, setTasks] = useState<EmployeeTask[]>([]);
  const [loadedUserId, setLoadedUserId] = useState('');
  const [now, setNow] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [view, setView] = useState<'board' | 'list'>('board');
  const [expandedTask, setExpandedTask] = useState('');

  useEffect(() => {
    const initialTimer = window.setTimeout(() => setNow(Date.now()), 0);
    const interval = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (!user?.uid) return;
    const tasksQuery = query(
      collection(db, 'tasks'),
      where('taskType', '==', 'employee'),
      where('assignedToId', '==', user.uid)
    );
    return onSnapshot(tasksQuery, (snapshot) => {
      setTasks(snapshot.docs.map((document) => ({
        id: document.id,
        ...document.data()
      } as EmployeeTask)));
      setLoadedUserId(user.uid);
      setLoading(false);
      setError('');
    }, (snapshotError) => {
      console.error('[My Tasks] Failed to load assigned tasks:', snapshotError);
      setError('Could not load your tasks. Check your connection and account permissions.');
      setLoadedUserId(user.uid);
      setLoading(false);
    });
  }, [user?.uid]);

  const sortedTasks = useMemo(
    () => loadedUserId === user?.uid
      ? [...tasks].sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime())
      : [],
    [tasks, loadedUserId, user?.uid]
  );

  async function changeStatus(task: EmployeeTask, status: EmployeeTaskStatus) {
    try {
      await updateEmployeeTaskStatus(task.id, status);
      toast.success(status === 'in_review' ? 'Task submitted for review.' : 'Task moved to In Progress.');
    } catch (statusError) {
      toast.error(statusError instanceof Error ? statusError.message : 'Could not update task status.');
    }
  }

  function renderTask(task: EmployeeTask, compact = false) {
    const actions = (
      <>
        {task.status === 'to_do' && (
          <button type="button" onClick={() => void changeStatus(task, 'in_progress')} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white">
            Start task
          </button>
        )}
        {task.status === 'in_progress' && (
          <button type="button" onClick={() => void changeStatus(task, 'in_review')} className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-bold text-white">
            Submit for review
          </button>
        )}
        {task.status === 'in_review' && (
          <span className="rounded-lg bg-violet-50 px-3 py-1.5 text-xs font-bold text-violet-700">Waiting for admin review</span>
        )}
        {task.status === 'completed' && (
          <span className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700">Approved</span>
        )}
        <button type="button" onClick={() => setExpandedTask(expandedTask === task.id ? '' : task.id)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700">
          {expandedTask === task.id ? 'Hide updates' : 'Updates'}
        </button>
      </>
    );
    return (
      <EmployeeTaskCard key={task.id} task={task} compact={compact} now={now} actions={actions}>
        {expandedTask === task.id && <EmployeeTaskComments taskId={task.id} />}
      </EmployeeTaskCard>
    );
  }

  return (
    <main className="mx-auto w-full max-w-[1300px] space-y-5 p-4 sm:p-6">
      <header>
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-indigo-600">Employee Portal</p>
        <h1 className="mt-1 text-2xl font-black text-slate-900 sm:text-3xl">My Tasks</h1>
        <p className="mt-1 text-sm text-slate-500">Your assigned work, progress updates, and deadlines.</p>
      </header>

      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-black text-slate-900"><ClipboardList size={16} /> Assigned to me</h2>
          <div className="flex rounded-lg border border-slate-200 p-1">
            <button type="button" onClick={() => setView('board')} aria-pressed={view === 'board'} className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-bold ${view === 'board' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500'}`}><LayoutGrid size={13} /> Board</button>
            <button type="button" onClick={() => setView('list')} aria-pressed={view === 'list'} className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-bold ${view === 'list' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500'}`}><List size={13} /> List</button>
          </div>
        </div>
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {loading || loadedUserId !== user?.uid ? <p className="py-8 text-center text-sm text-slate-500">Loading your tasks…</p> : sortedTasks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">You have no assigned tasks right now.</div>
        ) : view === 'board' ? (
          <div className="grid gap-4 xl:grid-cols-4">
            {STATUSES.map((status) => {
              const statusTasks = sortedTasks.filter((task) => task.status === status);
              return (
                <section key={status} className="min-w-0 rounded-xl bg-slate-50 p-3">
                  <h3 className="mb-3 flex items-center justify-between text-xs font-black uppercase tracking-wide text-slate-600">
                    {STATUS_TITLES[status]}
                    <span className="rounded-full bg-white px-2 py-0.5">{statusTasks.length}</span>
                  </h3>
                  <div className="space-y-3">{statusTasks.map((task) => renderTask(task, true))}</div>
                </section>
              );
            })}
          </div>
        ) : (
          <div className="space-y-3">{sortedTasks.map((task) => renderTask(task))}</div>
        )}
      </section>
    </main>
  );
}
