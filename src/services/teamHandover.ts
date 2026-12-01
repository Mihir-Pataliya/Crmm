import {
  collection,
  db,
  deleteDoc,
  doc,
  updateDoc,
  writeBatch
} from '../lib/firebase';

export type HandoverStatus = 'New' | 'In Progress' | 'Completed' | 'Cancelled';

export interface TeamHandover {
  id: string;
  senderId: string;
  senderName: string;
  senderEmail: string;
  recipientId: string;
  recipientName: string;
  recipientEmail: string;
  description: string;
  status: HandoverStatus;
  createdAt: string;
  updatedAt: string;
  completedAt: string;
}

export interface CreateTeamHandoverInput {
  senderId: string;
  senderName: string;
  senderEmail: string;
  recipientId: string;
  recipientName: string;
  recipientEmail: string;
  description: string;
}

export async function createTeamHandover(input: CreateTeamHandoverInput): Promise<string> {
  const description = input.description.trim();
  if (!input.senderId || !input.recipientId) {
    throw new Error('Select an employee before transferring work.');
  }
  if (input.senderId === input.recipientId) {
    throw new Error('Choose a different employee to receive this work.');
  }
  if (!description) {
    throw new Error('Enter a work description before transferring.');
  }

  const now = new Date().toISOString();
  const handoverRef = doc(collection(db, 'team_handovers'));
  const notificationRef = doc(collection(db, 'notifications'));
  const batch = writeBatch(db);

  batch.set(handoverRef, {
    senderId: input.senderId,
    senderName: input.senderName.trim() || input.senderEmail.trim() || 'CRM employee',
    senderEmail: input.senderEmail.trim(),
    recipientId: input.recipientId,
    recipientName: input.recipientName.trim() || input.recipientEmail.trim() || 'CRM employee',
    recipientEmail: input.recipientEmail.trim(),
    description,
    status: 'New' satisfies HandoverStatus,
    createdAt: now,
    updatedAt: now,
    completedAt: ''
  });
  batch.set(notificationRef, {
    userId: input.recipientId,
    title: 'New work handover',
    body: `${input.senderName.trim() || input.senderEmail.trim() || 'A teammate'} assigned work to you: ${description}`,
    type: 'team_handover',
    status: 'unread',
    timestamp: now,
    actionUrl: `/team-handover?tab=received&workId=${handoverRef.id}`,
    externalId: handoverRef.id
  });

  await batch.commit();
  return handoverRef.id;
}

export async function updateTeamHandoverStatus(
  handoverId: string,
  status: HandoverStatus
): Promise<void> {
  if (!handoverId) throw new Error('A handover record is required.');
  if (!['New', 'In Progress', 'Completed', 'Cancelled'].includes(status)) {
    throw new Error('Choose a valid handover status.');
  }
  const now = new Date().toISOString();
  await updateDoc(doc(db, 'team_handovers', handoverId), {
    status,
    updatedAt: now,
    completedAt: status === 'Completed' ? now : ''
  });
}

export async function updateTeamHandoverDescription(
  handoverId: string,
  description: string
): Promise<void> {
  const trimmedDescription = description.trim();
  if (!handoverId) throw new Error('A handover record is required.');
  if (!trimmedDescription) throw new Error('Enter a work description before saving.');
  if (trimmedDescription.length > 2000) throw new Error('Work descriptions must be 2000 characters or fewer.');

  await updateDoc(doc(db, 'team_handovers', handoverId), {
    description: trimmedDescription,
    updatedAt: new Date().toISOString()
  });
}

export async function deleteTeamHandover(handoverId: string): Promise<void> {
  if (!handoverId) throw new Error('A handover record is required.');
  await deleteDoc(doc(db, 'team_handovers', handoverId));
}
