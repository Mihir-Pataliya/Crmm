import { useEffect, useRef } from 'react';
import { db, collection, query, where, onSnapshot } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { notifyDueTasks, type FollowUpTask } from '../lib/tasks';

/**
 * Keeps follow-up reminders flowing no matter which page the CRM opens on.
 *
 * Subscribes to the signed-in user's OPEN tasks and asks lib/tasks to raise
 * bell notifications for anything overdue / due today. notifyDueTasks
 * de-dupes per task per day, so repeat snapshots are harmless. The reminder
 * docs land in the notifications collection, whose own listener plays the
 * bell chime when they arrive.
 *
 * A 30-minute re-check also runs while the app stays open, so a task that
 * becomes due mid-day still reminds without a data change or a reload.
 */
export function useTaskReminders() {
  const { user } = useAuth();
  const tasksRef = useRef<FollowUpTask[]>([]);

  useEffect(() => {
    if (!user?.uid) return;
    const q = query(
      collection(db, 'tasks'),
      where('userId', '==', user.uid),
      where('status', '==', 'open')
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        tasksRef.current = snap.docs.map(
          (d) => ({ id: d.id, ...d.data() }) as unknown as FollowUpTask
        );
        void notifyDueTasks(tasksRef.current, user.uid);
      },
      () => {}
    );
    const iv = setInterval(() => {
      void notifyDueTasks(tasksRef.current, user.uid);
    }, 30 * 60 * 1000);
    return () => {
      unsub();
      clearInterval(iv);
    };
  }, [user?.uid]);
}

export default useTaskReminders;
