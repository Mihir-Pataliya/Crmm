import express from 'express';
import { admin, hasFirestore } from '../firebaseAdmin.js';
import { isAllowlistedAdmin, requireAdmin, requireFirebaseAuth } from '../security.js';
import {
  EMPLOYEE_TASK_STATUSES,
  normalizeEmployeeTaskInput,
  validateEmployeeTaskTransition
} from '../integrations/employeeTasks.js';

const router = express.Router();

function getTaskId(req, res) {
  const id = typeof req.params.taskId === 'string' ? req.params.taskId.trim() : '';
  if (!id || id.includes('/') || id.length > 128) {
    res.status(400).json({ error: 'A valid task ID is required.' });
    return '';
  }
  return id;
}

function getDb(res) {
  if (!hasFirestore) {
    res.status(503).json({ error: 'Task storage is currently unavailable.' });
    return null;
  }
  return admin.firestore();
}

function getTaskInput(req, res) {
  try {
    return normalizeEmployeeTaskInput(req.body);
  } catch (error) {
    res.status(422).json({ error: error.message || 'Invalid task details.' });
    return null;
  }
}

async function getActiveEmployee(db, uid) {
  const snapshot = await db.collection('users').doc(uid).get();
  if (!snapshot.exists) return null;
  const employee = snapshot.data();
  if (employee.status === 'inactive' || employee.status === 'suspended') return null;
  if (employee.role === 'admin' || employee.role === 'it_admin') return null;
  return {
    uid,
    name: String(employee.name || employee.displayName || employee.email || 'Employee').trim(),
    email: String(employee.email || '').trim()
  };
}

function queueNotification(batch, db, { userId, title, body, taskId, type }) {
  const notificationRef = db.collection('notifications').doc();
  batch.set(notificationRef, {
    userId,
    title,
    body,
    type,
    status: 'unread',
    timestamp: new Date().toISOString(),
    actionUrl: '/my-tasks',
    externalId: taskId
  });
}

async function getTaskSnapshot(db, id, res) {
  const snapshot = await db.collection('tasks').doc(id).get();
  if (!snapshot.exists || snapshot.data().taskType !== 'employee') {
    res.status(404).json({ error: 'Employee task not found.' });
    return null;
  }
  return snapshot;
}

router.get('/employees', requireFirebaseAuth, requireAdmin, async (req, res) => {
  const db = getDb(res);
  if (!db) return;
  try {
    const snapshot = await db.collection('users').get();
    const employees = snapshot.docs
      .map((document) => {
        const data = document.data();
        return {
          uid: document.id,
          name: String(data.name || data.displayName || data.email || 'Employee').trim(),
          email: String(data.email || '').trim(),
          role: String(data.role || 'sales_rep'),
          status: String(data.status || 'active')
        };
      })
      .filter((employee) =>
        employee.status !== 'inactive' &&
        employee.status !== 'suspended' &&
        employee.role !== 'admin' &&
        employee.role !== 'it_admin'
      )
      .sort((a, b) => a.name.localeCompare(b.name));
    return res.json({ employees });
  } catch (error) {
    console.error('[Employee Tasks] Failed to load employees:', error.message);
    return res.status(500).json({ error: 'Could not load employees.' });
  }
});

router.post('/', requireFirebaseAuth, requireAdmin, async (req, res) => {
  const db = getDb(res);
  if (!db) return;
  const taskInput = getTaskInput(req, res);
  if (!taskInput) return;
  try {
    const employee = await getActiveEmployee(db, taskInput.assignedToId);
    if (!employee) return res.status(422).json({ error: 'The selected employee is unavailable.' });
    const adminSnapshot = await db.collection('users').doc(req.uid).get();
    const adminName = String(adminSnapshot.data()?.name || req.user?.name || req.user?.email || 'Admin');
    const now = new Date().toISOString();
    const taskRef = db.collection('tasks').doc();
    const task = {
      taskType: 'employee',
      ...taskInput,
      assignedToName: employee.name,
      assignedToEmail: employee.email,
      assignedById: req.uid,
      assignedByName: adminName,
      assignedAt: now,
      createdAt: now,
      updatedAt: now,
      status: 'to_do'
    };
    const batch = db.batch();
    batch.set(taskRef, task);
    queueNotification(batch, db, {
      userId: employee.uid,
      title: 'New task assigned',
      body: task.title,
      taskId: taskRef.id,
      type: 'task_assigned'
    });
    await batch.commit();
    return res.status(201).json({ task: { id: taskRef.id, ...task } });
  } catch (error) {
    console.error('[Employee Tasks] Failed to create task:', error.message);
    return res.status(500).json({ error: 'Could not create task.' });
  }
});

router.patch('/:taskId', requireFirebaseAuth, requireAdmin, async (req, res) => {
  const id = getTaskId(req, res);
  if (!id) return;
  const db = getDb(res);
  if (!db) return;
  const taskInput = getTaskInput(req, res);
  if (!taskInput) return;
  try {
    const snapshot = await getTaskSnapshot(db, id, res);
    if (!snapshot) return;
    const employee = await getActiveEmployee(db, taskInput.assignedToId);
    if (!employee) return res.status(422).json({ error: 'The selected employee is unavailable.' });

    const existing = snapshot.data();
    const assigneeChanged = existing.assignedToId !== employee.uid;
    const detailsChanged = ['title', 'description', 'priority', 'category', 'dueAt']
      .some((key) => existing[key] !== taskInput[key]);
    const updates = {
      ...taskInput,
      assignedToName: employee.name,
      assignedToEmail: employee.email,
      updatedAt: new Date().toISOString()
    };
    const batch = db.batch();
    batch.update(snapshot.ref, updates);
    if (assigneeChanged) {
      queueNotification(batch, db, {
        userId: existing.assignedToId,
        title: 'Task reassigned',
        body: `This task is now assigned to ${employee.name}.`,
        taskId: id,
        type: 'task_updated'
      });
    }
    if (assigneeChanged || detailsChanged) {
      queueNotification(batch, db, {
        userId: employee.uid,
        title: assigneeChanged ? 'Task assigned to you' : 'Task details updated',
        body: taskInput.title,
        taskId: id,
        type: assigneeChanged ? 'task_assigned' : 'task_updated'
      });
    }
    await batch.commit();
    return res.json({ task: { id, ...existing, ...updates } });
  } catch (error) {
    console.error('[Employee Tasks] Failed to update task:', error.message);
    return res.status(500).json({ error: 'Could not update task.' });
  }
});

router.patch('/:taskId/status', requireFirebaseAuth, async (req, res) => {
  const id = getTaskId(req, res);
  if (!id) return;
  const db = getDb(res);
  if (!db) return;
  const nextStatus = typeof req.body?.status === 'string' ? req.body.status : '';
  if (!EMPLOYEE_TASK_STATUSES.includes(nextStatus)) return res.status(422).json({ error: 'Select a valid task status.' });
  let snapshot;
  try {
    snapshot = await getTaskSnapshot(db, id, res);
  } catch (error) {
    console.error('[Employee Tasks] Failed to load task for status update:', error.message);
    return res.status(500).json({ error: 'Could not load task.' });
  }
  if (!snapshot) return;
  const task = snapshot.data();
  if (task.assignedToId !== req.uid) {
    return res.status(403).json({ error: 'You can only update tasks assigned to you.' });
  }
  try {
    validateEmployeeTaskTransition(task.status, nextStatus);
  } catch (error) {
    return res.status(409).json({ error: error.message });
  }
  try {
    const now = new Date().toISOString();
    await snapshot.ref.update({
      status: nextStatus,
      updatedAt: now,
      ...(nextStatus === 'in_review' ? { submittedForReviewAt: now } : {})
    });
    return res.json({ task: { id, ...task, status: nextStatus, updatedAt: now } });
  } catch (error) {
    console.error('[Employee Tasks] Failed to update task status:', error.message);
    return res.status(500).json({ error: 'Could not update task status.' });
  }
});

router.post('/:taskId/comments', requireFirebaseAuth, async (req, res) => {
  const id = getTaskId(req, res);
  if (!id) return;
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text || text.length > 2000) {
    return res.status(422).json({ error: 'A comment of 1–2000 characters is required.' });
  }
  const db = getDb(res);
  if (!db) return;
  try {
    const snapshot = await getTaskSnapshot(db, id, res);
    if (!snapshot) return;
    const task = snapshot.data();
    const userSnapshot = await db.collection('users').doc(req.uid).get();
    const userData = userSnapshot.exists ? userSnapshot.data() : {};
    const isAdmin = isAllowlistedAdmin(req.user?.email) ||
      userData.role === 'admin' || userData.role === 'it_admin';
    if (!isAdmin && task.assignedToId !== req.uid) {
      return res.status(403).json({ error: 'You can only comment on tasks assigned to you.' });
    }
    const comment = {
      userId: req.uid,
      userName: String(userData.name || req.user?.name || req.user?.email || 'Employee'),
      text,
      createdAt: new Date().toISOString()
    };
    const commentRef = snapshot.ref.collection('comments').doc();
    const batch = db.batch();
    batch.set(commentRef, comment);
    batch.update(snapshot.ref, { updatedAt: comment.createdAt });
    await batch.commit();
    return res.status(201).json({ comment: { id: commentRef.id, ...comment } });
  } catch (error) {
    console.error('[Employee Tasks] Failed to add comment:', error.message);
    return res.status(500).json({ error: 'Could not add task comment.' });
  }
});

router.patch('/:taskId/review', requireFirebaseAuth, requireAdmin, async (req, res) => {
  const id = getTaskId(req, res);
  if (!id) return;
  const decision = typeof req.body?.decision === 'string' ? req.body.decision : '';
  const reviewComment = typeof req.body?.comment === 'string' ? req.body.comment.trim() : '';
  if (!['approve', 'reject'].includes(decision)) {
    return res.status(422).json({ error: 'Choose approve or request changes.' });
  }
  if (decision === 'reject' && !reviewComment) {
    return res.status(422).json({ error: 'Add a comment explaining the requested changes.' });
  }
  if (reviewComment.length > 2000) {
    return res.status(422).json({ error: 'Review comments must be 2000 characters or fewer.' });
  }
  const db = getDb(res);
  if (!db) return;
  try {
    const snapshot = await getTaskSnapshot(db, id, res);
    if (!snapshot) return;
    const task = snapshot.data();
    if (task.status !== 'in_review') {
      return res.status(409).json({ error: 'Only tasks submitted for review can be approved or returned.' });
    }
    const now = new Date().toISOString();
    const status = decision === 'approve' ? 'completed' : 'in_progress';
    const adminSnapshot = await db.collection('users').doc(req.uid).get();
    const userName = String(adminSnapshot.data()?.name || req.user?.name || req.user?.email || 'Admin');
    const batch = db.batch();
    batch.update(snapshot.ref, {
      status,
      updatedAt: now,
      reviewedAt: now,
      reviewedById: req.uid,
      reviewedByName: userName,
      ...(decision === 'approve' ? { completedAt: now } : { completedAt: null })
    });
    if (reviewComment) {
      const commentRef = snapshot.ref.collection('comments').doc();
      batch.set(commentRef, { userId: req.uid, userName, text: reviewComment, createdAt: now });
    }
    queueNotification(batch, db, {
      userId: task.assignedToId,
      title: decision === 'approve' ? 'Task approved' : 'Task needs changes',
      body: task.title,
      taskId: id,
      type: 'task_updated'
    });
    await batch.commit();
    return res.json({ task: { id, ...task, status, updatedAt: now, reviewedAt: now } });
  } catch (error) {
    console.error('[Employee Tasks] Failed to review task:', error.message);
    return res.status(500).json({ error: 'Could not review task.' });
  }
});

router.delete('/:taskId', requireFirebaseAuth, requireAdmin, async (req, res) => {
  const id = getTaskId(req, res);
  if (!id) return;
  const db = getDb(res);
  if (!db) return;
  try {
    const snapshot = await getTaskSnapshot(db, id, res);
    if (!snapshot) return;
    const comments = await snapshot.ref.collection('comments').get();
    const commentRefs = comments.docs.map((comment) => comment.ref);
    for (let offset = 0; offset < commentRefs.length; offset += 450) {
      const batch = db.batch();
      commentRefs.slice(offset, offset + 450).forEach((commentRef) => batch.delete(commentRef));
      await batch.commit();
    }
    await snapshot.ref.delete();
    return res.json({ success: true });
  } catch (error) {
    console.error('[Employee Tasks] Failed to delete task:', error.message);
    return res.status(500).json({ error: 'Could not delete task.' });
  }
});

router.get('/follow-up-count', requireFirebaseAuth, async (req, res) => {
  const db = getDb(res);
  if (!db) return;
  try {
    const userSnapshot = await db.collection('users').doc(req.uid).get();
    const role = userSnapshot.exists ? userSnapshot.data().role : '';
    const isAdmin = isAllowlistedAdmin(req.user?.email) || role === 'admin' || role === 'it_admin';
    const visibleUserIds = new Set([req.uid]);
    if (role === 'team_lead' && !isAdmin) {
      const teamSnapshot = await db.collection('users').where('teamLeadId', '==', req.uid).get();
      teamSnapshot.docs.forEach((employee) => visibleUserIds.add(employee.id));
    }
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);
    const snapshots = isAdmin
      ? [await db.collection('tasks').where('status', '==', 'open').get()]
      : await Promise.all([...visibleUserIds].map((userId) =>
        db.collection('tasks').where('userId', '==', userId).get()
      ));
    const count = snapshots.reduce((total, snapshot) => total + snapshot.docs.filter((document) => {
      const task = document.data();
      return task.status === 'open' &&
        task.taskType !== 'employee' &&
        task.dueAt &&
        new Date(task.dueAt).getTime() <= endOfToday.getTime();
    }).length, 0);
    return res.json({ count });
  } catch (error) {
    console.error('[Employee Tasks] Failed to load follow-up count:', error.message);
    return res.status(500).json({ error: 'Could not load follow-up count.' });
  }
});

export default router;
