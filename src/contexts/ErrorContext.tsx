import { useState, useCallback, type ReactNode } from 'react';
import { apiFetch } from '../lib/api';
import { getBackendUrl } from '../lib/backendUrl';
import { ErrorContext, type ErrorEvent } from './ErrorContextTypes';

export function ErrorProvider({ children }: { children: ReactNode }) {
  const [errors, setErrors] = useState<ErrorEvent[]>([]);

  const clearError = useCallback((id: string) => {
    setErrors(prev => prev.filter(e => e.id !== id));
  }, []);

  const clearAll = useCallback(() => setErrors([]), []);

  const addError = useCallback((err: Omit<ErrorEvent, 'id' | 'timestamp'>) => {
    const id = crypto.randomUUID();
    const event: ErrorEvent = { ...err, id, timestamp: Date.now() };
    setErrors(prev => [...prev, event]);

    // Auto-clear info/warning after 5s
    if (err.severity !== 'error') {
      setTimeout(() => clearError(id), 5000);
    }

    // Log error to backend
    if (err.severity === 'error') {
      logErrorToBackend(event).catch(console.error);
    }
  }, [clearError]);

  return (
    <ErrorContext.Provider value={{ errors, addError, clearError, clearAll }}>
      {children}
    </ErrorContext.Provider>
  );
}

async function logErrorToBackend(event: ErrorEvent) {
  const backendUrl = getBackendUrl();
  try {
    await apiFetch(`${backendUrl}/api/log-error`, {
      method: 'POST',
      body: JSON.stringify({
        message: event.message,
        code: event.code,
        severity: event.severity,
        metadata: event.metadata,
        url: window.location.href,
        timestamp: event.timestamp
      })
    });
  } catch (err) {
    console.error('[ErrorContext] Failed to log error to backend:', err);
  }
}
