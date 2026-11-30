# WhatsApp bridge (OpenWA) — setup from scratch

GrowthCRM talks to WhatsApp through **OpenWA** (`rmyndharis/openwa`), a
self-hosted gateway that wraps WhatsApp in a REST API. The CRM server calls it
at `OPENWA_URL` (default `http://localhost:2785` in dev) with the header
`X-API-Key: $OPENWA_API_KEY`. Each CRM user gets their **own** OpenWA session
(`rep-<uid>`), so every rep pairs their own WhatsApp by QR from the CRM's
WhatsApp tab. Nothing about pairing is configured here by hand — sessions are
created automatically by the CRM server the first time a rep connects.

```
Rep browser → CRM server (Vercel) → OPENWA_URL (tunnel) → OpenWA container (Mac, :2785) → WhatsApp
```

## 1. Start the gateway (2 minutes)

Requires Docker Desktop on this Mac.

```bash
cd openwa
./setup.sh            # or: bash setup.sh
```

The script starts the container via `docker-compose.yml`, waits for
`GET /api/health`, then prints the API key OpenWA generated on first boot
(also stored in `openwa/data/.api-key`, readable via
`docker exec openwa-api cat /app/data/.api-key`). Dashboard: http://localhost:2785

All state — SQLite DB, paired sessions, media, the API key — lives in
`openwa/data/`. **Back that folder up**; lose it and every rep re-pairs.

## 2. Point the CRM server at it

- **Local dev:** add `OPENWA_API_KEY=<key>` to `server/.env` (the URL already
  defaults to `http://localhost:2785` outside production). Restart the server.
- **Production:** set two env vars on the CRM server (Vercel project):
  - `OPENWA_URL=https://<stable public host of the gateway>`
  - `OPENWA_API_KEY=<key>`
  Then redeploy.

## 3. Give production a STABLE address (the step that failed last time)

Production used to point at a free ngrok URL — free tunnels get a new random
address (or die) and take WhatsApp down with them. Pick one:

- **Cloudflare Tunnel (recommended, free):** install `cloudflared`, create a
  named tunnel, and route a subdomain you own (e.g. `wa.uwegrow.com.au`) to
  `http://localhost:2785`. The hostname never changes. Set `OPENWA_URL` to it.
- **ngrok paid (reserved domain):** same idea, fixed domain on a paid plan.
- **Move the gateway to a small VPS (most robust):** run this same compose
  file on an always-on server and skip tunnels entirely. A MacBook that sleeps
  takes every rep's WhatsApp down with it; a VPS doesn't.

Whatever you choose: the gateway must be reachable over HTTPS from the CRM
server, and **the API key is the only thing protecting it** — keep the tunnel
hostname + key private, and prefer minting a least-privilege OPERATOR key in
the OpenWA dashboard (API Keys) for the CRM instead of using the admin key.

## 4. Pair a rep

Open the CRM → WhatsApp tab → **Generate QR Code & Connect** → on the phone:
WhatsApp → Settings → Linked Devices → Link a Device → scan. Done once per
rep; the session persists across restarts. Logout from the same tab unpairs
only that rep.

## Troubleshooting

| Symptom | Meaning | Fix |
| --- | --- | --- |
| Tab shows red "bridge offline" | CRM server can't reach `OPENWA_URL` | Container running? (`docker ps`) Tunnel up? `curl $OPENWA_URL/api/health` |
| 401 from gateway calls | API key mismatch | Compare `OPENWA_API_KEY` with `docker exec openwa-api cat /app/data/.api-key` |
| QR never appears, bridge fine | Session engine slow/stuck | OpenWA dashboard → restart the `rep-…` session |
| Worked yesterday, dead today | Tunnel address changed or Mac slept | Use a stable tunnel (step 3); keep the Mac awake or move to a VPS |

Versions: stay on OpenWA ≥ v0.23.5 (a read-only key could previously steal
pairing QRs — fixed there); `latest` in the compose file tracks current.
Engine: default is fine; `ENGINE_TYPE` can switch between `baileys`
(browser-free) and `whatsapp-web.js` (Chromium) in `docker-compose.yml`.
