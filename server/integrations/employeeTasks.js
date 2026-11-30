export const EMPLOYEE_TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'];
export const EMPLOYEE_TASK_STATUSES = ['to_do', 'in_progress', 'in_review', 'completed'];

export function normalizeEmployeeTaskInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Task details are required.');
  }

  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  const priority = typeof input.priority === 'string' ? input.priority : '';
  const category = typeof input.category === 'string' ? input.category.trim() : '';
  const dueAt = typeof input.dueAt === 'string' ? input.dueAt.trim() : '';
  const assignedToId = typeof input.assignedToId === 'string' ? input.assignedToId.trim() : '';

  if (!title || title.length > 200) throw new Error('Task title is required and must be 200 characters or fewer.');
  if (description.length > 5000) throw new Error('Task description must be 5000 characters or fewer.');
  if (!EMPLOYEE_TASK_PRIORITIES.includes(priority)) throw new Error('Select a valid task priority.');
  if (!category || category.length > 100) throw new Error('Task category is required and must be 100 characters or fewer.');
  if (!dueAt || !Number.isFinite(Date.parse(dueAt))) throw new Error('Enter a valid task due date.');
  if (!assignedToId || assignedToId.length > 128 || assignedToId.includes('/')) {
    throw new Error('Select a valid employee.');
  }

  return { title, description, priority, category, dueAt, assignedToId };
}

export function validateEmployeeTaskTransition(currentStatus, nextStatus) {
  const allowedNext = {
    to_do: 'in_progress',
    in_progress: 'in_review'
  };
  if (allowedNext[currentStatus] !== nextStatus) {
    throw new Error('Tasks can only move from To Do to In Progress, then In Review.');
  }
}
