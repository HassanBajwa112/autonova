# AutoNova: SRS traceability

How every requirement in the *AutoNova Software Requirement Specifications* is met, and where to find the proof. "Tests" lists the automated checks; run them all with `npm test` and `npm run e2e`.

## 4.1 Features

| # | Feature (SRS 4.1) | Where it lives | Tests |
|---|---|---|---|
| 1 | Register new users | `POST /api/auth/register`, `web/src/pages/Register.tsx` | `api/test/auth.test.ts`, `e2e/tests/auth.spec.ts` |
| 2 | CRUD on vehicle records | Create: application, then `payRegistrationFee`. Read: `GET /api/vehicles/*`. Update: `PATCH /api/vehicles/:id` (colour, fuel), admin catalog `PATCH`. Delete: admin `DELETE /api/vehicles/:id` (retires the off-chain record of a suspended vehicle) and catalog `DELETE`. The on-chain record is never erased, so it stays verifiable | `api/test/srs.test.ts` "CRUD on vehicle records" |
| 3 | Store vehicle data securely on the blockchain | `contracts/src/TaxTronRegistry.sol` (chassis and engine numbers stored as hashes; no personal data on-chain) | 53 contract tests |
| 4 | Automate tax calculation and payment through smart contracts | `annualTaxPkr`, `payTax` in the contract; per-year tracking | `test_annualTax_*`, `test_payTax_*` |
| 5 | Secure ownership transfer | `requestTransfer`, `approveTransfer`, `completeTransfer` | `test_transfer_*`, `e2e/tests/journey.spec.ts` |
| 6 | Immutable transaction history | Contract events, mirrored by the indexer into `Transaction` and `OwnershipHistory` | `api/test/srs.test.ts` |
| 7 | Notifications for tax deadlines and ownership updates | `api/src/modules/notifications/` (deadline reminders at 60, 30 and 7 days and on the day, plus overdue notices; ownership updates from indexed events). Bell and page in the web app | `srs.test.ts` "notifications" |
| 8 | Detect fraud using AI/ML | `fraud-service/` (Python, Isolation Forest + explainable rules) and `api/src/fraud/` | `fraud-service/test_model.py`, `srs.test.ts` "fraud detection" |
| 9 | Admin verifies and manages vehicle registrations | Inspections queue, on-chain `approveInspection`, `isVerified` | `e2e/tests/journey.spec.ts` |
| 10 | Dashboard for monitoring system activity and compliance | `/console` overview: queue sizes, tax compliance %, open fraud alerts, recent transactions, blockchain sync status | `e2e/tests/auth.spec.ts`, `srs.test.ts` |

## 4.2.1 Vehicle owner (user)

| Requirement | Implemented as |
|---|---|
| Register and log in | `/register`, `/sign-in` (email and password) |
| Register a vehicle on the blockchain | `/vehicles/new`, then pay the fee, which mints the certificate |
| View vehicle ownership details | `/vehicles/:id`: owner, certificate, **ownership history** with start and end dates |
| Pay vehicle taxes | Vehicle page: pay each unpaid year; amounts come from the contract |
| Transfer ownership | Vehicle page: "Transfer ownership" |
| View transaction history (tax and ownership) | `/history` with All, Tax and Ownership filters (`GET /api/history/mine`) |
| Receive notifications for due taxes | Bell icon and `/notifications` |
| Verify their vehicle data | Vehicle page: **Verify now** compares every detail with the blockchain (`GET /api/vehicles/:id/verify`) |

## 4.2.2 Government authority (admin)

| Requirement | Implemented as |
|---|---|
| Log in securely to the admin panel | Same login page, email and password; scrypt-hashed passwords, rate limiting, roles re-read from the database on every request |
| Verify and approve vehicle registrations | `/console/inspections` |
| Monitor all transactions on the blockchain | `/console/transactions`: filter by type, search by plate, wallet or hash; shows flagged ones |
| Access tax payment records | `/console/tax`: payment records with totals, filterable by year and plate |
| Detect suspicious activities using AI insights | `/console/fraud`: flagged transactions with risk score and reasons |
| Manage system users | `/console/users`: list, search, verify, deactivate, add staff |
| Generate tax-compliance reports | `/console/tax`: compliance %, paid vs unpaid, by vehicle class, **CSV download** |

## 4.3 Quality attributes

| Attribute | How it is met |
|---|---|
| Usability | Three-step registration, plain-language payment summaries, stages shown during every transaction, accessibility checked by axe in the browser suite (WCAG 2.2 AA, light and dark) |
| Compatibility | EIP-6963 wallet discovery (works with MetaMask and other wallets); Python AI module behind a small HTTP interface; contract ABI shared as typed code |
| Scalability | Indexed queries, paginated admin lists, incremental chain indexing in chunks, stateless API |
| Maintainability | Feature modules, shared domain package, typed end to end, CI on every push |
| Transparency | Public verification page; every state change is a contract event |
| Security | See `docs/THREAT-MODEL.md` |

## 4.4 Non-functional requirements

| Requirement | How it is met |
|---|---|
| Reusability: code divided into functions | Feature modules under `api/src/modules`, reusable UI components in `web/src/components/ui`, shared rules in `shared/` |
| Performance: a request completes in 5 to 10 seconds | Every response carries `Server-Timing`; any request over 5 seconds is logged as a warning; the API answers in milliseconds locally (`srs.test.ts` "performance"). Transactions show live progress while the blockchain confirms |
| Reliability: 99% uptime | `GET /api/health` reports database, chain, indexer and uptime for monitoring; the indexer retries on failure and resumes from the last block; process-level handlers keep one failed task from stopping the service; the AI service falling over degrades to rule-based scoring instead of stopping monitoring |
| Security | Contract access control and pausing, hashed passwords, httpOnly cookies, input validation, CSV-injection protection in exports |

## 4.5 Assumptions
All four hold for the demonstration: internet-enabled devices, an operational blockchain network (the app warns when it is not, see use case 4.6.3 below), basic web familiarity, and correct vehicle information (inspectors verify it in person).

## 4.6 Use cases

| Use case | Flow in the SRS | Implementation |
|---|---|---|
| **4.6.1 User Login** | Login page asks for email and password; valid credentials create a session and redirect to the dashboard; invalid credentials show *Incorrect email or password.* Pre-condition: not already logged in | `/sign-in`. The error text is a shared constant (`LOGIN_ERROR_MESSAGE`) returned identically for an unknown email, a wrong password and a deactivated account. Logged-in users are redirected away. Citizens land on `/dashboard`, staff on `/console`. Tests: `auth.test.ts`, `auth.spec.ts` |
| **4.6.2 User Registration** | Form, valid details create the account and log the user in; invalid data shows validation errors. Special requirement: valid email format | `/register` validates name, CNIC, email format, phone and password strength on screen and again on the server; success logs the user in. A wallet is linked first because registrations and payments are recorded against it. Tests: `auth.test.ts`, `auth.spec.ts` |
| **4.6.3 Vehicle Registration** | Form, validate, execute smart contract, store on blockchain; incorrect details are rejected. Special requirement: blockchain must be available | Application form with validation, inspection, then `payRegistrationFee` executes the contract and stores the record. If the blockchain is unreachable the API answers 503 "The blockchain network is not available" and the app shows a banner. Tests: `applications.test.ts`, `srs.test.ts` |
| **4.6.4 Ownership Transfer** | Seller initiates, system asks for buyer details, verifies, executes the contract, ownership updated; invalid buyer data is rejected | Seller finds the buyer by CNIC (only masked details shown), requests the transfer, an admin approves it (ER diagram: *Admin approves OwnershipTransfer*), the buyer pays and completes it, and the contract moves ownership. Invalid or unknown buyers and unpaid tax are rejected. Tests: contract `test_transfer_*`, `journey.spec.ts` |
| **4.1.1 Fraud Detection** | System analyses transactions, the AI model finds patterns, suspicious activity is flagged, the admin is notified and reviews; otherwise monitoring continues | Every registration, tax payment and transfer is scored as the indexer reads it. Flagged transactions create a `FraudAlert`, notify every admin, and wait in `/console/fraud` for a recorded decision (mark as fraud or dismiss, with a note). Unflagged transactions are simply logged. Tests: `test_model.py`, `srs.test.ts` |

## 4.2 Hardware and software
Intel Core i5 / 8 GB RAM is more than enough. Software used: **React**, **Node.js**, **Express.js**, **PostgreSQL** (Supabase in the cloud), **Ethereum** (local Anvil chain, Solidity), **Python** (the AI/ML module), VS Code, Git, and a modern browser. Windows works as well as macOS and Linux.

## 4.3 Database design (ER diagram)

| ER entity | Table | Notes |
|---|---|---|
| VehicleDatabase (chassisNumber, make, model, year, engineCapacity, fuelType, basePrice, taxRate) | `catalog_vehicles` | Full admin CRUD. `engineCapacity` is stored as `engine_cc` and `year` as `model_year` |
| Vehicle (registrationNumber, ownerName, isVerified) | `vehicles` | `registrationNumber` is the plate. Written only by the chain indexer, so it always matches the contract. `ownerName` is private to the owner and staff |
| User (CNIC, fullName, email, password, walletAddress, phoneNumber, isVerified) | `users` | `password` is stored only as a scrypt hash. `isVerified` is set after an inspector checks the CNIC in person, or by an admin |
| Admin (email, password) | `users` with `role: admin` | Admins and inspectors share the users table and are told apart by role, so one login flow serves everyone (SRS 4.6.1: actors User, Admin) |
| Inspection (inspectionId, userId, engine/chassis, make, model, years, status, totalFee) | `applications` | `totalFeePkr` is the registration fee at application time |
| OwnershipTransfer (transferId, vehicleId, fromOwner, toOwner, transferFee, status) | `transfers` | `transferId` looks like `TRF-2026-00001` |
| OwnershipHistory (vehicleId, ownerId, startDate, endDate) | `ownership_history` | One row per period of ownership |
| Appointment (scheduledDate, status, timeSlot) | `appointments` | `status`: booked, completed, cancelled |
| *(added)* | `transactions`, `notifications`, `fraud_alerts`, plus `vehicle_tax_payments` and `vehicle_history` (normalised out of `vehicles`) | Support the monitor, history, notification and fraud features above |

## 4.4 Risk analysis

| Risk (SRS) | Mitigation |
|---|---|
| **Blockchain complexity**: contract bugs | One small contract; 53 tests including attack cases and fuzzing; Slither static analysis in CI; `Pausable` emergency stop; two-step admin handover |
| **Data accuracy**: partial or wrong data hurts reliability and fraud detection | Zod validation on every input; plates, chassis numbers and CNICs normalised before use; inspectors verify in person; the fraud model sees only structured, system-generated features, never free text |
| **Performance**: slow chain or many users | Request timing and slow-request warnings; chunked, resumable indexing; the UI shows transaction progress instead of freezing; rate limiting protects the API |
| **Security risks** | `docs/THREAT-MODEL.md`: role checks on every route, hashed passwords, httpOnly cookies, no personal data on the chain, secrets only in `api/.env`, dependency audit in CI |
| **Integration issues**: blockchain, backend and AI | A single typed ABI shared by the API and web app; a chain service interface; the AI module is called over HTTP with a timeout and a rule-based fallback; end-to-end browser tests exercise the whole path |
