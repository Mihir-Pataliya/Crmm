import { apiFetch } from './api';

export function parseError(err: unknown): { message: string; code?: string } {
  if (err instanceof Error) {
    return {
      message: err.message,
      code: (err as any).code
    };
  }
  if (typeof err === 'string') {
    return { message: err };
  }
  return { message: 'An unexpected error occurred' };
}

export async function apiFetchSafe(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const res = await apiFetch(input, init);
  if (!res.ok) {
    let errorMessage = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      errorMessage = data.error || errorMessage;
    } catch {
      // Could not parse error response
    }
    throw new Error(errorMessage);
  }
  return res;
}

export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  maxAttempts = 3,
  initialDelayMs = 1000
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err as Error;
      if (attempt === maxAttempts) break;

      const delay = initialDelayMs * Math.pow(2, attempt - 1);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }

  throw lastError;
}

// Global unhandled rejection handler
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    console.error('[Global] Unhandled promise rejection:', event.reason);
    // Dispatch custom event for error context to catch
    const errorEvent = new CustomEvent('app-error', {
      detail: {
        message: String(event.reason),
        severity: 'error',
        code: 'unhandled-rejection'
      }
    });
    window.dispatchEvent(errorEvent);
  });
}
