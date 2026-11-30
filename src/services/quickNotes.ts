import {
  collection,
  db,
  deleteDoc,
  doc,
  updateDoc,
  writeBatch
} from '../lib/firebase';

export interface QuickNote {
  id: string;
  userId: string;
  userEmail: string;
  title: string;
  description: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateQuickNoteInput {
  userId: string;
  userEmail: string;
  title: string;
  description: string;
  pinned?: boolean;
}

export interface UpdateQuickNoteInput {
  title: string;
  description: string;
  pinned?: boolean;
}

export async function createQuickNote(input: CreateQuickNoteInput): Promise<string> {
  const title = input.title.trim();
  const description = input.description.trim();

  if (!input.userId) {
    throw new Error('You must be signed in to create a note.');
  }
  if (!title) {
    throw new Error('Enter a note title.');
  }
  if (title.length > 200) {
    throw new Error('Note title must be 200 characters or fewer.');
  }
  if (description.length > 10000) {
    throw new Error('Note description must be 10,000 characters or fewer.');
  }

  const now = new Date().toISOString();
  const noteRef = doc(collection(db, 'quick_notes'));
  const batch = writeBatch(db);

  batch.set(noteRef, {
    userId: input.userId,
    userEmail: input.userEmail.trim(),
    title,
    description,
    pinned: Boolean(input.pinned),
    createdAt: now,
    updatedAt: now
  });

  await batch.commit();
  return noteRef.id;
}

export async function updateQuickNote(
  noteId: string,
  input: UpdateQuickNoteInput
): Promise<void> {
  const title = input.title.trim();
  const description = input.description.trim();

  if (!noteId) {
    throw new Error('A note ID is required.');
  }
  if (!title) {
    throw new Error('Enter a note title.');
  }
  if (title.length > 200) {
    throw new Error('Note title must be 200 characters or fewer.');
  }
  if (description.length > 10000) {
    throw new Error('Note description must be 10,000 characters or fewer.');
  }

  const payload: Record<string, unknown> = {
    title,
    description,
    updatedAt: new Date().toISOString()
  };

  if (typeof input.pinned === 'boolean') {
    payload.pinned = input.pinned;
  }

  await updateDoc(doc(db, 'quick_notes', noteId), payload);
}

export async function setQuickNotePinned(
  noteId: string,
  pinned: boolean
): Promise<void> {
  if (!noteId) {
    throw new Error('A note ID is required.');
  }
  await updateDoc(doc(db, 'quick_notes', noteId), {
    pinned,
    updatedAt: new Date().toISOString()
  });
}

export async function deleteQuickNote(noteId: string): Promise<void> {
  if (!noteId) {
    throw new Error('A note ID is required.');
  }
  await deleteDoc(doc(db, 'quick_notes', noteId));
}

