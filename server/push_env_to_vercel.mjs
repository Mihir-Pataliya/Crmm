#!/usr/bin/env node
/**
 * push_env_to_vercel.mjs
 * 
 * Pushes all carrier credentials from server/.env to Vercel.
 * 
 * USAGE (one command):
 *   VERCEL_TOKEN=<your_token> node server/push_env_to_vercel.mjs
 * 
 * Get your token from: https://vercel.com/account/tokens
 *   1. Go to https://vercel.com/account/tokens
 *   2. Click "Create" → name it anything → copy the token
 *   3. Run the command above
 */
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';

// Load server/.env manually
function loadEnv() {
  const envPath = join(process.cwd(), 'server', '.env');
  if (!existsSync(envPath)) {
    console.error('❌ server/.env not found. Run this from project-crm-main directory.');
    process.exit(1);
  }
  const env = {};
  readFileSync(envPath, 'utf8').split('\n').forEach(line => {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].trim();
  });
  return env;
}

const env = loadEnv();
const VERCEL_TOKEN = process.env.VERCEL_TOKEN;
let PROJECT_ID = null;
let TEAM_ID = null;

if (!VERCEL_TOKEN) {
  console.error('❌ VERCEL_TOKEN is not set.');
  console.error('   Get your token from: https://vercel.com/account/tokens');
  console.error('   Then run:  VERCEL_TOKEN=xxxxx node server/push_env_to_vercel.mjs');
  process.exit(1);
}

const CARRIER_KEYS = [
  'APEX_PORTAL_URL',
  'APEX_USERNAME',
  'APEX_PASSWORD',
  'APEX_CUSTOMER',
  'APEX_TIMEOUT_MS',
  'NORTHLINE_USERNAME',
  'NORTHLINE_PASSWORD',
  'DXT_AUTH_HEADER',
  'DXT_ACCOUNT_ID',
  'DXT_API_KEY',
  'DXT_PRICE_ESTIMATE_URL',
  'DXT_CUSTOMER_NAME',
  'DXT_PORTAL_URL',
  'DXT_PORTAL_USERNAME',
  'DXT_PORTAL_PASSWORD',
  'DXT_PORTAL_CUSTOMER',
  'HUNTER_ACCOUNT_ID',
  'HUNTER_API_KEY',
  'HUNTER_PRICE_ESTIMATE_URL',
  'HUNTER_CUSTOMER_CODE',
  'HUNTER_CUSTOMER_NAME',
  'HUNTER_SERVICE_TYPE',
  'HUNTER_TIMEOUT_MS',
  'HUNTER_PORTAL_URL',
  'HUNTER_PORTAL_USERNAME',
  'HUNTER_PORTAL_PASSWORD',
  'HUNTER_PORTAL_CUSTOMER',
  'EZYSEND_USERNAME',
  'EZYSEND_PASSWORD',
  'ONEWORLD_API_KEY',
  'ONEWORLD_API_URL',
  'BIGPOST_API_TOKEN',
  // Also TFM/EzySend extras if present
  'TFM_USERNAME',
  'TFM_PASSWORD',
  'TFM_ACCOUNT',
  'LOCALFREIGHT_USERNAME',
  'LOCALFREIGHT_PASSWORD',
];

async function upsertEnvVar(key, value, targets = ['production', 'preview']) {
  if (!value) {
    console.log(`  ⚠️  Skipping ${key} — not found in server/.env`);
    return;
  }

  const baseUrl = `https://api.vercel.com/v10/projects/${PROJECT_ID}/env`;
  const teamQuery = TEAM_ID ? `?teamId=${TEAM_ID}` : '';

  // First try to create, then patch if exists
  const body = JSON.stringify({
    key,
    value,
    type: 'encrypted',
    target: targets,
  });

  const res = await fetch(`${baseUrl}${teamQuery}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${VERCEL_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body,
  });

  if (res.ok) {
    console.log(`  ✅ ${key} → added`);
    return;
  }

  const data = await res.json();
  if (data.error?.code === 'ENV_ALREADY_EXISTS' || res.status === 409) {
    // Patch existing
    // Need to find the env var ID first
    const listRes = await fetch(`${baseUrl}${teamQuery}`, {
      headers: { Authorization: `Bearer ${VERCEL_TOKEN}` },
    });
    const listData = await listRes.json();
    const existing = listData.envs?.find(e => e.key === key);
    if (existing?.id) {
      const patchRes = await fetch(`${baseUrl}/${existing.id}${teamQuery}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${VERCEL_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ value, target: targets, type: 'encrypted' }),
      });
      if (patchRes.ok) {
        console.log(`  🔄 ${key} → updated`);
      } else {
        const pe = await patchRes.json();
        console.log(`  ❌ ${key} patch failed: ${pe.error?.message}`);
      }
    }
    return;
  }

  console.log(`  ❌ ${key} → FAILED: ${data.error?.message || res.status}`);
}

async function triggerRedeploy() {
  // Get latest deployment ID
  const teamQuery = TEAM_ID ? `?teamId=${TEAM_ID}` : '';
  const res = await fetch(
    `https://api.vercel.com/v6/deployments?projectId=${PROJECT_ID}&limit=1&target=production${teamQuery.replace('?','&')}`,
    { headers: { Authorization: `Bearer ${VERCEL_TOKEN}` } }
  );
  const data = await res.json();
  const deploymentId = data.deployments?.[0]?.uid;
  if (!deploymentId) {
    console.log('⚠️  Could not find latest deployment to redeploy');
    return;
  }

  const redeployRes = await fetch(`https://api.vercel.com/v13/deployments?${teamQuery.slice(1)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${VERCEL_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ deploymentId, target: 'production', meta: { action: 'redeploy' } }),
  });

  if (redeployRes.ok) {
    const d = await redeployRes.json();
    console.log(`\n⚡️ Redeploy triggered! URL: https://${d.url}`);
  } else {
    const e = await redeployRes.json();
    console.log(`\n⚠️  Redeploy failed: ${e.error?.message}. Please redeploy manually from Vercel Dashboard.`);
  }
}

async function discoverProject() {
  // Try to find project by name across all teams
  const res = await fetch('https://api.vercel.com/v9/projects?limit=100', {
    headers: { Authorization: `Bearer ${VERCEL_TOKEN}` },
  });
  const data = await res.json();
  
  if (!res.ok) {
    console.error(`❌ Could not list projects: ${data.error?.message}`);
    process.exit(1);
  }

  // Find the project-crm project (matches project-crm or project-crm-*)
  const project = (data.projects || []).find(p => 
    p.name === 'project-crm' || p.name.startsWith('project-crm')
  );
  
  if (!project) {
    // Try with team
    const teamsRes = await fetch('https://api.vercel.com/v2/teams', {
      headers: { Authorization: `Bearer ${VERCEL_TOKEN}` },
    });
    const teamsData = await teamsRes.json();
    for (const team of (teamsData.teams || [])) {
      const tRes = await fetch(`https://api.vercel.com/v9/projects?limit=100&teamId=${team.id}`, {
        headers: { Authorization: `Bearer ${VERCEL_TOKEN}` },
      });
      const tData = await tRes.json();
      const p = (tData.projects || []).find(p => 
        p.name === 'project-crm' || p.name.startsWith('project-crm')
      );
      if (p) {
        PROJECT_ID = p.id;
        TEAM_ID = team.id;
        console.log(`✅ Found project "${p.name}" (ID: ${p.id}) in team "${team.name}"`);
        return;
      }
    }
    console.error('❌ Could not find project-crm in your Vercel account.');
    console.error('   Make sure your VERCEL_TOKEN has access to the project.');
    process.exit(1);
  }

  PROJECT_ID = project.id;
  console.log(`✅ Found project "${project.name}" (ID: ${project.id})`);
}

async function main() {
  console.log('🔍 Discovering Vercel project...');
  await discoverProject();

  console.log('\n📦 Pushing carrier credentials to Vercel...\n');
  
  for (const key of CARRIER_KEYS) {
    const value = env[key] || process.env[key];
    await upsertEnvVar(key, value);
  }

  console.log('\n🔄 Triggering production redeploy...');
  await triggerRedeploy();
  console.log('\n✅ Done! Carrier credentials are live on Vercel.');
  console.log('   In ~2 minutes, visit: https://project-crm-plum.vercel.app');
  console.log('   Click "Rate Quoting" → "Warm Carriers" — they should log in! 🎉');
}

main().catch(e => {
  console.error('Fatal error:', e);
  process.exit(1);
});
