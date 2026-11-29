# Hosting

AutoNova runs on three hosted pieces, all free tier:

| Piece | Where | Notes |
|---|---|---|
| Web app and API | **Vercel** (project `autonova`) | The API is one serverless function, `web/api/index.js`, bundled from `api/src/serverless.ts` by `npm run bundle:api`. The bundle is committed because Vercel needs the file to exist before its build starts: **rebuild and commit it after changing anything under `api/` or `shared/`**. `web/vercel.json` rewrites `/api/*` to it and everything else to the single-page app |
| Database | **Supabase** (project `autonova`) | See `docs/DATABASE.md` |
| Blockchain | **Sepolia** testnet | The contract is deployed with `npm run deploy:sepolia -w contracts` |

## Chain indexing without a background process

A serverless function cannot run a polling loop, so the indexer works on demand: a request that arrives when the last sync is more than 8 seconds old first syncs new contract events (up to 7 seconds), then answers. A lease row in the database (`indexer_lease`) stops several instances from indexing at once. Reads can therefore lag a new transaction by a few seconds; the web app already shows "updating your records" while that happens.

## Environment variables (Vercel project settings)

Set automatically by the project: `VITE_CHAIN_ID`, `VITE_RPC_URL`, `RPC_URL`, `CHAIN_ID`, `TRUST_PROXY`, `WEB_ORIGIN`, `PUBLIC_API_URL`.

Add yourself (secrets, type *Sensitive*):

| Name | Value |
|---|---|
| `DATABASE_URL` | Supabase pooler connection string (Project Settings > Database > Connection string > *Transaction pooler*, port 6543), with your database password |
| `JWT_SECRET` | 32+ random characters, e.g. `openssl rand -hex 32` |

Set after deploying the contract: `REGISTRY_ADDRESS` (the contract address) and `DEPLOY_BLOCK` (the block it was deployed in), both printed in `shared/deployments/sepolia.json`.

Optional: `ANTHROPIC_API_KEY` (assistant chat), `PINATA_JWT` (certificates on IPFS), `REGISTRAR_PRIVATE_KEY` (writes certificate metadata on-chain).

After changing a variable, redeploy (Deployments > Redeploy) so the function picks it up.

## Current deployment

- Contract `TaxTronRegistry` on Sepolia: `0x8E14433430f5B9E0B4C19A8c9Cc0E0F8128dbC95`, deployed in block 12239008 (`shared/deployments/sepolia.json`).
- Admin, inspector, treasury and registrar: the throwaway wallet `0x75C1fcb2d96eb5fF6a80230AbAe459b0b852dbEB`.

## Deploying the contract to Sepolia

1. A throwaway admin wallet lives in `contracts/.env.sepolia` (git-ignored). It is the contract's admin, inspector, treasury and registrar. Fund its address with free Sepolia ETH from a faucet.
2. `npm run deploy:sepolia -w contracts` deploys and writes `shared/deployments/sepolia.json`.
3. Import the wallet's private key into MetaMask (*Import account*) and switch to Sepolia. That account is the admin console's on-chain wallet.

## The hosted admin login

Sign in at `/staff/sign-in` with the email and password stored in `api/.env.production` (git-ignored). The Supabase `users` table holds only the password hash. Create more staff from the console's Users page.

## Database connection rules on Vercel (hard-won)

The hosted function talks to Supabase through its *transaction pooler*. Three rules, all set in `api/src/serverless.ts`:

- **One connection, one query at a time** (`max: 1`, `maxPipeline: 0`). If a second query is sent behind the first on the same connection, the pooler never answers and the request hangs until Vercel's 30-second limit. (`maxPipeline: 1` is *not* enough: postgres.js still sends one extra.)
- **No background work after the response.** A function is frozen once it answers, so on-demand indexing finishes (within an 8-second budget) before the response is sent.
- **Fresh pool after idle**, but only when no other request is running in the instance (instances serve several requests at once).

If requests ever start timing out again, set `DB_DEBUG` to `1` in the Vercel project, redeploy, and read the runtime logs: every statement is logged as it is sent, so the last one logged is the one stuck. Set it back to `0` afterwards.

## Demo data (five registered cars)

Three Sepolia wallets are used for demos: the admin (also the contract's inspector and treasury) and two customers. Their keys live in the git-ignored `contracts/.env.sepolia` and `api/.env.demo`. From the project folder:

```bash
bash scripts/demo-show-accounts.sh   # prints the three accounts and the keys to import into MetaMask
bash scripts/demo-fund-sepolia.sh    # sends test ETH from the admin wallet to the two customers
bash scripts/demo-seed-sepolia.sh    # applies, approves on-chain and pays for five cars (3 + 2); safe to re-run
```

`api/scripts/demo-seed.ts` does the work through the real API and contract, exactly as the web app does, so it is also a end-to-end check of the hosted system. Run it against a local stack by giving it local keys (see its header).

## Limits to know about

- Free Sepolia RPCs rate-limit; heavy use may need a keyed provider (Alchemy, Infura) in `RPC_URL` and `VITE_RPC_URL`.
- Rate limiting is per function instance.
- The fraud-detection service (Python) is not hosted; the API falls back to rule-based scoring.
