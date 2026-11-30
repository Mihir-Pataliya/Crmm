import { useEffect, useState, type FormEvent } from 'react';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import { MessageSquare, Send } from 'lucide-react';
import { db } from '../lib/firebase';
import { addEmployeeTaskComment, type EmployeeTaskComment } from '../services/employeeTasks';
import { toast } from '../lib/toast';

export function EmployeeTaskComments({ taskId }: { taskId: string }) {
  const [comments, setComments] = useState<EmployeeTaskComment[]>([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const commentsQuery = query(
      collection(db, 'tasks', taskId, 'comments'),
      orderBy('createdAt', 'asc')
    );
    return onSnapshot(commentsQuery, (snapshot) => {
      setComments(snapshot.docs.map((document) => ({
        id: document.id,
        ...document.data()
      } as EmployeeTaskComment)));
      setLoading(false);
      setError('');
    }, (snapshotError) => {
      console.error('[Employee Tasks] Failed to load comments:', snapshotError);
      setError('Comments are unavailable.');
      setLoading(false);
    });
  }, [taskId]);

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const comment = text.trim();
    if (!comment || saving) return;
    setSaving(true);
    try {
      await addEmployeeTaskComment(taskId, comment);
      setText('');
    } catch (submitError) {
      const message = submitError instanceof Error ? submitError.message : 'Could not add comment.';
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mt-4 border-t border-slate-100 pt-4">
      <h4 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-800">
        <MessageSquare size={15} /> Progress updates
      </h4>
      {loading && <p className="text-xs text-slate-500">Loading updates…</p>}
      {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
      {!loading && !error && comments.length === 0 && (
        <p className="text-xs text-slate-500">No updates yet.</p>
      )}
      <div className="max-h-52 space-y-2 overflow-y-auto">
        {comments.map((comment) => (
          <div key={comment.id} className="rounded-lg bg-slate-50 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-xs font-bold text-slate-800">{comment.userName}</span>
              <time className="text-[10px] text-slate-500">
                {new Date(comment.createdAt).toLocaleString()}
              </time>
            </div>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-700">{comment.text}</p>
          </div>
        ))}
      </div>
      <form onSubmit={submitComment} className="mt-3 flex items-end gap-2">
        <label className="min-w-0 flex-1 text-xs font-semibold text-slate-600">
          Add an update
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={2000}
            rows={2}
            className="mt-1 w-full resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal text-slate-800 outline-none focus:border-indigo-500"
          />
        </label>
        <button
          type="submit"
          disabled={!text.trim() || saving}
          aria-label="Send progress update"
          className="mb-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send size={15} />
        </button>
      </form>
    </section>
  );
}
