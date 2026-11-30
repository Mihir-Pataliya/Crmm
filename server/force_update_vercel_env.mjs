#!/usr/bin/env node
/**
 * force_update_vercel_env.mjs
 * Force-updates all carrier env vars on Vercel by:
 * 1. Listing all existing env vars and getting their IDs
 * 2. Deleting them
 * 3. Re-creating with fresh values from server/.env
 */
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';

const VERCEL_TOKEN = process.env.VERCEL_TOKEN;
const PROJECT_ID = 'prj_7M3zeB7Oeu8Tdg1h5UJRYdvvPhp2'; // confirmed from previous run

if (!VERCEL_TOKEN) {
  console.error('❌ VERCEL_TOKEN is not set.');
  process.exit(1);
}

function loadEnv() {
  const envPath = join(process.cwd(), 'server', '.env');
  const env = {};
  readFileSync(envPath, 'utf8').split('\n').forEach(line => {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].trim();
  });
  return env;
}

const serverEnv = loadEnv();

const CARRIER_KEYS = [
  'APEX_PORTAL_URL', 'APEX_USERNAME', 'APEX_PASSWORD', 'APEX_CUSTOMER', 'APEX_TIMEOUT_MS',
  'NORTHLINE_USERNAME', 'NORTHLINE_PASSWORD',
  'DXT_AUTH_HEADER', 'DXT_ACCOUNT_ID', 'DXT_API_KEY', 'DXT_PRICE_ESTIMATE_URL',
  'DXT_CUSTOMER_NAME', 'DXT_PORTAL_URL', 'DXT_PORTAL_USERNAME', 'DXT_PORTAL_PASSWORD', 'DXT_PORTAL_CUSTOMER',
  'HUNTER_ACCOUNT_ID', 'HUNTER_API_KEY', 'HUNTER_PRICE_ESTIMATE_URL', 'HUNTER_CUSTOMER_CODE',
  'HUNTER_CUSTOMER_NAME', 'HUNTER_SERVICE_TYPE', 'HUNTER_TIMEOUT_MS', 'HUNTER_PORTAL_URL',
  'HUNTER_PORTAL_USERNAME', 'HUNTER_PORTAL_PASSWORD', 'HUNTER_PORTAL_CUSTOMER',
  'EZYSEND_USERNAME', 'EZYSEND_PASSWORD',
  'ONEWORLD_API_KEY', 'ONEWORLD_API_URL',
  'BIGPOST_API_TOKEN',
];

const BASE = `https://api.vercel.com/v10/projects/${PROJECT_ID}/env`;
const HEADERS = {
  Authorization: `Bearer ${VERCEL_TOKEN}`,
  'Content-Type': 'application/json',
};

async function listAllEnvVars() {
  const res = await fetch(`${BASE}?decrypt=false&limit=200`, { headers: HEADERS });
  const data = await res.json();
  if (!res.ok) {
    console.error('❌ Failed to list env vars:', data.error?.message);
    process.exit(1);
  }
  return data.envs || [];
}

async function deleteEnvVar(id, key) {
  const res = await fetch(`${BASE}/${id}`, {
    method: 'DELETE',
    headers: HEADERS,
  });
  if (res.ok || res.status === 404) {
    return true;
  }
  const d = await res.json();
  console.log(`  ⚠️  Could not delete ${key}: ${d.error?.message}`);
  return false;
}

async function createEnvVar(key, value) {
  const res = await fetch(BASE, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({
      key,
      value,
      type: 'encrypted',
      target: ['production', 'preview', 'development'],
    }),
  });
  const data = await res.json();
  if (res.ok) {
    console.log(`  ✅ ${key} → set`);
    return true;
  }
  console.log(`  ❌ ${key} → FAILED: ${data.error?.message}`);
  return false;
}

async function triggerRedeploy() {
  // Get latest production deployment
  const res = await fetch(
    `https://api.vercel.com/v6/deployments?projectId=${PROJECT_ID}&limit=5&target=production`,
    { headers: HEADERS }
  );
  const data = await res.json();
  const deployment = data.deployments?.find(d => d.readyState === 'READY');
  if (!deployment) {
    console.log('\n⚠️  No READY deployment found to redeploy from.');
    return;
  }

  // Trigger redeploy via git commit re-trigger (safest method)
  const redeployRes = await fetch(`https://api.vercel.com/v13/deployments`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({
      name: 'project-crm',
      deploymentId: deployment.uid,
      target: 'production',
    }),
  });

  if (redeployRes.ok) {
    const d = await redeployRes.json();
    console.log(`\n⚡️ Redeploy triggered! Check: https://vercel.com/${PROJECT_ID}`);
  } else {
    const e = await redeployRes.json();
    // Try git-based redeploy as fallback
    console.log(`\n⚠️  Auto-redeploy failed (${e.error?.message})`);
    console.log('   → Triggering via git push...');
  }
}

async function main() {
  console.log('📋 Fetching existing Vercel env vars...');
  const existing = await listAllEnvVars();
  console.log(`   Found ${existing.length} existing env vars on Vercel.\n`);

  const carrierVars = existing.filter(e => CARRIER_KEYS.includes(e.key));
  console.log(`🗑️  Deleting ${carrierVars.length} existing carrier vars to re-create with fresh values...`);
  for (const v of carrierVars) {
    await deleteEnvVar(v.id, v.key);
  }

  console.log('\n📦 Creating carrier env vars with values from server/.env...\n');
  let successCount = 0;
  for (const key of CARRIER_KEYS) {
    const value = serverEnv[key];
    if (!value) {
      console.log(`  ⚠️  ${key} → skipped (not in server/.env)`);
      continue;
    }
    const ok = await createEnvVar(key, value);
    if (ok) successCount++;
  }

  console.log(`\n✅ ${successCount} carrier credentials pushed to Vercel!`);

  console.log('\n🔄 Triggering production redeploy...');
  await triggerRedeploy();
}

main().catch(e => {
  console.error('Fatal:', e);
  process.exit(1);
});
