#!/usr/bin/env bash
# GrowthCRM — OpenWA one-shot setup (macOS)
#
# Starts the OpenWA WhatsApp gateway, waits until it is healthy, then prints
# the generated API key and the exact env values the CRM server needs.
# Safe to re-run any time (it just re-reads the key).
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v docker >/dev/null 2>&1; then
  echo "x Docker not found. Install Docker Desktop first:"
  echo "  https://www.docker.com/products/docker-desktop/"
  exit 1
fi

echo "-> Starting OpenWA..."
docker compose up -d

echo "-> Waiting for OpenWA to become healthy..."
for i in $(seq 1 30); do
  if curl -fsS http://localhost:2785/api/health >/dev/null 2>&1; then
    echo "OK OpenWA is up: $(curl -s http://localhost:2785/api/health)"
    break
  fi
  if [ "$i" = "30" ]; then
    echo "x OpenWA did not come up. Inspect with: docker logs openwa-api"
    exit 1
  fi
  sleep 2
done

echo "-> Reading the generated admin API key..."
API_KEY="$(docker exec openwa-api cat /app/data/.api-key 2>/dev/null || true)"
if [ -z "$API_KEY" ]; then
  echo "x Could not read /app/data/.api-key yet — wait a few seconds and re-run this script."
  exit 1
fi

cat <<EOF

============================================================
  OpenWA is running. Dashboard: http://localhost:2785

  API key (keep it secret):
  $API_KEY

  1) LOCAL dev — add to server/.env (OPENWA_URL defaults to
     http://localhost:2785 outside production, so only the key is needed):

     OPENWA_API_KEY=$API_KEY

  2) PRODUCTION — set in the CRM server's environment (Vercel):

     OPENWA_URL=https://<your-stable-tunnel-host>
     OPENWA_API_KEY=$API_KEY

  3) Then restart/redeploy the CRM server, open the WhatsApp tab,
     tap "Generate QR Code & Connect", and scan with your phone.
     Every rep pairs their OWN WhatsApp this way (per-rep sessions).
============================================================
EOF
