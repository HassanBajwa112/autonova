# Threat model

Scope: the demonstration deployment (local chain, test ETH). The section "Before real use" lists what a production pilot would add.

## Assets

1. **Vehicle ownership**: who holds each certificate.
2. **Payments**: registration fees, taxes and transfer fees reaching the treasury.
3. **Personal data**: names, CNICs, emails and phones of citizens.
4. **Staff authority**: the ability to approve inspections, transfers and suspensions.

## Actors

- **Citizen**: honest or dishonest; controls their own wallet.
- **Outsider**: no account; can call the API and the contract directly.
- **Inspector / admin**: trusted for their role, but their actions must be attributable.
- **Compromised browser**: a malicious extension or XSS in the web app.

## Threats and mitigations

| # | Threat | Mitigation | Verified by |
|---|---|---|---|
| T1 | Register a vehicle without inspection, or for a lower fee | Only an approved applicant can pay; the fee comes from the contract, not the caller | `test_attack_*` in `contracts/test` |
| T2 | Mint or steal someone's certificate | Minting happens only inside `payRegistrationFee`; certificates are soulbound except through `completeTransfer` | `test_attack_certificateCannotBeTransferredDirectly` |
| T3 | Avoid tax, or sell a car with unpaid tax | Tax per calendar year; transfers require all years paid, checked again at completion | `test_transfer_requiresTaxCleared`, `..._taxFallingDueBeforeCompletionBlocksIt` |
| T4 | Approve your own application through the API | No API route changes approval or payment state; only the indexer, from contract events | `api/test/security.test.ts` (B-1, B-4) |
| T5 | Use a citizen session as a staff session | Role read from the database on every request; staff routes check it | `security.test.ts` (B-2) |
| T6 | Sign in as someone else's wallet | A one-time nonce message signed by the wallet; replayed or foreign signatures rejected | `auth.test.ts` |
| T7 | Harvest CNICs and contact details | Public endpoints return none; other citizens see masked values; logs redact PII; no PII on-chain | `security.test.ts` (B-3) |
| T8 | Steal sessions via XSS | Session in an httpOnly, SameSite=Strict cookie; no tokens in `localStorage`; CSP-friendly React output | Design |
| T9 | Duplicate plates or chassis numbers | Normalised before hashing; contract enforces uniqueness, including pending reservations | `test_approveInspection_enforcesUniquePlateAndChassis` |
| T10 | Reentrancy or stuck funds | `nonReentrant`, checks-effects-interactions, `call` with revert on failure, refunds of overpayment | `test_attack_reentrancyDuringMintIsBlocked`, `..._RejectingTreasury...` |
| T11 | Lose control of the admin role | Two-step default-admin handover; emergency `pause` | `test_defaultAdmin_handoverIsTwoStep`, `test_pause_*` |
| T12 | Leaked third-party keys | All keys server-side in `api/.env` (gitignored); app refuses to start without a strong `JWT_SECRET` | `rules.test.ts` |
| T13 | Brute-force staff passwords | scrypt hashing, uniform error messages, rate limiting on auth routes | `auth.test.ts` |
| T14 | Prompt injection into the help assistant | The assistant has no tools and no access to accounts; scope limited by system prompt; rate limited | Design |

## Accepted risks (demo scope)

- **Single-key admin.** The admin is one wallet. A real deployment would use a multisig (e.g. Safe) as the default admin and treasury.
- **Public chain data.** Plates, makes, models and owner wallet addresses are public by design. Chassis and engine numbers are only hashes, but a known chassis number can be checked against its hash.
- **Block timestamps** can skew by seconds, which only matters at the turn of a year (see `contracts/slither.config.json`).
- **Demo exchange rate.** PKR→ETH is a fixed, admin-set number, not an oracle.
- **Development keys** in `Deploy.s.sol` and `api/.env.example` are the public Anvil keys, valid only on the local chain.

## Before real use

1. Independent smart-contract audit, and multisig admin/treasury.
2. KYC: verify CNICs against NADRA instead of trusting self-entry.
3. Price in a stablecoin or with an oracle-backed rate.
4. Move to a public L2, with an indexer resilient to reorgs (confirmations, reorg handling).
5. Hosted secrets manager, TLS everywhere, backups and monitoring, rotate every key that was ever committed.
