// server/env.js — environment bootstrap (side-effect module).
//
// Loads the project .env files into process.env BEFORE any other server module
// is evaluated. server/index.js imports this file first; because ES module
// imports are resolved and evaluated in order (always before the importer's
// own body runs), this executes before route modules such as
// server/routes/twilio.js snapshot env values at module scope (TWILIO_CONFIG).
//
// Precedence: root .env first, then server/.env. A later file only overrides
// a key when its value is non-empty — an empty `KEY=` line never blanks a
// value that is already set (from the earlier file or the real environment).
import fs from 'fs';
import path from 'path';

function cleanEnvVal(val) {
  if (!val) return '';
  let str = String(val).trim();
  while ((str.startsWith('"') && str.endsWith('"')) || (str.startsWith("'") && str.endsWith("'"))) {
    str = str.slice(1, -1).trim();
  }
  return str;
}

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const envContent = fs.readFileSync(filePath, 'utf8');
  envContent.split('\n').forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) return;
    const idx = trimmed.indexOf('=');
    const key = trimmed.slice(0, idx).trim();
    const val = cleanEnvVal(trimmed.slice(idx + 1));
    if (!key) return;
    // Never let an empty value clobber an already-set non-empty value.
    if (val === '' && process.env[key]) return;
    process.env[key] = val;
  });
}

// Root .env first, then server/.env (non-empty values win).
loadEnvFile(path.join(process.cwd(), '.env'));
loadEnvFile(path.join(process.cwd(), 'server', '.env'));

if (process.env.npm_lifecycle_event === 'dev:all') {
  process.env.CRM_FIREBASE_MODE = 'emulator';
}
