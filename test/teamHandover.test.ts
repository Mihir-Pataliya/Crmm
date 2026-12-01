import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTeamHandover,
  updateTeamHandoverStatus
} from '../src/services/teamHandover';

const mocks = vi.hoisted(() => ({
  collection: vi.fn(),
  doc: vi.fn(),
  writeBatch: vi.fn(),
  updateDoc: vi.fn(),
  batchSet: vi.fn(),
  commit: vi.fn()
}));

vi.mock('../src/lib/firebase', () => ({
  db: { localTestDb: true },
  collection: mocks.collection,
  doc: mocks.doc,
  writeBatch: mocks.writeBatch,
  updateDoc: mocks.updateDoc
}));

describe('Team Handover persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.collection.mockImplementation((_db, name) => ({ name }));
    const generatedIds: Record<string, number> = {};
    mocks.doc.mockImplementation((reference, collectionOrId, documentId) => {
      if (typeof documentId === 'string') {
        return { id: documentId, collection: collectionOrId };
      }
      const collectionName = reference.name as string;
      generatedIds[collectionName] = (generatedIds[collectionName] || 0) + 1;
      const generatedId = collectionName === 'team_handovers' ? 'handover-1' : 'notification-1';
      return { id: generatedId, collection: collectionName };
    });
    mocks.writeBatch.mockReturnValue({
      set: mocks.batchSet,
      commit: mocks.commit
    });
    mocks.commit.mockResolvedValue(undefined);
    mocks.updateDoc.mockResolvedValue(undefined);
  });

  it('creates a handover and recipient notification in one atomic Firestore batch', async () => {
    const id = await createTeamHandover({
      senderId: 'sender-1',
      senderName: 'Alex Sender',
      senderEmail: 'alex@example.test',
      recipientId: 'recipient-1',
      recipientName: 'Sam Receiver',
      recipientEmail: 'sam@example.test',
      description: 'Call the customer and confirm the delivery window.'
    });

    expect(id).toBe('handover-1');
    expect(mocks.batchSet).toHaveBeenCalledTimes(2);
    expect(mocks.batchSet).toHaveBeenNthCalledWith(
      1,
      { id: 'handover-1', collection: 'team_handovers' },
      expect.objectContaining({
        senderId: 'sender-1',
        recipientId: 'recipient-1',
        description: 'Call the customer and confirm the delivery window.',
        status: 'New'
      })
    );
    expect(mocks.batchSet).toHaveBeenNthCalledWith(
      2,
      { id: 'notification-1', collection: 'notifications' },
      expect.objectContaining({
        userId: 'recipient-1',
        type: 'team_handover',
        status: 'unread',
        actionUrl: '/team-handover?tab=received&workId=handover-1'
      })
    );
    expect(mocks.commit).toHaveBeenCalledOnce();
  });

  it('rejects missing description and assigning work to yourself', async () => {
    await expect(createTeamHandover({
      senderId: 'same-user',
      senderName: 'Alex',
      senderEmail: 'alex@example.test',
      recipientId: 'same-user',
      recipientName: 'Alex',
      recipientEmail: 'alex@example.test',
      description: 'Work'
    })).rejects.toThrow('Choose a different employee');

    await expect(createTeamHandover({
      senderId: 'sender-1',
      senderName: 'Alex',
      senderEmail: 'alex@example.test',
      recipientId: 'recipient-1',
      recipientName: 'Sam',
      recipientEmail: 'sam@example.test',
      description: ' '
    })).rejects.toThrow('Enter a work description');
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it('updates status and completion time for the recipient to manage', async () => {
    await updateTeamHandoverStatus('handover-1', 'In Progress');
    expect(mocks.updateDoc).toHaveBeenCalledWith(
      { id: 'handover-1', collection: 'team_handovers' },
      expect.objectContaining({ status: 'In Progress', completedAt: '' })
    );

    await updateTeamHandoverStatus('handover-1', 'Completed');
    expect(mocks.updateDoc).toHaveBeenLastCalledWith(
      { id: 'handover-1', collection: 'team_handovers' },
      expect.objectContaining({ status: 'Completed', completedAt: expect.any(String) })
    );

    await updateTeamHandoverStatus('handover-1', 'Cancelled');
    expect(mocks.updateDoc).toHaveBeenLastCalledWith(
      { id: 'handover-1', collection: 'team_handovers' },
      expect.objectContaining({ status: 'Cancelled', completedAt: '' })
    );
  });
});
