# AutoNova audit and revamp plan

Audit date: 2026-11-28 · Branch: `revamp/modernization` · Bar: final-year project / demo (local or public testnet, no real money)

**Status: all findings below are addressed on this branch. See "Progress" in section 7 and [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md).** One action remains with the repository owner: rotate every credential that was committed to GitHub (S-1).

AutoNova keeps the same idea throughout: citizens register vehicles, inspectors approve them, fees and annual tax are paid on-chain, ownership transfers are recorded, and each vehicle gets an NFT certificate. This document covers what is wrong today and how the revamp fixes it.

Severity scale: **Critical**: anyone can break the system's core promise. **High**: a serious bug or exposure. **Medium**: a correctness or quality problem. **Low**: cleanup.

---

## 1. Summary

| Area | Critical | High | Medium | Verdict |
|---|---|---|---|---|
| Smart contracts | 3 | 3 | 4 | The chain does not enforce the rules, so it adds no trust today |
| Backend API | 4 | 4 | 4 | Most admin actions need no login, and user tokens work as admin tokens |
| Secrets and config | 1 | 2 | 1 | Live keys committed to GitHub and shipped to the browser |
| Frontend / UX | 0 | 3 | 6 | Works for the happy path, but is fragile, inconsistent and inaccessible |
| Feasibility / ops | 0 | 2 | 3 | Discontinued toolchain, no tests, hard to run |

**Headline:** a user can approve their own inspection, register a vehicle for free and mint someone else's certificate, all without admin access. These are confirmed (section 3.1). For a project whose pitch is "blockchain makes this trustworthy", these are the first things an examiner will probe.

---

## 2. Smart contracts (`backend/contracts/`)

### Critical
- **C-1. Anyone can register any vehicle, at any price.** `VehicleRegistration.registerVehicle` is public. It accepts the inspection ID, all vehicle data, the registration number and **the fee amount itself** from the caller (`require(msg.value >= _registrationFee)`). Admin approval is never checked on-chain. Anyone can call it with `_registrationFee = 0`.
- **C-2. Anyone can mint any vehicle's certificate.** `VehicleNFT.mintVehicleNFT` has no access control. An attacker can mint the certificate for someone else's inspection ID to their own address, and `nftMinted` then blocks the real owner forever.
- **C-3. Annual tax can only ever be paid once.** `taxPaid` is a single bool per vehicle with no year, so after year one the vehicle shows "paid" forever and `payTax` reverts with "Tax already paid".

### High
- **H-1. Tax is paid in wei, not money.** Admin sets `6000` and the user pays 6000 wei, which is effectively zero. The registration fee uses a hardcoded `PKR × 0.000001 ETH` in the frontend. There is no single, explicit pricing rule.
- **H-2. Two sources of truth for ownership.** `transferOwnership` on the registry doesn't move the NFT, and the NFT can be traded freely on its own. The backend also updates ownership in MongoDB without checking either. Three records can disagree.
- **H-3. Registration number is made up by the client.** `Fee.jsx` generates it from `Date.now()` and `Math.random()` and passes it to the contract. During testing the page showed `AQH-0777` before payment and `CA-970209-096` after.

### Medium
- M-1. `payable(...).transfer()` forwards only 2300 gas, so a multisig or contract treasury would make every payment revert. Use `call` and check the result.
- M-2. String keys everywhere (`mapping(string => Vehicle)`), plus an unbounded loop in `getVehicleByRegistration`. Costly, and it becomes a DoS once there are many vehicles.
- M-3. `updateTreasury` has no zero-address check and emits no event. Ownership uses a hand-rolled `owner` with no two-step transfer and no pause switch.
- M-4. Dead code: `VehicleTax`, `VehicleTaxSimple` and `TestTax` are deployed but unused. The tx hash stored on-chain is self-reported by the caller and meaningless.
- Only one test file, and it doesn't cover any of the above.

---

## 3. Backend (`backend/`)

### 3.1 Confirmed against the running server
```
User JWT  → GET /api/ownership-transfer/admin/pending-transfers   → 200 (admin-only route)
No token  → GET /api/inspections                                  → 200, returns every user's CNIC, email, wallet
No token  → GET /api/admin/dashboard/stats                        → 200
```

### Critical
- **B-1. Admin actions have no authentication.** No auth middleware on any of these:
  - all `/api/admin/*` routes, including `POST /create` (anyone can create an admin) and `POST /bulk-import`
  - `PUT /api/inspections/:id/status`, so anyone can approve their own inspection
  - `POST /api/inspections/:id/payment` and `POST /test-payment/:id`, so anyone can mark any vehicle as paid
  - `POST /api/vehicles/admin/:id/set-tax-amount`, `POST /api/vehicle-database/add-vehicle`, and appointment cleanup
- **B-2. User tokens are accepted as admin tokens.** Users and admins share one `JWT_SECRET`, and `adminAuth` only checks the signature, with no role claim.
- **B-3. PII is public.** `GET /api/inspections`, `/wallet/:address` and `/:inspectionId` return CNIC, email and wallet address with no login.
- **B-4. Payments are trusted from the client.** The backend marks inspections paid and transfers complete based on a `transactionHash` the browser sends, and never checks the chain.

### High
- H-4. Any logged-in user can mark any user as verified (`PUT /api/users/verify/:userId`; the code even comments "should be admin-only").
- H-5. There's no input validation anywhere, and `req.body` fields are passed straight into Mongo updates. There's no rate limiting on login.
- H-6. Fallback secrets: if `.env` is missing, the server signs tokens with `'your_jwt_secret_key_here_change_this_in_production'` in one file and `'your-secret-key'` in another. CORS is wide open.
- H-7. Known-vulnerable dependencies: `npm audit` reports 2 critical, 30 high, 1 moderate. Some packages break on Node 26 (`buffer-equal-constant-time`).

### Medium
- M-5. `GET /api/inspections/wallet/:address` filters on a field of an unpopulated reference, so it always returns `[]` and the Notifications page never shows anything.
- M-6. Two different `authenticateUser` middlewares with different token shapes (`req.user` as a DB doc vs. the decoded JWT).
- M-7. Debug and test endpoints are live in the API (`/test`, `/force-cleanup`, `/test-routes`, `/test-payment`), and every route logs request bodies, including PII.
- M-8. 800+ line route files mix validation, business rules and DB access; `server.js` wraps `app.use` in try/catch blocks that cannot catch anything.

---

## 4. Secrets and config

- **S-1 (Critical). Live credentials are in git and pushed to GitHub** (`Abu-BakarYasir/Tax-tron`): MongoDB Atlas user and password, Cloudinary API secret, Pinata keys and JWT, and the JWT secret. **Rotate all of them.** Removing them from the repo does not un-leak them.
- S-2 (High). Pinata secret keys are `VITE_*` variables, so Vite bundles them into the public JavaScript. Anyone who opens the site can read them.
- S-3 (High). Contract addresses are hardcoded in 5+ files, and ports in 10+. Every redeploy needs manual find-and-replace (this happened during setup).
- S-4 (Medium). The AI chat config points to a retired Hugging Face model, and an OpenAI key would also ship to the browser if set.

---

## 5. Frontend and UX (`frontend/`)

### High
- U-1. Tax and fee calculation is copy-pasted, slightly differently, into `Fee.jsx`, `TaxPayment.jsx` and `AdminTaxManagement.jsx`. Users can see one number and pay another.
- U-2. Wallet handling is fragile. `utils/web3.js` checks for MetaMask once at import time and fires an account request on load. There's no network check (wrong chain fails silently) and no handling for account switches. This is the "MetaMask Not Installed" problem seen during setup.
- U-3. Auth tokens sit in `localStorage` and get logged to the console. One `userData` blob is the source of truth for the logged-in user.

### Medium
- U-4. Giant components (`VehicleRegistration.jsx` is 1,334 lines, `OwnershipTransfer.jsx` 1,013), inline styles mixed with Tailwind, and an unused `TaxPayment.css`.
- U-5. Errors and successes use `alert()`. There are no loading skeletons, empty states or confirmation steps before money moves.
- U-6. Accessibility: clickable `div`s instead of buttons (the Approve option and the registration method toggle), missing labels on admin login inputs, a colour-only status, and the splash screen delays every load.
- U-7. Inconsistent design: different card styles, button colours and spacing per page; the page title is "Vite + React"; some screens aren't responsive.
- U-8. Users see blockchain jargon (wei, tx hash, "Initializing secure blockchain connection") with no plain-language explanation of what's happening or what it costs.
- U-9. The NFT page uploads to IPFS straight from the browser using admin keys.

---

## 6. Feasibility, ease of setup and maintainability

- F-1 (High). **Truffle and Ganache are discontinued.** `ganache` crashes its native module on Node 22 and falls back to slow mode, and Truffle is sunset.
- F-2 (High). **No automated tests** for the backend, frontend or contracts. There's also no lint or typecheck in any workflow.
- F-3. Running it takes 4 terminals, a Homebrew MongoDB, a specific Node version, and manual address copying. Ports 5000 and 7545 clash with macOS AirPlay and an old Ganache GUI.
- F-4. Leftover files: committed `build/` artifacts, `tmp/` uploads, a 52 KB flow doc that no longer matches the code, and duplicate routes under `/legacy`.
- F-5. Plain JavaScript with no types across ~18k lines, so the frontend and API drift apart silently (the `5000` and `5001` mixups).

---

## 7. Revamp plan (same idea, rebuilt properly)

### Target architecture
```
taxtron/
  contracts/   Foundry · Solidity 0.8.2x · OpenZeppelin 5 · full tests + Slither
  api/         Node 22 · TypeScript · Express 5 · Zod · Mongoose · pino · vitest + supertest
  web/         React 19 · TypeScript · Vite · TanStack Query · wagmi + viem · Tailwind design tokens
  shared/      generated contract ABIs + addresses, shared types and the tax/fee rules
  docker-compose.yml   mongo + anvil (local chain) + api + web  →  one command: `npm run dev`
```

### Phase 0: hygiene (first)
- Untrack both `.env` files, add `.env.example`, and fail fast if secrets are missing (no fallback secrets).
- Pin Node 22 (`.nvmrc` and `engines`), use npm workspaces, and remove `build/`, `tmp/` and the dead contracts.
- Use one config source for the API URL, chain ID and contract addresses, generated at deploy time.

### Phase 1: contracts (the trust core)
- One `TaxTronRegistry` contract with OpenZeppelin `AccessControl` roles: `ADMIN`, `INSPECTOR`, `TREASURY`.
- Approval happens on-chain. The inspector calls `approveInspection(id, owner, vehicleHash)`, and only the approved owner can pay.
- Fees are set by the contract (`registrationFee`, a `taxRate` table by engine CC and age), never by the caller. Amounts are in wei, and a documented PKR-to-ETH demo rate is shown in the UI.
- Paying the registration fee mints a certificate NFT in the same transaction. The NFT is non-transferable except through `transferVehicle`, so there is one source of truth for ownership.
- Tax is tracked per year (`taxPaid[vehicleId][year]`).
- Further hardening: `bytes32` IDs, events for every state change, `call` in place of `transfer`, `Pausable`, and two-step admin handover.
- Foundry tests covering every rule above plus the attack cases from section 2, with a Slither run in CI.

### Phase 2: API
- Feature modules: `auth`, `users`, `vehicles`, `inspections`, `appointments`, `tax`, `transfers`, `admin`.
- Auth uses a role claim in the JWT, separate middleware for user, inspector and admin, and short-lived tokens. There's no public admin creation: admins come from a seed script.
- Every request body and param is validated with Zod. There's also `helmet`, a CORS allowlist and rate limiting on auth routes.
- **A chain indexer** listens to contract events and updates MongoDB. The browser can no longer tell the server "I paid".
- PII is only returned to its owner or to admins. Debug endpoints are removed, and logs are structured, with PII redacted.
- IPFS uploads move behind the API, so Pinata keys never reach the browser.
- Tests use vitest, supertest and an in-memory Mongo, and every auth rule has a test.

### Phase 3: web app and new design system
- A government-service look that is calm, trustworthy and high-contrast. It has design tokens (colour, type, spacing), light and dark mode, and a mobile-first layout.
- A component library: Button, Input, Select, Card, Stepper, StatusBadge, Toast, Dialog, EmptyState, Skeleton and DataTable. Everything is keyboard-accessible and labelled, aiming for WCAG 2.2 AA.
- wagmi + viem for wallets: connect, wrong-network prompt, account switching, and transaction states ("Confirm in wallet → Pending → Confirmed") with explorer links.
- Flows rebuilt as short steppers: Register vehicle → Book inspection → Pay fee → Get certificate, plus Pay tax and Transfer ownership. A plain-language cost summary appears before every payment.
- Admin console: inspection queue with filters, an approve/reject drawer, tax-rate settings, a transfers queue and bulk import.
- Fee and tax numbers come from one shared module and the contract, never recomputed per page.

### Phase 4: run, test, ship
- `docker compose up` (or `npm run dev`) starts Mongo, a local chain, deploys contracts, seeds demo data, and starts the API and web app. Optionally there's a one-command Sepolia deploy for a public demo URL.
- CI runs lint, typecheck, contract tests, API tests, a Playwright end-to-end demo flow and `npm audit`.
- New docs: a README quick start, an architecture diagram, a threat model and a demo script for evaluation day.

### Progress

| Phase | Status | Notes |
|---|---|---|
| 0. Hygiene | Done | `.env` files, `build/` and `tmp/` untracked; `.env.example` templates; Node 22 pinned; npm workspaces |
| 1. Contracts | Done | `contracts/`: `TaxTronRegistry` (Foundry). Fixes C-1, C-2, C-3, H-1, H-2, H-3 (plates are assigned at approval), M-1 to M-4. 53 tests, ~99% line coverage, verified with a live deploy |
| 2. API | Done | `api/` (TypeScript). Fixes B-1 to B-4, H-4 to H-7, M-5 to M-8, S-2, S-4 and U-3 server-side. 49 tests plus a 12-step end-to-end smoke test on the live chain |
| 3. Web app | Done | `web/` (React + TypeScript + wagmi). Fixes U-1 to U-9 and S-3. New design system with light and dark themes; the full journey verified in the browser (register → approve → pay → tax → transfer) |
| 4. Run, test, ship | Done | `npm run dev` (one command), GitHub Actions CI, Playwright end-to-end and axe accessibility tests, Slither (0 findings), bundle splitting, docs (architecture, threat model, demo script). Legacy `taxtron/` removed from this branch (still on `main`) |

The legacy app has been removed from this branch; the original code remains on `main` (commit `e2053d3`).

### Decisions confirmed (2026-11-28)
- **Chain:** local only (Anvil). No Sepolia deploy.
- **AI chat:** rebuilt on Claude, called from the API so the key stays server-side (needs an Anthropic API key in `api/.env`).
- **NFT storage:** IPFS through Pinata, uploaded server-side (needs freshly rotated Pinata keys).
- **Running it:** one `npm run dev` that uses the Homebrew MongoDB. No Docker.
- **Git:** work on `revamp/modernization`, `.env` files untracked; the owner rotates the leaked keys.

### Suggested order
Phase 0 → 1 → 2 → 3 → 4. Contracts come first because the API indexer and the web app both depend on the final contract interface.
