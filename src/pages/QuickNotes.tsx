import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Clock3,
  FileText,
  LayoutGrid,
  List,
  LoaderCircle,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  StickyNote,
  Trash2,
  X
} from 'lucide-react';
import { collection, db, limit, onSnapshot, query, where } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { toast } from '../lib/toast';
import {
  createQuickNote,
  deleteQuickNote,
  setQuickNotePinned,
  updateQuickNote,
  type QuickNote
} from '../services/quickNotes';

type NoteFilter = 'all' | 'pinned' | 'recent';
type ViewMode = 'grid' | 'list';

const RECENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Just now';
  return date.toLocaleString('en-AU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function isRecentNote(note: QuickNote, cutoffMs: number): boolean {
  const target = note.updatedAt || note.createdAt;
  const time = new Date(target).getTime();
  if (Number.isNaN(time)) return false;
  return time >= cutoffMs;
}

export default function QuickNotes() {
  const { user } = useAuth();
  const [notes, setNotes] = useState<QuickNote[]>([]);
  const [recentCutoffMs, setRecentCutoffMs] = useState(() => Date.now() - RECENT_WINDOW_MS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<NoteFilter>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<QuickNote | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [pinned, setPinned] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const [busyNoteId, setBusyNoteId] = useState('');
  const [confirmDeleteNote, setConfirmDeleteNote] = useState<QuickNote | null>(null);

  useEffect(() => {
    if (!user?.uid) return;
    const unsubscribe = onSnapshot(
      query(collection(db, 'quick_notes'), where('userId', '==', user.uid), limit(500)),
      (snapshot) => {
        const loaded = snapshot.docs.map((document) => {
          const data = document.data() as Record<string, unknown>;
          return {
            id: document.id,
            userId: typeof data.userId === 'string' ? data.userId : user.uid,
            userEmail: typeof data.userEmail === 'string' ? data.userEmail : '',
            title: typeof data.title === 'string' ? data.title : 'Untitled note',
            description: typeof data.description === 'string' ? data.description : '',
            pinned: Boolean(data.pinned),
            createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
            updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : ''
          } satisfies QuickNote;
        });
        setNotes(loaded);
        setRecentCutoffMs(Date.now() - RECENT_WINDOW_MS);
        setLoading(false);
        setLoadError('');
      },
      (error) => {
        console.error('[Quick Notes] Failed to load notes:', error);
        setLoadError('Could not load your notes. Check your connection and permissions.');
        setLoading(false);
      }
    );
    return unsubscribe;
  }, [user?.uid]);

  const counts = useMemo(() => ({
    all: notes.length,
    pinned: notes.filter((note) => note.pinned).length,
    recent: notes.filter((note) => isRecentNote(note, recentCutoffMs)).length
  }), [notes, recentCutoffMs]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return notes
      .filter((note) => {
        if (activeFilter === 'pinned' && !note.pinned) return false;
        if (activeFilter === 'recent' && !isRecentNote(note, recentCutoffMs)) return false;
        if (!q) return true;
        return (
          note.title.toLowerCase().includes(q) ||
          note.description.toLowerCase().includes(q)
        );
      })
      .sort((left, right) => {
        if (activeFilter !== 'recent' && left.pinned !== right.pinned) {
          return left.pinned ? -1 : 1;
        }
        const leftDate = String(left.updatedAt || left.createdAt || '');
        const rightDate = String(right.updatedAt || right.createdAt || '');
        return rightDate.localeCompare(leftDate);
      });
  }, [notes, activeFilter, searchQuery, recentCutoffMs]);

  function openCreateModal() {
    setEditingNote(null);
    setTitle('');
    setDescription('');
    setPinned(activeFilter === 'pinned');
    setFormError('');
    setEditorOpen(true);
  }

  function openEditModal(note: QuickNote) {
    setEditingNote(note);
    setTitle(note.title);
    setDescription(note.description);
    setPinned(note.pinned);
    setFormError('');
    setEditorOpen(true);
  }

  function closeEditor() {
    if (saving) return;
    setEditorOpen(false);
    setEditingNote(null);
    setFormError('');
  }

  async function handleSaveNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user?.uid) {
      setFormError('You must be signed in to save a note.');
      return;
    }
    if (!title.trim()) {
      setFormError('Enter a note title.');
      return;
    }

    setSaving(true);
    setFormError('');
    try {
      if (editingNote) {
        await updateQuickNote(editingNote.id, { title, description, pinned });
        toast.success('Note updated.');
      } else {
        await createQuickNote({
          userId: user.uid,
          userEmail: user.email || '',
          title,
          description,
          pinned
        });
        toast.success('Note created.');
      }
      setEditorOpen(false);
      setEditingNote(null);
    } catch (error) {
      console.error('[Quick Notes] Failed to save note:', error);
      const message = error instanceof Error ? error.message : 'Could not save note. Please try again.';
      setFormError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePin(note: QuickNote) {
    setBusyNoteId(note.id);
    try {
      await setQuickNotePinned(note.id, !note.pinned);
      toast.success(note.pinned ? 'Note unpinned.' : 'Note pinned.');
    } catch (error) {
      console.error('[Quick Notes] Failed to toggle pin:', error);
      toast.error('Could not update pin status.');
    } finally {
      setBusyNoteId('');
    }
  }

  async function handleConfirmDelete() {
    if (!confirmDeleteNote) return;
    const target = confirmDeleteNote;
    setBusyNoteId(target.id);
    try {
      await deleteQuickNote(target.id);
      setConfirmDeleteNote(null);
      toast.success('Note deleted.');
    } catch (error) {
      console.error('[Quick Notes] Failed to delete note:', error);
      toast.error('Could not delete note. Please try again.');
    } finally {
      setBusyNoteId('');
    }
  }

  const isLoadingNotes = Boolean(user?.uid) && loading;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 p-4 pb-10 sm:p-6 lg:p-8">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700">
            <StickyNote size={14} /> PERSONAL WORKSPACE
          </div>
          <h1 className="text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">Quick Notes</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            Capture call takeaways, follow-up reminders, and personal scratchpad notes in one place.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-[110px] items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
            <span className="rounded-lg bg-slate-100 p-2 text-slate-600"><FileText size={16} /></span>
            <div>
              <p className="text-lg font-black leading-5 text-slate-900">{counts.all}</p>
              <p className="mt-0.5 text-[10px] font-bold text-slate-500">All notes</p>
            </div>
          </div>
          <div className="flex min-w-[110px] items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
            <span className="rounded-lg bg-amber-50 p-2 text-amber-600"><Pin size={16} /></span>
            <div>
              <p className="text-lg font-black leading-5 text-slate-900">{counts.pinned}</p>
              <p className="mt-0.5 text-[10px] font-bold text-slate-500">Pinned</p>
            </div>
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 text-sm font-black text-white shadow-sm transition hover:bg-indigo-700"
          >
            <Plus size={17} /> Add Note
          </button>
        </div>
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1">
            <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search notes by title or content…"
              aria-label="Search notes"
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pl-10 pr-9 text-sm font-medium text-slate-800 outline-none transition placeholder:font-normal placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-100"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X size={15} />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex rounded-xl bg-slate-100 p-1">
              <FilterButton active={activeFilter === 'all'} onClick={() => setActiveFilter('all')} count={counts.all}>
                All Notes
              </FilterButton>
              <FilterButton active={activeFilter === 'pinned'} onClick={() => setActiveFilter('pinned')} count={counts.pinned}>
                Pinned Notes
              </FilterButton>
              <FilterButton active={activeFilter === 'recent'} onClick={() => setActiveFilter('recent')} count={counts.recent}>
                Recent Notes
              </FilterButton>
            </div>

            <div className="flex rounded-xl border border-slate-200 bg-slate-50 p-1">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Card view"
                title="Card view"
                className={`rounded-lg p-2 transition ${viewMode === 'grid' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
              >
                <LayoutGrid size={16} />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label="List view"
                title="List view"
                className={`rounded-lg p-2 transition ${viewMode === 'list' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
              >
                <List size={16} />
              </button>
            </div>
          </div>
        </div>
      </section>

      {loadError && (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-700">
          {loadError}
        </div>
      )}

      {isLoadingNotes ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-14 text-sm font-semibold text-slate-500 shadow-sm">
          <LoaderCircle size={18} className="animate-spin text-indigo-600" /> Loading your notes…
        </div>
      ) : filteredNotes.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center shadow-sm">
          <span className="rounded-2xl bg-indigo-50 p-4 text-indigo-600">
            <StickyNote size={26} />
          </span>
          <h2 className="mt-4 text-base font-black text-slate-900">
            {searchQuery.trim()
              ? 'No matching notes found'
              : activeFilter === 'pinned'
                ? 'No pinned notes yet'
                : activeFilter === 'recent'
                  ? 'No recent notes in the last 7 days'
                  : 'No quick notes yet'}
          </h2>
          <p className="mt-1 max-w-sm text-sm text-slate-500">
            {searchQuery.trim()
              ? 'Try another keyword or clear your search filter.'
              : activeFilter === 'pinned'
                ? 'Pin important notes so they stay easy to find at the top.'
                : 'Create your first note to keep track of ideas, call summaries, or reminders.'}
          </p>
          {!searchQuery.trim() && (
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-black text-white shadow-sm transition hover:bg-indigo-700"
            >
              <Plus size={16} /> Add Note
            </button>
          )}
        </div>
      ) : (
        <div className={viewMode === 'grid' ? 'grid gap-4 md:grid-cols-2 xl:grid-cols-3' : 'space-y-3'}>
          {filteredNotes.map((note) => {
            const isBusy = busyNoteId === note.id;
            return (
              <article
                key={note.id}
                className={`group flex flex-col justify-between rounded-2xl border p-5 shadow-sm transition ${
                  note.pinned
                    ? 'border-amber-200 bg-amber-50/35 hover:border-amber-300'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      {note.pinned && (
                        <span className="mb-2 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-black text-amber-800">
                          <Pin size={11} /> Pinned
                        </span>
                      )}
                      <h3 className="break-words text-base font-black text-slate-900">{note.title}</h3>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleTogglePin(note)}
                        aria-label={note.pinned ? 'Unpin note' : 'Pin note'}
                        title={note.pinned ? 'Unpin note' : 'Pin note'}
                        className={`rounded-lg p-2 transition disabled:opacity-50 ${
                          note.pinned
                            ? 'bg-amber-100/80 text-amber-700 hover:bg-amber-200/80'
                            : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                        }`}
                      >
                        {note.pinned ? <PinOff size={15} /> : <Pin size={15} />}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openEditModal(note)}
                        aria-label="Edit note"
                        title="Edit note"
                        className="rounded-lg p-2 text-slate-400 transition hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50"
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteNote(note)}
                        aria-label="Delete note"
                        title="Delete note"
                        className="rounded-lg p-2 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>

                  {note.description ? (
                    <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-slate-600">
                      {note.description}
                    </p>
                  ) : (
                    <p className="mt-3 text-sm italic text-slate-400">No description</p>
                  )}
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 pt-3 text-xs text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <Clock3 size={12} /> Created {formatDate(note.createdAt)}
                  </span>
                  <span>Updated {formatDate(note.updatedAt || note.createdAt)}</span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="quick-note-modal-title"
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <div className="flex items-center gap-2.5">
                <span className="rounded-xl bg-indigo-50 p-2 text-indigo-700">
                  <StickyNote size={18} />
                </span>
                <h2 id="quick-note-modal-title" className="text-base font-black text-slate-900">
                  {editingNote ? 'Edit Note' : 'Add Note'}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeEditor}
                disabled={saving}
                aria-label="Close"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveNote} className="space-y-4 p-6">
              <label className="block text-sm font-bold text-slate-700">
                Title <span className="text-rose-500">*</span>
                <input
                  type="text"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  required
                  maxLength={200}
                  autoFocus
                  placeholder="e.g. Follow up with freight client on quote"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-medium text-slate-900 outline-none transition placeholder:font-normal placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
              </label>

              <label className="block text-sm font-bold text-slate-700">
                Description
                <textarea
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={10000}
                  rows={5}
                  placeholder="Write your note details…"
                  className="mt-1.5 w-full resize-y rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-medium text-slate-900 outline-none transition placeholder:font-normal placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
                <span className="mt-1 block text-right text-xs font-normal text-slate-400">
                  {description.length}/10000
                </span>
              </label>

              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={pinned}
                  onChange={(event) => setPinned(event.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <Pin size={15} className="text-amber-600" />
                Pin this note to the top
              </label>

              {formError && (
                <p role="alert" className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-700">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={closeEditor}
                  disabled={saving}
                  className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !title.trim()}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-black text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {saving && <LoaderCircle size={16} className="animate-spin" />}
                  {editingNote ? 'Save Changes' : 'Save Note'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmDeleteNote && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-note-title"
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <h2 id="delete-note-title" className="text-base font-black text-slate-900">Delete note?</h2>
            <p className="mt-2 text-sm text-slate-600">
              Are you sure you want to delete <strong className="font-bold text-slate-900">{confirmDeleteNote.title}</strong>? This action cannot be undone.
            </p>
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={busyNoteId === confirmDeleteNote.id}
                onClick={() => setConfirmDeleteNote(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyNoteId === confirmDeleteNote.id}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-black text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {busyNoteId === confirmDeleteNote.id && <LoaderCircle size={15} className="animate-spin" />}
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function FilterButton({
  active,
  onClick,
  count,
  children
}: {
  active: boolean;
  onClick: () => void;
  count: number;
  children: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-black transition sm:text-sm ${
        active ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'
      }`}
    >
      {children}
      <span
        className={`rounded-full px-1.5 py-0.5 text-[10px] ${
          active ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-200 text-slate-600'
        }`}
      >
        {count}
      </span>
    </button>
  );
}
