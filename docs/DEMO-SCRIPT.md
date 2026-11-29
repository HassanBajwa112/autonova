# Demo script (about 12 minutes)

## Before the demo (10 minutes earlier)

```bash
npm run dev          # wait for "AutoNova is running"
npm run smoke        # optional: proves the whole chain of services works
```

In Chrome, set up two MetaMask accounts from the dev recovery phrase (see the README):

- **Admin**: MetaMask account 1 (`0x90F8…c9C1`)
- **Citizen**: any other account, e.g. account 4

Open three tabs: `http://localhost:5173`, `http://localhost:5173/sign-in` and `http://localhost:5173/verify`.
Have the staff password ready (`SEED_STAFF_PASSWORD` in `api/.env`).

If MetaMask shows "nonce too high" after restarting the chain: Settings → Advanced → Clear activity tab data.

## 1. The problem (1 min)

> "Vehicle records today live in one office's database. Anyone with access can change who owns a car or mark tax as paid. AutoNova puts those facts on a blockchain, where the rules are enforced by code and every change is public and permanent, while personal data stays private."

Show the **Fees & tax** page: "These prices are read live from the smart contract, not typed into the website."

## 2. Citizen signs up (2 min)

MetaMask on the **citizen** account.

1. **Create an account**: connect the wallet (a free signature, not a payment), then fill in the form. Show the validation (bad email, weak password) and that the CNIC gets its dashes automatically.
2. Log out and **log in with email and password**. Try a wrong password to show *Incorrect email or password.*
3. **Register a vehicle**: chassis `WBAFR7C50BC123789` (BMW, from the catalog) or any made-up chassis for manual entry. Pick a date and time; point out Sunday is skipped and booked slots are struck out.

## 3. Inspector approves on-chain (2 min)

Staff tab, MetaMask on the **admin** account.

1. Log in as `admin@taxtron.local` (same login page). Show the console overview and "Blockchain sync".
2. **Inspections** → open the application. "The inspector sees the CNIC; the blockchain never will."
3. Type a plate (e.g. `lhr 1`), add a note, **Approve and sign**. MetaMask asks for a signature: "The approval is signed by *this* inspector's wallet; the contract checks they hold the inspector role."

## 4. Citizen pays and gets a certificate (2 min)

Citizen tab, MetaMask on the **citizen** account.

1. The dashboard shows "passed inspection". **Pay registration fee**: show the summary in rupees and ETH before MetaMask opens.
2. Watch the three stages: confirm in MetaMask → recording → updating records.
3. Open the vehicle: the certificate NFT, its history, and **Pay 2026** tax.

## 5. Try to cheat (2 min): the strongest part

- **Wrong wallet:** in MetaMask, switch to a different account on the pay page. The app explains exactly which wallet it needs.
- **Transfer with unpaid tax:** on a vehicle with tax due, the transfer button is replaced by "Pay all tax first", and the contract would reject it anyway.
- **Direct API attack:** in a terminal, `curl -X POST localhost:4000/api/applications/APP-2026-00001/reject` returns `401`. "There is no endpoint that marks anything as paid."
- **Run the attack tests:** `npm run contracts:test`. 53 tests, including someone paying for another person's approval and someone trying to move a certificate directly.

## 5b. The SRS extras (2 min)

- **Notifications:** the bell shows ownership updates and tax reminders.
- **History:** `/history` lists tax and ownership transactions. On a vehicle, press **Verify now** to compare its data with the blockchain.
- **Admin monitoring:** `/console/transactions` shows every blockchain event; `/console/tax` shows payment records and the **tax-compliance report** (download the CSV).
- **AI fraud detection:** register a vehicle and transfer it straight away to a brand-new account. `/console/fraud` flags it with reasons ("transferred within 24 hours of being registered"); review it and record a decision.

## 6. Public verification (1 min)

Verify tab: enter the new plate. "A buyer, a police officer, anyone can check registration and this year's tax, with no personal data shown."

## 7. Wrap-up (1 min)

> "Same idea as the original AutoNova (registration, tax, transfers, certificates), rebuilt so the blockchain actually enforces the rules. 53 contract tests, 49 API tests, browser end-to-end tests with accessibility checks, and CI that runs it all."

Optional: open the **help assistant** (needs `ANTHROPIC_API_KEY`) and ask "How much tax for a 1300cc 2018 car?"
