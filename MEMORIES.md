# Workspace Memories

This file persists preferences, patterns, and configurations across sessions.

## 👤 User Preferences & Workflow Rules
- **Git Push Protocol**: ALWAYS ask the user for explicit confirmation before pushing any code to git (`git push`). Never push automatically.

## 🛠️ Setup & Environment Constraints
- CRM frontend runs with Vite + React + TypeScript + Tailwind CSS.
- Twilio Softphone WebRTC integration via `src/contexts/DialerContext.tsx` and `src/components/Dialer.tsx`.
- Vitest unit tests: run with `npm test`.
- TypeScript verification: run with `npx tsc --noEmit`.
- Carrier rate integrations: InXpress, Apex Freight, Farlow Transport, Black Transport in `server/integrations/`.
