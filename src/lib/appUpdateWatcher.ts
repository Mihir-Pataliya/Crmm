// ─── App update watcher ─────────────────────────────────────────────────────
// iOS "Add to Home Screen" web apps (and long-lived desktop tabs) resume
// from a frozen snapshot and never notice new deployments — users stay on
// an old build indefinitely ("mobile not getting updated"). This app has no
// service worker, so the watcher compares the ENTRY script of the RUNNING
// page against a no-store fetch of the deployed index.html:
//   • frozen-page restore (pageshow, persisted) → reload immediately
//   • any other detection → a small "tap to update" pill (never a surprise
//     reload mid-work)
// Skipped inside the native Capacitor shell (it loads the live site via
// capacitor.config server.url) and in local dev.
//
// IMPORTANT: the signature must be built from <script src> tags ONLY, on
// both sides. index.html also carries <link rel="modulepreload"> tags for
// /assets/*.js chunks — including those made the two sides permanently
// unequal and the pill reappeared after every update (bug, 2026-10-20).
import { isMobileApp } from './backendUrl';

const CHECK_EVERY_MS = 15 * 60 * 1000;
let updateShown = false;

/** Signature = the /assets/*.js files referenced by <script> tags,
 *  normalised to bare paths — the live DOM reports absolute URLs while
 *  index.html carries root-relative ones, and they must compare equal. */
function signatureFromScriptSrcs(srcs: string[]): string | null {
  const assets = srcs
    .map((s) => {
      const m = s.match(/\/assets\/[A-Za-z0-9._-]+\.js/);
      return m ? m[0] : null;
    })
    .filter((s): s is string => s !== null);
  if (assets.length === 0) return null;
  return [...new Set(assets)].sort().join('|');
}

function currentSignature(): string | null {
  const srcs = Array.from(document.querySelectorAll('script[src]')).map(
    (s) => (s as HTMLScriptElement).src,
  );
  return signatureFromScriptSrcs(srcs);
}

async function fetchDeployedSignature(): Promise<string | null> {
  try {
    const res = await fetch(`${window.location.origin}/?upd=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const srcs: string[] = [];
    const re = /<script[^>]+src="([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) srcs.push(m[1]);
    return signatureFromScriptSrcs(srcs);
  } catch {
    return null;
  }
}

/** Reload past any stale cached index.html by navigating to a ?v= variant
 *  of the current URL (React Router ignores unknown query params). */
function hardReload() {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('v', Date.now().toString());
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

function showUpdatePill() {
  if (updateShown || document.getElementById('crm-update-pill')) return;
  updateShown = true;
  const btn = document.createElement('button');
  btn.id = 'crm-update-pill';
  btn.textContent = 'New version available — tap to update';
  btn.style.cssText = [
    'position:fixed', 'left:50%', 'bottom:24px', 'transform:translateX(-50%)',
    'z-index:99999', 'background:#0f172a', 'color:#fff',
    'border:1px solid rgba(255,255,255,.25)', 'padding:10px 18px',
    'border-radius:999px', 'font:600 13px system-ui, sans-serif',
    'box-shadow:0 8px 24px rgba(0,0,0,.35)', 'cursor:pointer',
  ].join(';');
  btn.addEventListener('click', hardReload);
  document.body.appendChild(btn);
}

export function startAppUpdateWatcher() {
  if (typeof window === 'undefined') return;
  try {
    if (isMobileApp()) return; // native shell already loads the live site
  } catch { /* fall through */ }
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') return; // dev server
  if (!/^https?:$/.test(window.location.protocol)) return;

  const running = currentSignature();
  if (!running) return;

  const check = async (autoReload: boolean) => {
    const deployed = await fetchDeployedSignature();
    if (!deployed || deployed === running) return;
    if (autoReload) {
      // Reload at most once per deployed version, so a stale edge cache can
      // never trap the app in a reload loop.
      try {
        const key = `crm_upd_reloaded_${deployed}`;
        if (sessionStorage.getItem(key)) { showUpdatePill(); return; }
        sessionStorage.setItem(key, '1');
      } catch { /* storage unavailable — reload anyway */ }
      hardReload();
      return;
    }
    showUpdatePill();
  };

  setTimeout(() => { void check(false); }, 5000);
  setInterval(() => { void check(false); }, CHECK_EVERY_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void check(false);
  });
  // iOS home-screen apps resume frozen pages through pageshow(persisted) —
  // exactly the "stuck on the old version" path — so reload right away.
  window.addEventListener('pageshow', (e) => {
    if ((e as PageTransitionEvent).persisted) void check(true);
  });
}
