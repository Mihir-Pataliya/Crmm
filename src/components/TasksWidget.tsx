// ── TasksWidget ─────────────────────────────────────────────────────────────
// Dashboard follow-up summary: overdue + due-today counts and the next few
// items, with one-click complete. Also fires the daily in-app reminders
// (bell notifications) for my due / overdue follow-ups on dashboard load.

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, Check, ChevronRight, AlertTriangle } from 'lucide-react';
import { db, collection, query, where, onSnapshot } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useNotifications } from '../contexts/NotificationContext';
import {
  type FollowUpTask,
  completeTask, dueBucket, formatDue, notifyDueTasks,
} from '../lib/tasks';
import { toast } from '../lib/toast';

export default function TasksWidget() {
  const { user } = useAuth();
  const { playSuccess } = useNotifications();
  const navigate = useNavigate();
  const [tasks, setTasks] = useState<FollowUpTask[]>([]);

  useEffect(() => {
    if (!user?.uid) return;
    const q = query(collection(db, 'tasks'), where('userId', '==', user.uid));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as FollowUpTask));
      list.sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
      setTasks(list);
    }, (err) => console.warn('[TasksWidget] load error:', err));
    return unsub;
  }, [user?.uid]);

  useEffect(() => {
    if (!user?.uid || tasks.length === 0) return;
    notifyDueTasks(tasks, user.uid);
  }, [tasks, user?.uid]);

  const now = Date.now();
  const open = tasks.filter(t => t.status === 'open');
  const overdue = open.filter(t => dueBucket(t, now) === 'overdue');
  const dueToday = open.filter(t => dueBucket(t, now) === 'today');
  const shown = open.slice(0, 4);

  return (
    <div className="apple-card fade-up" style={{ padding: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <div style={{ width: 32, height: 32, borderRadius: 9, background: '#eef2ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <CalendarClock size={16} color="#4f46e5" />
          </div>
          <h3 style={{ fontSize: 14.5, fontWeight: 800, color: '#0f172a', margin: 0 }}>Follow-ups</h3>
        </div>
        <button
          onClick={() => navigate('/tasks')}
          style={{ display: 'flex', alignItems: 'center', gap: 2, background: 'transparent', border: 'none', fontSize: 12, fontWeight: 700, color: '#4f46e5', cursor: 'pointer', padding: 0 }}
        >
          View all <ChevronRight size={13} />
        </button>
      </div>

      <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
        <div style={{ flex: 1, background: overdue.length > 0 ? '#fef2f2' : '#f8fafc', border: '1px solid ' + (overdue.length > 0 ? '#fecaca' : '#e2e8f0'), borderRadius: 12, padding: '10px 12px' }}>
          <p style={{ fontSize: 20, fontWeight: 800, color: overdue.length > 0 ? '#dc2626' : '#0f172a', margin: 0, lineHeight: 1.1 }}>{overdue.length}</p>
          <p style={{ fontSize: 11, fontWeight: 700, color: '#64748b', margin: '2px 0 0', display: 'flex', alignItems: 'center', gap: 4 }}>
            {overdue.length > 0 && <AlertTriangle size={10} color="#dc2626" />} Overdue
          </p>
        </div>
        <div style={{ flex: 1, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '10px 12px' }}>
          <p style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', margin: 0, lineHeight: 1.1 }}>{dueToday.length}</p>
          <p style={{ fontSize: 11, fontWeight: 700, color: '#64748b', margin: '2px 0 0' }}>Due today</p>
        </div>
        <div style={{ flex: 1, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '10px 12px' }}>
          <p style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', margin: 0, lineHeight: 1.1 }}>{open.length}</p>
          <p style={{ fontSize: 11, fontWeight: 700, color: '#64748b', margin: '2px 0 0' }}>Open total</p>
        </div>
      </div>

      {shown.length === 0 ? (
        <p style={{ fontSize: 12.5, color: '#94a3b8', fontWeight: 500, margin: 0, padding: '6px 0 2px' }}>
          No follow-ups pending — you're all caught up.
        </p>
      ) : (
        <div>
          {shown.map(t => {
            const bucket = dueBucket(t, now);
            return (
              <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '7px 0', borderTop: '1px solid #f1f5f9' }}>
                <button
                  onClick={async () => {
                    try { await completeTask(t.id); toast.success('Follow-up done'); playSuccess(); }
                    catch { toast.error('Could not update.'); }
                  }}
                  style={{ width: 20, height: 20, borderRadius: 6, border: '1.5px solid #cbd5e1', background: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, padding: 0 }}
                  title="Mark done"
                >
                  <Check size={12} color="transparent" />
                </button>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ fontSize: 13, fontWeight: 700, color: '#0f172a', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {t.title}
                  </p>
                  <p style={{ fontSize: 11.5, fontWeight: 600, margin: '1px 0 0', color: bucket === 'overdue' ? '#dc2626' : bucket === 'today' ? '#d97706' : '#94a3b8' }}>
                    {formatDue(t)}{t.linkedName ? ` · ${t.linkedName}` : ''}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
