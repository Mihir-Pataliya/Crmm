import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { startAppUpdateWatcher } from './lib/appUpdateWatcher'
import { initCapacitorBackButton } from './lib/capacitorBackButton'

const microsoftAuthPayload = `${window.location.search}${window.location.hash}`;
const isMicrosoftPopupCallback =
  Boolean(window.opener) &&
  /[?#&](code|error|state)=/.test(microsoftAuthPayload);

if (isMicrosoftPopupCallback) {
  document.body.innerHTML = '<div style="font-family: system-ui, sans-serif; padding: 24px; color: #0f172a;">Completing Microsoft sign-in...</div>';
} else {
  startAppUpdateWatcher()
  initCapacitorBackButton()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
// Force Vercel rebuild
