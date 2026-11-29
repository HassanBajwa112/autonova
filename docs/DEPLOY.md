# Hosting

## What is deployed on Vercel

Only the **web app** (`web/`, a static Vite build). `web/vercel.json` rewrites every route to `index.html` for the single-page app, and answers `/api/*` with a clear 503 (`web/api/offline.js`) so the app shows a "Backend not connected" notice instead of failing oddly.

The public pages (home, fees, verify form, help) load. Signing in, registration and payments need the rest of the system:

| Part | Runs on Vercel? | Why |
|---|---|---|
| `web/` | Yes | Static files |
| `api/` | No | Long-running Express server with a blockchain indexer |
| MongoDB | No | Use MongoDB Atlas |
| Chain | No | Local Anvil only; a public deployment needs a testnet and a funded deployer |
| `fraud-service/` | No | Python process (the API falls back to rule-based scoring without it) |

## Connecting a real backend later

1. Host the API (Render, Railway or Fly.io), with MongoDB Atlas and a testnet RPC. Copy `api/.env.example`, set strong secrets, and deploy the contract with `npm run deploy -w contracts` against the testnet.
2. In `web/vercel.json`, replace the `/api/:path*` rewrite's destination with `https://<your-api-host>/api/:path*`. Cookies stay same-origin because the browser only talks to the Vercel domain.
3. Point the web app's chain config at the testnet (`web/src/wallet/config.ts`).
