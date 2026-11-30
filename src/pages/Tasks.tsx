// ── Tasks (follow-ups) ───────────────────────────────────────────────────────
// HubSpot-style follow-up list: what needs a call back, when, and for whom.
// Sections: Overdue / Due today / Upcoming / Completed. One-click complete,
// snooze +1 day, delete. "New follow-up" opens the shared FollowUpModal.
// Scope: mine by default; admins / team leads see everyone's.

import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CalendarClock, CheckCircle2, Circle, Plus, Trash2, Clock,
  AlarmClock, User, Building2, Handshake, PhoneCall, ChevronRight,
} from 'lucide-react';
import { db, collection, query, where, onSnapshot } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useNotifications } from '../contexts/NotificationContext';
import { useRole } from '../contexts/RoleContext';
import FollowUpModal from '../components/FollowUpModal';
import {
  type FollowUpTask,
  completeTask, reopenTask, snoozeTask, deleteTask,
  dueBucket, formatDue, notifyDueTasks,
} from '../lib/tasks';
import { toast } from '../lib/toast';

const BUCKET_ORDER: Array<{ key: 'overdue' | 'today' | 'upcoming' | 'done'; label: string; color: string }> = [
  { key: 'overdue', label: 'Overdue', color: '#dc2626' },
  { key: 'today', label: 'Due today', color: '#d97706' },
  { key: 'upcoming', label: 'Upcoming', color: '#0f172a' },
  { key: 'done', label: 'Completed', color: '#64748b' },
];

function LinkedIcon({ type }: { type?: string }) {
  if (type === 'company') return <Building2 size={12} />;
  if (type === 'deal') return <Handshake size={12} />;
  if (type === 'call') return <PhoneCall size={12} />;
  return <User size={12} />;
}

export default function Tasks() {
  const { user } = useAuth();
  const { playSuccess } = useNotifications();
  const { isAdmin, canSeeAllData, myTeamMemberIds } = useRole();
  const navigate = useNavigate();
  const [tasks, setTasks] = useState<FollowUpTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadedUserId, setLoadedUserId] = useState('');
  const [now, setNow] = useState(0);
  const [showNew, setShowNew] = useState(false);
  const seeAll = isAdmin || canSeeAllData;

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
    if (seeAll && isAdmin) {
      const unsub = onSnapshot(query(collection(db, 'tasks')), (snap) => {
        const list = snap.docs
          .filter((d: any) => d.data().taskType !== 'employee')
          .map((d: any) => ({ id: d.id, ...d.data() } as FollowUpTask));
        list.sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
        setTasks(list);
        setLoadedUserId(user.uid);
        setLoading(false);
      }, (err) => {
        console.error('[Tasks] load error:', err);
        setLoadedUserId(user.uid);
        setLoading(false);
      });
      return unsub;
    }

    const ownerIds = seeAll
      ? [...new Set([user.uid, ...myTeamMemberIds])]
      : [user.uid];
    const tasksByOwner = new Map<string, FollowUpTask[]>();
    const loadedOwners = new Set<string>();
    let active = true;
    const unsubscribers = ownerIds.map((ownerId) => onSnapshot(
      query(collection(db, 'tasks'), where('userId', '==', ownerId)),
      (snap) => {
        if (!active) return;
        const list = snap.docs
          .filter((d: any) => d.data().taskType !== 'employee')
          .map((d: any) => ({ id: d.id, ...d.data() } as FollowUpTask));
        tasksByOwner.set(ownerId, list);
        loadedOwners.add(ownerId);
        const merged = new Map<string, FollowUpTask>();
        tasksByOwner.forEach((ownerTasks) => ownerTasks.forEach((task) => merged.set(task.id, task)));
        const allTasks = [...merged.values()];
        allTasks.sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
        setTasks(allTasks);
        setLoadedUserId(user.uid);
        if (loadedOwners.size === ownerIds.length) setLoading(false);
      },
      (err) => {
        console.error('[Tasks] load error:', err);
        if (active) {
          setLoadedUserId(user.uid);
          setLoading(false);
        }
      }
    ));
    return () => {
      active = false;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [user?.uid, seeAll, isAdmin, myTeamMemberIds]);

  // Fire in-app reminders for my due / overdue follow-ups (once per day each).
  useEffect(() => {
    if (!user?.uid || tasks.length === 0) return;
    notifyDueTasks(tasks, user.uid);
  }, [tasks, user?.uid]);

  const grouped = useMemo(() => {
    const map: Record<string, FollowUpTask[]> = { overdue: [], today: [], upcoming: [], done: [] };
    for (const t of tasks) map[dueBucket(t, now)].push(t);
    map.done.sort((a, b) => new Date(b.completedAt || b.dueAt).getTime() - new Date(a.completedAt || a.dueAt).getTime());
    return map;
  }, [tasks, now]);

  const openCount = tasks.filter(t => t.status === 'open').length;

  const goToLinked = (t: FollowUpTask) => {
    if (!t.linkedId) return;
    if (t.linkedType === 'contact') navigate(`/contacts/${t.linkedId}`);
    else if (t.linkedType === 'company') navigate(`/companies/${t.linkedId}`);
    else if (t.linkedType === 'deal') navigate('/deals');
    else if (t.linkedType === 'call') navigate('/call-history');
  };

  return (
    <div style={{ padding: '24px 28px', maxWidth: 860, margin: '0 auto' }}>
      {/* Header */}
      <div className="fade-up" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, marginBottom: 20 }}>
        <div>
          <p className="eyebrow" style={{ margin: 0 }}>Stay on top of every conversation</p>
          <h1 style={{ fontSize: 30, fontWeight: 800, letterSpacing: '-0.02em', color: '#0f172a', margin: '4px 0 0' }}>
            Follow-ups
          </h1>
          <p style={{ fontSize: 13.5, color: '#64748b', fontWeight: 500, margin: '4px 0 0' }}>
            {loading || loadedUserId !== user?.uid
              ? 'Loading…'
              : openCount === 0
                ? 'Nothing pending. Every follow-up is handled.'
                : `${openCount} open follow-up${openCount === 1 ? '' : 's'}${grouped.overdue.length > 0 ? ` · ${grouped.overdue.length} overdue` : ''}`}
          </p>
        </div>
        <button
          onClick={() => setShowNew(true)}
          style={{
            display: 'flex', alignItems: 'center', gap: 6, padding: '10px 18px',
            borderRadius: 12, border: 'none', background: '#4f46e5', color: '#fff',
            fontSize: 13.5, fontWeight: 800, cursor: 'pointer', flexShrink: 0,
            boxShadow: '0 4px 14px rgba(79,70,229,0.3)',
          }}
        >
          <Plus size={15} /> New follow-up
        </button>
      </div>

      {/* Sections */}
      {BUCKET_ORDER.map(({ key, label, color }, idx) => {
        const items = grouped[key];
        if (items.length === 0 && key !== 'overdue' && key !== 'today') return null;
        return (
          <div key={key} className="fade-up" style={{ marginBottom: 22, animationDelay: `${0.05 * idx}s` }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <h2 style={{ fontSize: 13, fontWeight: 800, color, letterSpacing: '0.05em', textTransform: 'uppercase', margin: 0 }}>
                {label}
              </h2>
              <span style={{
                fontSize: 11, fontWeight: 800, padding: '1px 8px', borderRadius: 99,
                background: key === 'overdue' ? '#fef2f2' : '#f1f5f9',
                color: key === 'overdue' ? '#dc2626' : '#64748b',
              }}>
                {items.length}
              </span>
            </div>
            <div className="apple-card" style={{ overflow: 'hidden', padding: 0 }}>
              {items.length === 0 ? (
                <p style={{ padding: '16px 20px', fontSize: 13, color: '#94a3b8', fontWeight: 500, margin: 0 }}>
                  {key === 'overdue' ? 'Nothing overdue. Nice work.' : 'Nothing due today.'}
                </p>
              ) : items.map((t, i) => {
                const done = t.status === 'done';
                return (
                  <div
                    key={t.id}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 12,
                      padding: '13px 18px',
                      borderBottom: i < items.length - 1 ? '1px solid #f1f5f9' : 'none',
                      opacity: done ? 0.55 : 1,
                    }}
                  >
                    <button
                      onClick={async () => {
                        try {
                          if (done) await reopenTask(t.id);
                          else { await completeTask(t.id); toast.success('Follow-up done'); playSuccess(); }
                        } catch { toast.error('Could not update the follow-up.'); }
                      }}
                      style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 0, display: 'flex', flexShrink: 0 }}
                      title={done ? 'Reopen' : 'Mark done'}
                    >
                      {done
                        ? <CheckCircle2 size={21} color="#22c55e" />
                        : <Circle size={21} color={key === 'overdue' ? '#dc2626' : '#cbd5e1'} />}
                    </button>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{
                        fontSize: 14, fontWeight: 700, color: '#0f172a', margin: 0,
                        textDecoration: done ? 'line-through' : 'none',
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      }}>
                        {t.title}
                      </p>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 2, flexWrap: 'wrap' }}>
                        {t.linkedName && (
                          <button
                            onClick={() => goToLinked(t)}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: 4,
                              background: 'transparent', border: 'none', padding: 0,
                              fontSize: 12, fontWeight: 700, color: '#4f46e5', cursor: 'pointer',
                            }}
                          >
                            <LinkedIcon type={t.linkedType} /> {t.linkedName}
                            <ChevronRight size={11} />
                          </button>
                        )}
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', gap: 4,
                          fontSize: 12, fontWeight: 700,
                          color: key === 'overdue' ? '#dc2626' : key === 'today' ? '#d97706' : '#64748b',
                        }}>
                          <Clock size={11} /> {formatDue(t)}
                        </span>
                        {t.priority === 'high' && (
                          <span style={{ fontSize: 10.5, fontWeight: 800, color: '#dc2626', background: '#fef2f2', padding: '1px 7px', borderRadius: 99, border: '1px solid #fecaca' }}>
                            HIGH
                          </span>
                        )}
                        {seeAll && t.createdByName && (
                          <span style={{ fontSize: 11.5, color: '#94a3b8', fontWeight: 600 }}>{t.createdByName}</span>
                        )}
                      </div>
                      {t.notes && (
                        <p style={{ fontSize: 12.5, color: '#64748b', margin: '3px 0 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {t.notes}
                        </p>
                      )}
                    </div>
                    {!done && (
                      <button
                        onClick={async () => {
                          try { await snoozeTask(t.id, t.dueAt, 1); toast.success('Snoozed 1 day'); }
                          catch { toast.error('Could not snooze.'); }
                        }}
                        style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '6px 10px', borderRadius: 8, border: '1px solid #e2e8f0', background: '#fff', fontSize: 11.5, fontWeight: 700, color: '#64748b', cursor: 'pointer', flexShrink: 0 }}
                        title="Remind me tomorrow instead"
                      >
                        <AlarmClock size={12} /> +1 day
                      </button>
                    )}
                    <button
                      onClick={async () => {
                        if (!window.confirm('Delete this follow-up?')) return;
                        try { await deleteTask(t.id); toast.success('Follow-up deleted'); }
                        catch { toast.error('Could not delete.'); }
                      }}
                      style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 4, display: 'flex', color: '#cbd5e1', flexShrink: 0 }}
                      title="Delete"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {!loading && tasks.length === 0 && (
        <div className="apple-card fade-up" style={{ padding: '36px 24px', textAlign: 'center' }}>
          <div style={{ width: 52, height: 52, borderRadius: 16, background: '#eef2ff', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>
            <CalendarClock size={26} color="#4f46e5" />
          </div>
          <p style={{ fontSize: 15, fontWeight: 800, color: '#0f172a', margin: 0 }}>No follow-ups yet</p>
          <p style={{ fontSize: 13, color: '#64748b', margin: '6px 0 0', fontWeight: 500 }}>
            Set one from any contact, company or call — it will land here with a reminder.
          </p>
        </div>
      )}

      {showNew && <FollowUpModal onClose={() => setShowNew(false)} />}
    </div>
  );
}
