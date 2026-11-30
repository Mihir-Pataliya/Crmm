// ─── Android hardware back button (Capacitor shell) ─────────────────────────
// Without this, pressing Android's back button exits the app immediately
// from any screen. Standard native behaviour: walk back through the
// webview's history first; only exit when there is nowhere left to go.
// No-op on web and iOS (iOS has no hardware back button).
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';

let initialised = false;

export function initCapacitorBackButton() {
  if (initialised) return;
  initialised = true;
  if (!Capacitor.isNativePlatform()) return;
  if (Capacitor.getPlatform() !== 'android') return;
  void CapacitorApp.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) {
      window.history.back();
    } else {
      void CapacitorApp.exitApp();
    }
  });
}
