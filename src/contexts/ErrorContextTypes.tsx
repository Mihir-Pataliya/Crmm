import { createContext, type ReactNode } from 'react';

export interface ErrorEvent {
  id: string;
  message: string;
  code?: string;
  severity: 'info' | 'warning' | 'error';
  timestamp: number;
  action?: 'retry' | 'dismiss' | 'navigate';
  metadata?: Record<string, any>;
}

export interface ErrorContextType {
  errors: ErrorEvent[];
  addError: (err: Omit<ErrorEvent, 'id' | 'timestamp'>) => void;
  clearError: (id: string) => void;
  clearAll: () => void;
}

export const ErrorContext = createContext<ErrorContextType>({
  errors: [],
  addError: () => {},
  clearError: () => {},
  clearAll: () => {}
});

export type { ReactNode };
