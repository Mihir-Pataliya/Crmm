import type { ReactNode } from 'react';
import { CalendarDays, Clock3, UserRound } from 'lucide-react';
import type { EmployeeTask } from '../services/employeeTasks';

const STATUS_LABELS: Record<EmployeeTask['status'], string> = {
  to_do: 'To Do',
  in_progress: 'In Progress',
  in_review: 'In Review',
  completed: 'Completed'
};

const PRIORITY_STYLES: Record<EmployeeTask['priority'], string> = {
  low: 'bg-slate-100 text-slate-700',
  medium: 'bg-blue-100 text-blue-800',
  high: 'bg-orange-100 text-orange-800',
  urgent: 'bg-rose-100 text-rose-800'
};

const STATUS_STYLES: Record<EmployeeTask['status'], string> = {
  to_do: 'bg-slate-100 text-slate-700',
  in_progress: 'bg-blue-100 text-blue-800',
  in_review: 'bg-violet-100 text-violet-800',
  completed: 'bg-emerald-100 text-emerald-800'
};

export function EmployeeTaskCard({
  task,
  showAssignee = false,
  compact = false,
  now,
  actions,
  children
}: {
  task: EmployeeTask;
  showAssignee?: boolean;
  compact?: boolean;
  now: number;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const due = new Date(task.dueAt);
  const overdue = now > 0 && task.status !== 'completed' && Number.isFinite(due.getTime()) && due.getTime() < now;

  return (
    <article className={`min-w-0 rounded-xl border bg-white ${overdue ? 'border-rose-200' : 'border-slate-200'} ${compact ? 'p-3' : 'p-4'}`}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="break-words font-bold text-slate-900">{task.title}</h3>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-600">
            {task.description || 'No description provided.'}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5">
          <span className={`rounded-full px-2 py-1 text-[10px] font-bold uppercase ${PRIORITY_STYLES[task.priority]}`}>
            {task.priority}
          </span>
          <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${STATUS_STYLES[task.status]}`}>
            {STATUS_LABELS[task.status]}
          </span>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-500">
        {showAssignee && (
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <UserRound size={13} className="shrink-0" />
            <span className="break-words">{task.assignedToName}</span>
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <CalendarDays size={13} className="shrink-0" />
          {task.category}
        </span>
        <span className={`inline-flex items-center gap-1.5 ${overdue ? 'font-bold text-rose-700' : ''}`}>
          <Clock3 size={13} className="shrink-0" />
          {overdue ? 'Overdue · ' : 'Due '}
          {Number.isFinite(due.getTime()) ? due.toLocaleDateString() : 'No due date'}
        </span>
        <span>Assigned {new Date(task.assignedAt).toLocaleDateString()}</span>
      </div>
      {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
      {children}
    </article>
  );
}
