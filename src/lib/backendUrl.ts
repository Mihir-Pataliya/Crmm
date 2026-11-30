import { Capacitor } from '@capacitor/core';

export function isMobileApp(): boolean {
  if (typeof window === 'undefined') return false;

  try {
    if (Capacitor.isNativePlatform()) return true;
    const platform = Capacitor.getPlatform();
    if (platform === 'android' || platform === 'ios') return true;
  } catch {
    // ignore
  }

  const protocol = window.location.protocol;
  const host = window.location.hostname;
  const port = window.location.port;

  const isCapacitorScheme = protocol === 'capacitor:' || protocol === 'ionic:';
  const hasAndroidBridge = Boolean((window as any).androidBridge);
  const hasIosBridge = Boolean((window as any).webkit?.messageHandlers?.bridge);
  const hasCapacitorGlobal = Boolean((window as any).Capacitor?.isNativePlatform?.());

  // Packaged local webview running inside native app (localhost without dev ports)
  const isPackagedLocal = (host === 'localhost' || host === '127.0.0.1') &&
    port !== '5173' &&
    port !== '3000' &&
    port !== '3001';

  return isCapacitorScheme || hasAndroidBridge || hasIosBridge || hasCapacitorGlobal || isPackagedLocal;
}

export function getBackendUrl(): string {
  // 1. Mobile native app environment (Android or iOS)
  if (isMobileApp()) {
    const configured = (
      import.meta.env.VITE_BACKEND_URL ||
      import.meta.env.VITE_API_URL
    ) as string | undefined;

    let trimmed = configured?.trim().replace(/\/$/, '');
    // Upgrade apex domain to canonical www domain to prevent 308 redirects that break mobile CORS
    if (trimmed === 'https://uwegrow.com.au' || trimmed === 'http://uwegrow.com.au') {
      trimmed = 'https://www.uwegrow.com.au';
    }

    if (trimmed && !trimmed.includes('localhost') && !trimmed.includes('127.0.0.1') && !trimmed.includes('ngrok')) {
      return trimmed;
    }
    return 'https://www.uwegrow.com.au';
  }

  // 2. Browser environment
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    const port = window.location.port;

    // Vite local development: user is explicitly visiting http://localhost:5173
    if ((host === 'localhost' || host === '127.0.0.1') && (port === '5173' || port === '3000')) {
      return 'http://localhost:3001';
    }

    // Deployed web environments:
    // If on apex domain uwegrow.com.au, ALWAYS route directly to canonical https://www.uwegrow.com.au
    // to prevent Vercel 308 redirects which strip Authorization headers per browser security specs.
    if (host === 'uwegrow.com.au') {
      return 'https://www.uwegrow.com.au';
    }

    return window.location.origin;
  }

  // 3. Fallback / SSR
  const envUrl = (
    import.meta.env.VITE_API_URL ||
    import.meta.env.VITE_BACKEND_URL
  ) as string | undefined;
  let normalized = envUrl?.trim().replace(/\/$/, '');
  if (normalized === 'https://uwegrow.com.au' || normalized === 'http://uwegrow.com.au') {
    normalized = 'https://www.uwegrow.com.au';
  }

  return normalized || 'https://www.uwegrow.com.au';
}


