# AutoNova contracts

One contract, `TaxTronRegistry`, is the vehicle registry, the certificate NFT and the tax ledger. `ownerOf(tokenId)` is the single source of truth for who owns a vehicle.

## Lifecycle

| Step | Who | Function | Rule enforced on-chain |
|---|---|---|---|
| 1 | Inspector | `approveInspection(inspectionId, applicant, spec)` | Only `INSPECTOR_ROLE`; plate and chassis must be unused |
| 2 | Applicant | `payRegistrationFee(inspectionId)` | Only the approved applicant; fee set by the contract; mints the certificate NFT |
| 3 | Owner | `payTax(tokenId, year)` | Amount computed from the tax schedule; tracked per calendar year |
| 4 | Owner | `requestTransfer(tokenId, buyer)` | Vehicle active, no unpaid tax |
| 5 | Admin | `approveTransfer(tokenId)` | Only the default admin |
| 6 | Buyer | `completeTransfer(tokenId)` | Pays the transfer fee; tax must still be clear |

Certificates cannot be moved any other way: `transferFrom`, `approve` and `setApprovalForAll` revert with `Soulbound()`.

## Prices

Fees and taxes are configured in PKR and converted with one demo rate, `weiPerPkr` (default `1e12`, so PKR 1,000,000 = 1 ETH).

- Registration fee and transfer fee: PKR 5,000 each.
- Annual tax by class and engine size: cars PKR 3,000 (≤1000cc), 4,500 (≤1600cc), 6,000 (≤2000cc), 9,000 (≤3000cc), 12,000 (above). Motorcycles PKR 800, 1,200 and 1,600 (≤125cc, ≤250cc, above). SUVs PKR 8,000. Commercial PKR 12,000.
- Age discount: 20% when older than 5 years, 30% when older than 10.
- An admin can override one vehicle's tax with `setTaxOverride`.

## Privacy

No CNIC, name or email goes on-chain. Chassis and engine numbers are stored as `keccak256` hashes. Plates should be normalised (upper case, single hyphen) before hashing; the API does this.

## Commands

From the repo root:

```bash
npm run contracts:test     # 53 tests, including attack cases from AUDIT.md
npm run chain              # local chain on :8545, chain ID 31337, state saved in .chain/
npm run deploy:local       # deploy + write shared/abi and shared/deployments/local.json
```

`npm run coverage -w contracts` reports about 99% line and 100% function coverage.

Local roles (public development keys from the dev mnemonic, local chain only):

| Account | Address | Role |
|---|---|---|
| 0 | `0x90F8…c9C1` | admin + inspector |
| 1 | `0xFFcf…09f0` | treasury |
| 9 | `0x1dF6…006e` | registrar (the API's service wallet) |
