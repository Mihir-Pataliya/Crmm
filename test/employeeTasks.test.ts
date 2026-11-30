import { describe, expect, it } from 'vitest';
import {
  normalizeEmployeeTaskInput,
  validateEmployeeTaskTransition
} from '../server/integrations/employeeTasks.js';

const validInput = {
  title: '  Prepare monthly report  ',
  description: '  Include open shipments.  ',
  priority: 'high',
  category: 'Operations',
  dueAt: '2026-07-14T23:59:00.000Z',
  assignedToId: 'employee-uid'
};

describe('employee task validation', () => {
  it('normalizes task text and accepts valid assignment details', () => {
    expect(normalizeEmployeeTaskInput(validInput)).toEqual({
      ...validInput,
      title: 'Prepare monthly report',
      description: 'Include open shipments.'
    });
  });

  it.each([
    [{ ...validInput, title: '   ' }, /title is required/i],
    [{ ...validInput, priority: 'critical' }, /priority/i],
    [{ ...validInput, dueAt: 'not-a-date' }, /due date/i],
    [{ ...validInput, assignedToId: 'bad/user' }, /employee/i]
  ])('rejects invalid input %#', (input, message) => {
    expect(() => normalizeEmployeeTaskInput(input)).toThrow(message);
  });

  it('allows only the employee progress sequence', () => {
    expect(() => validateEmployeeTaskTransition('to_do', 'in_progress')).not.toThrow();
    expect(() => validateEmployeeTaskTransition('in_progress', 'in_review')).not.toThrow();
    expect(() => validateEmployeeTaskTransition('to_do', 'completed')).toThrow();
    expect(() => validateEmployeeTaskTransition('in_review', 'completed')).toThrow();
  });
});
