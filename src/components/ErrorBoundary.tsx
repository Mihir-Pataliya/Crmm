import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCcw } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getBackendUrl } from '../lib/backendUrl';

interface Props {
  children?: ReactNode;
  fallbackName?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error in widget:', error, errorInfo);
    
    // Dispatch to centralized error tracking
    const backendUrl = getBackendUrl();
    apiFetch(`${backendUrl}/api/log-error`, {
      method: 'POST',
      body: JSON.stringify({
        error: error.message || error.toString(),
        componentStack: errorInfo.componentStack,
        widget: this.props.fallbackName || 'Unknown'
      })
    }).catch(err => console.error('Failed to log error to backend:', err));

    const win = window as unknown as { Sentry?: { captureException: (error: Error, options?: { extra: ErrorInfo }) => void } };
    if (win.Sentry) {
      win.Sentry.captureException(error, { extra: errorInfo });
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false, error: null });
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="bg-red-50/50 rounded-xl border border-red-100 flex flex-col items-center justify-center h-full min-h-[300px] p-6 text-center">
          <div className="w-12 h-12 bg-red-100 rounded-full flex items-center justify-center mb-3">
            <AlertTriangle className="text-red-500" size={24} />
          </div>
          <h3 className="font-bold text-red-900 mb-1">Widget Error</h3>
          <p className="text-xs text-red-600 mb-4 max-w-[200px]">
            The {this.props.fallbackName || 'widget'} encountered an unexpected error.
          </p>
          <button
            onClick={this.handleRetry}
            className="flex items-center gap-2 bg-white border border-red-200 text-red-700 hover:bg-red-50 px-4 py-2 rounded-lg text-sm font-bold transition-colors shadow-sm"
          >
            <RefreshCcw size={14} />
            Click to Retry
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
