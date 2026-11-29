# Architecture

## The one rule

**The blockchain is the source of truth for anything involving money or ownership.** The contract decides who may register a vehicle, what everything costs, whether tax is paid and who owns a car. The API only *reads* those facts (through an indexer) and adds the private, off-chain parts: identities, appointments and the inspection queue.

```mermaid
flowchart LR
  subgraph Browser
    W[Web app<br/>React + wagmi]
    MM[MetaMask]
  end
  subgraph Server
    A[API<br/>Express + Zod]
    I[Chain indexer]
    DB[(PostgreSQL<br/>local or Supabase)]
  end
  C[[TaxTronRegistry<br/>contract]]
  P[(IPFS / Pinata)]
  AI[Claude API]
  F[Fraud service<br/>Python, Isolation Forest]

  W -- "session cookie, JSON" --> A
  W -- "sign message / send tx" --> MM
  MM -- "transactions" --> C
  W -- "read prices, simulate" --> C
  C -- "events" --> I
  I -- "approved / registered / paid / transferred" --> DB
  A --- DB
  A -- "certificate files (optional)" --> P
  A -- "setTokenURI (registrar wallet)" --> C
  A -- "help assistant (optional)" --> AI
  I -- "score each transaction" --> F
```

## Who writes what

| Fact | Written by | Stored in |
|---|---|---|
| Citizen identity (name, CNIC, email, phone) | API, after the wallet proves ownership | PostgreSQL only |
| Application, appointment, inspector notes | API | PostgreSQL only |
| Approval + reserved plate | Inspector's wallet → `approveInspection` | Contract (indexer mirrors to PostgreSQL) |
| Registration + certificate NFT | Citizen's wallet → `payRegistrationFee` | Contract |
| Annual tax payment | Owner's wallet → `payTax` | Contract |
| Transfer request / approval / completion | Seller → admin → buyer wallets | Contract |
| Suspension (stolen, legal hold) | Admin wallet → `setVehicleStatus` | Contract |
| Certificate image and metadata URI | API's registrar wallet → `setTokenURI` | IPFS or API, URI on-chain |

No route in the API can mark anything approved, paid, registered or transferred. Those changes only happen when the indexer reads the matching contract event.

## Lifecycle of a registration

```mermaid
sequenceDiagram
  actor Citizen
  actor Inspector
  participant Web
  participant API
  participant Contract
  participant Indexer

  Citizen->>Web: Sign in (sign a nonce with MetaMask)
  Web->>API: POST /auth/wallet (signature) → session cookie
  Citizen->>Web: Chassis number + appointment
  Web->>API: POST /applications
  Inspector->>Web: Inspect, then "Approve and sign"
  Web->>API: POST /applications/:id/prepare-approval → plate + exact call args
  Web->>Contract: approveInspection(inspectionId, applicant, spec) [inspector wallet]
  Contract-->>Indexer: InspectionApproved
  Indexer->>API: application → approved
  Citizen->>Web: "Pay registration fee"
  Web->>Contract: payRegistrationFee(inspectionId) + fee [citizen wallet]
  Contract-->>Indexer: VehicleRegistered (+ NFT minted)
  Indexer->>API: vehicle created, application → registered
  API->>Contract: setTokenURI(certificate) [registrar wallet]
```

## Monitoring, notifications and fraud detection

For each contract event the indexer also writes a `Transaction` row (the admin's blockchain monitor and each user's history), updates `OwnershipHistory`, creates notifications for the people involved, and, for registrations, tax payments and transfers, asks the Python fraud service for a risk score. A high score creates a `FraudAlert` and notifies the admins. If the service is down, the same rules run inside the API, so monitoring never stops. Tax-deadline reminders run separately at startup and every 6 hours. See [SRS-TRACEABILITY.md](SRS-TRACEABILITY.md).

## Packages

- **`contracts/`**: `TaxTronRegistry` (ERC-721 + AccessControlDefaultAdminRules + Pausable + ReentrancyGuard) and `TaxMath` (calendar year, tax bands, age discounts). Roles: default admin, `INSPECTOR_ROLE`, `REGISTRAR_ROLE`.
- **`api/`**: one module per feature under `src/modules/`; `src/chain/` holds the chain service and the indexer; `src/auth/` holds sessions and roles. Every route validates input with Zod.
- **`web/`**: `components/ui` is the design system; `wallet/` handles detection, the account and network gate, and transaction stages; `pages/console` is lazy-loaded for staff only.
- **`shared/`**: the ABI (generated at deploy), domain enums, normalisation rules (plates, CNIC, chassis) and the sign-in message format. Shared by the API and web app so they cannot drift apart.
- **`e2e/`**: Playwright tests. A test wallet signs with real private keys through viem, so the browser flow is exactly what a MetaMask user experiences.

## Local ports

| Service | Port |
|---|---|
| Web app (Vite) | 5173 |
| API | 4000 |
| Local chain (Anvil, chain ID 31337) | 8545 |
| Fraud-detection service (Python) | 8001 |
| PostgreSQL | 5432 |
