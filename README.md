# AutoNova

*Smart vehicles, smart ownership.*

Blockchain-based vehicle registration and taxation. Citizens register vehicles, inspectors approve them on-chain, fees and annual tax are paid in (test) ETH, ownership transfers need an officer's approval, and every vehicle gets a non-transferable certificate NFT. Anyone can verify a plate.

## Quick start

Needs Node 22, PostgreSQL, Foundry, Python 3 and MetaMask:

```bash
brew install node@22 postgresql@17 foundry
brew services start postgresql@17
```

```bash
npm install
npm run dev
```

`npm run dev` checks the prerequisites, creates `api/.env` with fresh secrets the first time, starts the local chain, deploys the contract if needed, seeds staff accounts and the vehicle catalog, and runs the API and web app. Open **http://localhost:5173**. Ctrl+C stops everything.

### MetaMask

1. Add a network: RPC URL `http://127.0.0.1:8545`, chain ID `31337`, currency `ETH` (the app also offers to add it).
2. Import the development recovery phrase from `contracts/package.json` (script `chain`). These keys are public: use them on the local chain only.
3. MetaMask account 1 is the admin and inspector. Use any other account as a citizen.

Everyone logs in at `/sign-in` with email and password. Staff accounts are `admin@taxtron.local` and `inspector@taxtron.local`, with the `SEED_STAFF_PASSWORD` from `api/.env`. Citizens create an account at `/register`.

## What's inside

| Package | What it is |
|---|---|
| [`contracts/`](contracts/README.md) | `TaxTronRegistry`: registry, certificate NFT and tax ledger in one Solidity contract (Foundry) |
| [`api/`](api/README.md) | TypeScript API: accounts, applications, appointments, and the chain indexer |
| `web/` | React web app for citizens and staff, with its own design system |
| `fraud-service/` | Python AI/ML module: Isolation Forest fraud detection (standard library only) |
| `shared/` | Contract ABI and domain rules used by both the API and the web app |
| `e2e/` | Playwright browser tests, including accessibility checks |

Docs: [**SRS traceability**](docs/SRS-TRACEABILITY.md) · [architecture](docs/ARCHITECTURE.md) · [threat model](docs/THREAT-MODEL.md) · [demo script](docs/DEMO-SCRIPT.md) · [audit and revamp record](AUDIT.md)

## Tests

```bash
npm test               # contracts (53) + API (75) + web (11) + Python fraud model (11)
npm run e2e            # browser tests against the running stack (npm run dev first)
npm run smoke          # scripted full journey against the running stack
npm run typecheck
```

The first time you run browser tests: `npm run install-browsers -w e2e`.

CI (`.github/workflows/ci.yml`) runs contract tests, coverage and Slither; API tests against PostgreSQL; web typecheck, tests and build; the Playwright suite; and a dependency audit.

## Web app

React 19 · TypeScript · Vite · TanStack Query · wagmi + viem · Tailwind CSS v4.

- **Design system** in `web/src/components/ui/`: semantic colour tokens (`web/src/styles.css`) with light and dark themes checked for WCAG 2.2 AA by axe in the browser tests.
- **Imagery** in `web/public/img/` (about 100 KB in all): decorative photos, no hand-drawn art. Generated with Higgsfield (GPT Image 2.6, 7 credits): a misty highway behind the home hero, light and dark glass banners for dashboard and console headers, and a blank number plate on the Verify page. Generated with Magnific's free tier: the studio car (home hero and splash), the dawn skyline along the bottom of every page, and the empty-garage photo for empty states. All are `alt=""` or CSS backgrounds with a scrim, so text contrast never depends on them.
- **Hosting**: Vercel (web app and API as one serverless function), Supabase (PostgreSQL) and the Sepolia testnet. See `docs/DEPLOY.md` and `docs/DATABASE.md`.
- **Motion** in `web/src/motion/`: [Motion](https://motion.dev) (tree-shaken `LazyMotion`) for page transitions, scroll reveals, popups and count-ups; CSS for the drifting glass background, car animations, shimmer loading and click ripples; `canvas-confetti` for success moments. Everything honours `prefers-reduced-motion` (no splash, ripples or confetti; content renders in its final state). `e2e/tests/motion.spec.ts` covers both modes.
- **Wallet handling** in `web/src/wallet/`: MetaMask discovered with EIP-6963, a gate that explains exactly what to fix (install, connect, network, account), and transactions that are simulated first and then shown in plain stages.
- **No secrets in the browser.** Sessions are httpOnly cookies, and IPFS and AI calls go through the API.
- **Staff console** is a separate bundle that citizens never download.

## Optional services

Set these in `api/.env`:

- `PINATA_JWT` stores certificates on IPFS (otherwise the API serves them).
- `ANTHROPIC_API_KEY` enables the help assistant (Claude).
