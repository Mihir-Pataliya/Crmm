import { apiFetch } from '../lib/api';

export type EmployeeTaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type EmployeeTaskStatus = 'to_do' | 'in_progress' | 'in_review' | 'completed';

export interface EmployeeTask {
  id: string;
  taskType: 'employee';
  title: string;
  description: string;
  priority: EmployeeTaskPriority;
  category: string;
  dueAt: string;
  assignedToId: string;
  assignedToName: string;
  assignedToEmail: string;
  assignedById: string;
  assignedByName: string;
  assignedAt: string;
  createdAt: string;
  updatedAt: string;
  status: EmployeeTaskStatus;
  completedAt?: string | null;
}

export interface EmployeeTaskMember {
  uid: string;
  name: string;
  email: string;
  role: string;
  status: string;
}

export interface EmployeeTaskComment {
  id: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface EmployeeTaskInput {
  title: string;
  description: string;
  priority: EmployeeTaskPriority;
  category: string;
  dueAt: string;
  assignedToId: string;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, init);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`Task service returned invalid JSON (HTTP ${response.status}).`);
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(`Task service returned an invalid response (HTTP ${response.status}).`);
  }
  const result = payload as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof result.error === 'string' ? result.error : `Task request failed with HTTP ${response.status}.`);
  }
  return payload as T;
}

export async function loadEmployeeTaskMembers(): Promise<EmployeeTaskMember[]> {
  const result = await requestJson<{ employees: EmployeeTaskMember[] }>('/api/employee-tasks/employees');
  return result.employees;
}

export async function loadFollowUpDueCount(): Promise<number> {
  const result = await requestJson<{ count: number }>('/api/employee-tasks/follow-up-count');
  return result.count;
}

export async function createEmployeeTask(input: EmployeeTaskInput): Promise<EmployeeTask> {
  const result = await requestJson<{ task: EmployeeTask }>('/api/employee-tasks', {
    method: 'POST',
    body: JSON.stringify(input)
  });
  return result.task;
}

export async function updateEmployeeTask(id: string, input: EmployeeTaskInput): Promise<EmployeeTask> {
  const result = await requestJson<{ task: EmployeeTask }>(`/api/employee-tasks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input)
  });
  return result.task;
}

export async function deleteEmployeeTask(id: string): Promise<void> {
  await requestJson<{ success: boolean }>(`/api/employee-tasks/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
}

export async function updateEmployeeTaskStatus(id: string, status: EmployeeTaskStatus): Promise<EmployeeTask> {
  const result = await requestJson<{ task: EmployeeTask }>(
    `/api/employee-tasks/${encodeURIComponent(id)}/status`,
    { method: 'PATCH', body: JSON.stringify({ status }) }
  );
  return result.task;
}

export async function reviewEmployeeTask(
  id: string,
  decision: 'approve' | 'reject',
  comment: string
): Promise<EmployeeTask> {
  const result = await requestJson<{ task: EmployeeTask }>(
    `/api/employee-tasks/${encodeURIComponent(id)}/review`,
    { method: 'PATCH', body: JSON.stringify({ decision, comment }) }
  );
  return result.task;
}

export async function addEmployeeTaskComment(id: string, text: string): Promise<EmployeeTaskComment> {
  const result = await requestJson<{ comment: EmployeeTaskComment }>(
    `/api/employee-tasks/${encodeURIComponent(id)}/comments`,
    { method: 'POST', body: JSON.stringify({ text }) }
  );
  return result.comment;
}
