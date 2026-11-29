# Database

AutoNova uses **PostgreSQL**: a local server for development and tests, and **Supabase** for the hosted database. The schema lives in `api/db/migrations/*.sql` and is the same in both.

## Layout

The blockchain is the source of truth. Tables written only by the chain indexer (`vehicles`, `vehicle_tax_payments`, `vehicle_history`, `transfers`, `transactions`, `ownership_history`) are read models that can be rebuilt from contract events. Tables the API owns: `users`, `applications`, `appointments`, `catalog_vehicles`, `notifications`, `fraud_alerts`, plus bookkeeping (`counters`, `indexer_state`, `chain_meta`, `nonces`, `schema_migrations`).

Access code is in `api/src/repos/`: one small module per area, plain SQL through [postgres.js](https://github.com/porsager/postgres), no ORM. Column names are `snake_case` in SQL and `camelCase` in code (automatic).

## Local development

```bash
brew install postgresql@17 && brew services start postgresql@17
npm run dev          # creates the autonova_dev database, applies migrations, seeds staff and the catalog
```

`api/.env` holds `DATABASE_URL` (default `postgres://127.0.0.1:5432/autonova_dev`). Tests create and drop a throwaway database per run (`autonova_test_<pid>`); set `TEST_DATABASE_URL` to point them at another server (CI does).

## Migrations

Add a new file `api/db/migrations/0002_something.sql` (never edit one that has been applied). Apply with:

```bash
npm run migrate -w api      # uses DATABASE_URL
```

Every new table must run `alter table ... enable row level security` (see the end of `0001_init.sql`).

## Supabase

Project: **autonova** (region ap-south-1), in the HassanBajwaOrg organisation. It has the full schema, the 19 catalog vehicles, and no other data.

**Security model.** The API connects straight to Postgres with the database owner's connection string and enforces access itself (roles, ownership checks). Row level security is enabled on every table with *no policies*, so Supabase's public REST and GraphQL API (the `anon` and `authenticated` roles, and the publishable key that ships in browsers) cannot read or write anything. Do not add policies unless you deliberately want that API to reach a table. Supabase's linter reports this as INFO ("RLS enabled, no policy"): that is intended.

**Connecting the API.** In the Supabase dashboard open *Project Settings > Database > Connection string* and copy the *Session pooler* URL (works on IPv4 networks), or the *Direct* URL on IPv6. Put it in the API host's environment as `DATABASE_URL`. The database password is the one set when the project was created; reset it under *Database settings* if it is lost. Never commit it.

**Staff accounts.** Not created in Supabase. The seed script's staff use the public development wallets of the local chain, which must never exist in a hosted database. Create real staff after deploying the contract to a public network, with `POST /api/admin/staff` from an admin.

**Applying changes.** Migrations are applied to Supabase with the same SQL files (SQL editor, Supabase CLI, or `npm run migrate -w api` with the Supabase `DATABASE_URL`). `schema_migrations` there already lists `0001_init.sql`.
