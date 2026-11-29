# AutoNova API

TypeScript · Express 5 · Zod · Mongoose · viem. Runs on `http://localhost:4000` with its own database (`taxtron_v2`).

## Design rules

1. **The blockchain is the source of truth.** Vehicles, tax payments and transfers are read models written only by the chain indexer (`src/chain/`) from contract events. No route lets a browser mark anything approved, paid or transferred.
2. **The API never approves on its own.** An inspector calls `POST /applications/:id/prepare-approval` to reserve a plate and get the exact `approveInspection` arguments, then signs that transaction with their own wallet. The contract checks their role.
3. **Roles come from the database,** re-read on every request, so deactivation applies immediately. The session is an httpOnly, SameSite=Strict cookie (no tokens in `localStorage`).
4. **Every input is validated with Zod** and unknown fields are dropped, which blocks mass assignment.
5. **No personal data leaves without a reason.** Public endpoints return none, other citizens see masked names and CNICs, and logs redact PII.

## Running

```bash
cp api/.env.example api/.env   # then set JWT_SECRET and SEED_STAFF_PASSWORD
npm run chain                  # terminal 1: local chain
npm run deploy:local           # once per fresh chain
npm run api:seed               # staff accounts + vehicle catalog
npm run api:dev                # terminal 2: API with reload
npm run smoke                  # full journey against the running API and chain
npm run api:test               # 49 tests (uses a throwaway MongoDB database)
```

Seeded staff (password = `SEED_STAFF_PASSWORD`): `admin@taxtron.local` (wallet account 0, admin + inspector on-chain) and `inspector@taxtron.local` (account 4, inspector on-chain).

Optional: set `PINATA_JWT` to store certificates on IPFS (otherwise the API serves them), and `ANTHROPIC_API_KEY` to enable the help assistant.

## Endpoints

| Area | Route | Who |
|---|---|---|
| Health | `GET /api/health` | anyone |
| Public | `GET /api/public/pricing`, `GET /api/public/verify/:plate` | anyone |
| Auth | `GET /auth/nonce`, `POST /auth/wallet`, `POST /auth/register`, `POST /auth/staff-login`, `POST /auth/logout`, `GET /auth/me` | anyone / signed in |
| Catalog | `GET /api/catalog/:chassisNumber` | signed in |
| Appointments | `GET /api/appointments/calendar`, `GET /api/appointments/slots?date=`, `GET /api/appointments` | signed in / staff |
| Applications | `POST /api/applications`, `GET /mine`, `GET /:id`, `DELETE /:id` | citizen |
| | `GET /api/applications`, `POST /:id/prepare-approval`, `POST /:id/reject` | staff |
| Vehicles | `GET /api/vehicles/mine`, `GET /:tokenId`, `GET /:tokenId/tax` | owner or staff |
| Transfers | `GET /api/transfers/recipient?cnic=`, `GET /mine`, `GET /vehicle/:tokenId`, `GET /api/transfers` | citizen / staff |
| Admin | `GET /api/admin/stats` | staff |
| | `GET /users`, `POST /staff`, `PATCH /users/:id`, `POST /catalog` | admin |
| Certificates | `GET /api/certificates/:tokenId/metadata.json`, `/image.svg` | anyone (NFT metadata) |
| Assistant | `GET /api/chat/status`, `POST /api/chat` | anyone (rate limited) |

Errors always look like `{ "error": { "code", "message", "details?" } }`. `message` is safe to show to users.
