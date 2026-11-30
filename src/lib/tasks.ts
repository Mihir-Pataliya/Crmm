// ── Follow-up tasks ──────────────────────────────────────────────────────────
// HubSpot-style tasks: "follow up with X" attached to a contact, company,
// deal or call log, with a due date, reminders, snooze and completion.
// Firestore: `tasks` (read/write: any signed-in user — see firestore.rules).

import {
  db, collection, addDoc, doc, updateDoc, deleteDoc,
} from './firebase';

export type TaskLinkedType = 'contact' | 'company' | 'deal' | 'call';
export type TaskStatus = 'open' | 'done';
export type TaskPriority = 'low' | 'normal' | 'high';

export interface FollowUpTask {
  id: string;
  title: string;
  dueAt: string; // ISO
  status: TaskStatus;
  priority: TaskPriority;
  linkedType?: TaskLinkedType;
  linkedId?: string;
  linkedName?: string;
  notes?: string;
  userId: string; // owner
  createdByName?: string;
  createdAt: string;
  completedAt?: string;
}

export interface NewTaskInput {
  title: string;
  dueAt: string;
  priority?: TaskPriority;
  linkedType?: TaskLinkedType;
  linkedId?: string;
  linkedName?: string;
  notes?: string;
  userId: string;
  createdByName?: string;
}

export async function createTask(input: NewTaskInput): Promise<string> {
  const payload: Record<string, unknown> = {
    title: input.title.trim(),
    dueAt: input.dueAt,
    status: 'open',
    priority: input.priority || 'normal',
    userId: input.userId,
    createdAt: new Date().toISOString(),
  };
  if (input.linkedType) payload.linkedType = input.linkedType;
  if (input.linkedId) payload.linkedId = input.linkedId;
  if (input.linkedName) payload.linkedName = input.linkedName;
  if (input.notes?.trim()) payload.notes = input.notes.trim();
  if (input.createdByName) payload.createdByName = input.createdByName;
  const ref = await addDoc(collection(db, 'tasks'), payload);
  return ref.id;
}

export async function completeTask(id: string): Promise<void> {
  await updateDoc(doc(db, 'tasks', id), {
    status: 'done',
    completedAt: new Date().toISOString(),
  });
}

export async function reopenTask(id: string): Promise<void> {
  await updateDoc(doc(db, 'tasks', id), {
    status: 'open',
    completedAt: '',
  });
}

export async function snoozeTask(id: string, currentDueAt: string, days: number): Promise<string> {
  const base = Math.max(new Date(currentDueAt).getTime() || 0, Date.now());
  const next = new Date(base + days * 24 * 60 * 60 * 1000).toISOString();
  await updateDoc(doc(db, 'tasks', id), { dueAt: next });
  return next;
}

export async function deleteTask(id: string): Promise<void> {
  await deleteDoc(doc(db, 'tasks', id));
}

export type DueBucket = 'overdue' | 'today' | 'upcoming' | 'done';

export function dueBucket(task: FollowUpTask, nowMs: number): DueBucket {
  if (task.status === 'done') return 'done';
  const due = new Date(task.dueAt).getTime();
  if (isNaN(due)) return 'upcoming';
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const endOfToday = new Date(startOfToday.getTime() + 24 * 60 * 60 * 1000);
  if (due < startOfToday.getTime()) return 'overdue';
  if (due < endOfToday.getTime()) return 'today';
  return 'upcoming';
}

export function formatDue(task: FollowUpTask): string {
  const due = new Date(task.dueAt);
  if (isNaN(due.getTime())) return '';
  const now = Date.now();
  const bucket = dueBucket(task, now);
  const time = due.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
  if (bucket === 'overdue') {
    const days = Math.floor((now - due.getTime()) / (24 * 60 * 60 * 1000));
    if (days < 1) return 'Overdue — was due today';
    return `Overdue by ${days}d`;
  }
  if (bucket === 'today') return `Today ${time}`;
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (due.toDateString() === tomorrow.toDateString()) return `Tomorrow ${time}`;
  return due.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
}

// Creates in-app notifications (bell) for follow-ups due today or overdue.
// Guarded to fire at most once per task per day. Never throws.
export async function notifyDueTasks(tasks: FollowUpTask[], userId: string): Promise<void> {
  const today = new Date().toDateString();
  try {
    for (const t of tasks) {
      if (!t?.id || t.status !== 'open' || t.userId !== userId) continue;
      const bucket = dueBucket(t, Date.now());
      if (bucket !== 'overdue' && bucket !== 'today') continue;
      const key = `task_notified_${t.id}_${today}`;
      if (localStorage.getItem(key)) continue;
      localStorage.setItem(key, '1');
      await addDoc(collection(db, 'notifications'), {
        userId,
        title: bucket === 'overdue' ? 'Follow-up overdue' : 'Follow-up due today',
        body: t.title + (t.linkedName ? ` — ${t.linkedName}` : ''),
        type: 'task_reminder',
        status: 'unread',
        timestamp: new Date().toISOString(),
        actionUrl: '/tasks',
      });
    }
  } catch (e) {
    console.warn('[tasks] notifyDueTasks skipped:', (e as any)?.message || e);
  }
}
