#!/bin/bash
# Push carrier credentials to Vercel environment
# Run this once from the project-crm-main directory

set -e
echo "📦 Pushing carrier credentials to Vercel..."

add_env() {
  local KEY=$1
  local VALUE=$2
  echo "  → Adding $KEY"
  echo "$VALUE" | npx vercel env add "$KEY" production --force 2>&1 | tail -1
  echo "$VALUE" | npx vercel env add "$KEY" preview --force 2>&1 | tail -1
}

# APEX (TransVirtual portal for Apex carrier)
add_env "APEX_PORTAL_URL"   "https://portal.transvirtual.com"
add_env "APEX_USERNAME"     "sales@humefreight.com.au"
add_env "APEX_PASSWORD"     "Param@2025"
add_env "APEX_CUSTOMER"     "Hume Freight"
add_env "APEX_TIMEOUT_MS"   "45000"

# Northline
add_env "NORTHLINE_USERNAME" "8HUM02"
add_env "NORTHLINE_PASSWORD" "Param@2025"

# DXT (TransVirtual portal for DXT carrier)
add_env "DXT_AUTH_HEADER"         "10654|AEVMYUDYMK"
add_env "DXT_ACCOUNT_ID"          "10654"
add_env "DXT_API_KEY"             "AEVMYUDYMK"
add_env "DXT_PRICE_ESTIMATE_URL"  "https://api.transvirtual.com.au/Api/PriceEstimate"
add_env "DXT_CUSTOMER_NAME"       "Hume Freight"
add_env "DXT_PORTAL_URL"          "https://portal.transvirtual.com"
add_env "DXT_PORTAL_USERNAME"     "hume@dxt"
add_env "DXT_PORTAL_PASSWORD"     "Param@2025"
add_env "DXT_PORTAL_CUSTOMER"     "Hume Freight"

# Hunter
add_env "HUNTER_ACCOUNT_ID"          "HUMFRE"
add_env "HUNTER_API_KEY"             "55010JXXLFNZRLPW"
add_env "HUNTER_PRICE_ESTIMATE_URL"  "https://api.transvirtual.com.au/Api/PriceEstimate"
add_env "HUNTER_CUSTOMER_CODE"       "HUMFRE"
add_env "HUNTER_CUSTOMER_NAME"       "HUMFRE"
add_env "HUNTER_SERVICE_TYPE"        "RF"
add_env "HUNTER_TIMEOUT_MS"          "45000"
add_env "HUNTER_PORTAL_URL"          "https://portal.transvirtual.com"
add_env "HUNTER_PORTAL_USERNAME"     "humfre@hx"
add_env "HUNTER_PORTAL_PASSWORD"     "humfre26"
add_env "HUNTER_PORTAL_CUSTOMER"     "Hume Freight"

# EzySend / TFM
add_env "EZYSEND_USERNAME" "TFMHUM1"

# OneWorld
add_env "ONEWORLD_API_KEY"  "473faef7-0896-4897-b963-73cc996cfce1"
add_env "ONEWORLD_API_URL"  "https://api.oneworldcourier.com.au/api/v2.1/Quote"

# BigPost
add_env "BIGPOST_API_TOKEN" "vXadmemmu0SH6xmA-XN1YA"

echo ""
echo "✅ All carrier credentials pushed to Vercel!"
echo "⚡️ Triggering redeploy..."
npx vercel --prod --yes 2>&1 | tail -5
