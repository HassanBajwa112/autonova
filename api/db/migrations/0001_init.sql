-- AutoNova schema (PostgreSQL / Supabase).
--
-- The blockchain is the source of truth. Tables written by the chain indexer (vehicles,
-- transfers, transactions, ownership_history, ...) are read models that can always be rebuilt
-- from contract events.
--
-- Security: the API connects directly as the database owner and enforces access itself. Row level
-- security is switched on for every table with NO policies, so Supabase's public REST API (the
-- anon and authenticated roles) cannot read or write anything.

create or replace function set_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------- users
create table users (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(full_name) <= 100),
  father_name text check (char_length(father_name) <= 100),
  cnic text not null unique,
  email text not null unique check (email = lower(email)),
  phone text,
  wallet_address text not null unique check (wallet_address = lower(wallet_address)),
  role text not null default 'citizen' check (role in ('citizen', 'inspector', 'admin')),
  -- Staff only: citizens sign in with their wallet and have no password.
  password_hash text,
  is_verified boolean not null default false,
  is_active boolean not null default true,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index users_role_idx on users (role);

-- ----------------------------------------------------------------------------- catalog
create table catalog_vehicles (
  id uuid primary key default gen_random_uuid(),
  chassis_number text not null unique,
  engine_number text not null,
  make text not null,
  model text not null,
  variant text,
  model_year integer not null,
  engine_cc integer not null check (engine_cc >= 1),
  fuel_type text not null default 'Petrol' check (fuel_type in ('Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid', 'Other')),
  color text,
  body_type text,
  base_price double precision check (base_price >= 0),
  tax_rate double precision check (tax_rate between 0 and 100),
  vehicle_class text not null check (vehicle_class in ('Motorcycle', 'Car', 'SUV', 'Commercial')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------- applications
create table applications (
  id uuid primary key default gen_random_uuid(),
  application_id text not null unique,
  -- keccak256(application_id): the ID the contract knows this application by.
  inspection_id text not null unique check (inspection_id = lower(inspection_id)),
  applicant_id uuid not null references users (id) on delete restrict,
  applicant_wallet text not null check (applicant_wallet = lower(applicant_wallet)),
  vehicle_make text not null,
  vehicle_model text not null,
  vehicle_variant text,
  vehicle_model_year integer not null,
  vehicle_engine_cc integer not null,
  vehicle_fuel_type text not null check (vehicle_fuel_type in ('Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid', 'Other')),
  vehicle_color text not null,
  vehicle_class text not null check (vehicle_class in ('Motorcycle', 'Car', 'SUV', 'Commercial')),
  vehicle_chassis_number text not null,
  vehicle_engine_number text not null,
  source text not null check (source in ('catalog', 'manual')),
  appointment_date text not null check (appointment_date ~ '^\d{4}-\d{2}-\d{2}$'),
  appointment_time text not null,
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected', 'registered')),
  -- Plate reserved when an inspector prepares the approval; confirmed on-chain.
  plate text,
  -- ER diagram: Inspection.totalFee, the registration fee in PKR when the application was made.
  total_fee_pkr integer,
  registration_year integer,
  inspector_notes text check (char_length(inspector_notes) <= 1000),
  rejection_reason text check (char_length(rejection_reason) <= 1000),
  reviewed_by uuid references users (id) on delete set null,
  approval_tx_hash text,
  approved_at timestamptz,
  token_id integer,
  registration_tx_hash text,
  registered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index applications_plate_key on applications (plate) where plate is not null;
create index applications_applicant_idx on applications (applicant_id);
create index applications_status_idx on applications (status);
create index applications_chassis_idx on applications (vehicle_chassis_number);
create index applications_created_idx on applications (created_at desc);
create index applications_reviewed_by_idx on applications (reviewed_by);

-- ----------------------------------------------------------------------------- appointments
-- A booked inspection slot. Free slots are computed, not stored. The unique constraint makes
-- double-booking impossible even under concurrent requests.
create table appointments (
  id uuid primary key default gen_random_uuid(),
  date text not null check (date ~ '^\d{4}-\d{2}-\d{2}$'),
  time text not null,
  status text not null default 'booked' check (status in ('booked', 'completed', 'cancelled')),
  booked_by uuid not null references users (id) on delete cascade,
  application_id uuid references applications (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (date, time)
);
create index appointments_application_idx on appointments (application_id);
create index appointments_booked_by_idx on appointments (booked_by);

-- ----------------------------------------------------------------------------- vehicles
-- Read model of an on-chain vehicle certificate, written only by the chain indexer.
create table vehicles (
  id uuid primary key default gen_random_uuid(),
  token_id integer not null unique,
  inspection_id text not null check (inspection_id = lower(inspection_id)),
  application_id uuid references applications (id) on delete set null,
  plate text not null unique,
  owner_wallet text not null check (owner_wallet = lower(owner_wallet)),
  make text not null,
  model text not null,
  model_year integer not null,
  engine_cc integer not null,
  vehicle_class text not null check (vehicle_class in ('Motorcycle', 'Car', 'SUV', 'Commercial')),
  is_verified boolean not null default true,
  -- ER diagram: Vehicle.ownerName. Private (off-chain), shown only to the owner and staff.
  owner_name text,
  color text,
  fuel_type text,
  -- Set by an admin when a suspended vehicle's off-chain record is retired. The chain record stays.
  archived boolean not null default false,
  status text not null default 'Active' check (status in ('None', 'Active', 'Suspended')),
  status_reason text,
  registered_year integer not null,
  registered_at timestamptz not null,
  registration_tx_hash text not null,
  registration_fee_wei text not null,
  metadata_uri text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index vehicles_owner_idx on vehicles (owner_wallet);
create index vehicles_archived_idx on vehicles (archived);
create index vehicles_registered_idx on vehicles (registered_at desc);
create index vehicles_application_idx on vehicles (application_id);

create table vehicle_tax_payments (
  vehicle_id uuid not null references vehicles (id) on delete cascade,
  year integer not null,
  amount_pkr integer not null,
  amount_wei text not null,
  payer text check (payer = lower(payer)),
  tx_hash text not null,
  paid_at timestamptz not null,
  primary key (vehicle_id, year)
);
create index vehicle_tax_payments_year_idx on vehicle_tax_payments (year, paid_at desc);

create table vehicle_history (
  id bigint generated always as identity primary key,
  vehicle_id uuid not null references vehicles (id) on delete cascade,
  kind text not null check (kind in ('registered', 'tax_paid', 'transferred', 'status_changed', 'metadata_set')),
  from_wallet text,
  to_wallet text,
  detail text,
  tx_hash text not null,
  block_number integer not null,
  at timestamptz not null,
  -- One entry per (transaction, kind), so replaying an event never duplicates it.
  unique (vehicle_id, tx_hash, kind)
);

-- ----------------------------------------------------------------------------- transfers
create table transfers (
  id uuid primary key default gen_random_uuid(),
  -- ER diagram: OwnershipTransfer.transferId, a readable reference such as TRF-2026-00001.
  transfer_id text unique,
  token_id integer not null,
  plate text not null,
  from_wallet text not null check (from_wallet = lower(from_wallet)),
  to_wallet text not null check (to_wallet = lower(to_wallet)),
  state text not null check (state in ('requested', 'approved', 'completed', 'cancelled')),
  request_tx_hash text not null,
  approve_tx_hash text,
  complete_tx_hash text,
  cancel_tx_hash text,
  cancelled_by text,
  fee_wei text,
  transfer_fee_pkr integer,
  requested_at timestamptz not null,
  settled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index transfers_token_idx on transfers (token_id);
create index transfers_from_idx on transfers (from_wallet);
create index transfers_to_idx on transfers (to_wallet);
create index transfers_state_idx on transfers (state);
create index transfers_request_tx_idx on transfers (request_tx_hash);

-- ----------------------------------------------------------------------------- transactions
-- One row per on-chain event, for the admin's blockchain monitor and the user's history.
create table transactions (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('inspection_approved', 'inspection_revoked', 'vehicle_registered', 'tax_paid', 'transfer_requested', 'transfer_approved', 'transfer_cancelled', 'transfer_completed', 'vehicle_status')),
  tx_hash text not null,
  log_index integer not null,
  block_number integer not null,
  at timestamptz not null,
  token_id integer,
  plate text,
  from_wallet text,
  to_wallet text,
  -- Every wallet involved, so "my history" is one indexed lookup.
  parties text[] not null default '{}',
  amount_pkr integer,
  amount_wei text,
  year integer,
  detail text,
  -- The inputs the fraud model scored, kept so the model can learn from past activity.
  features jsonb,
  fraud_score double precision,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tx_hash, log_index)
);
create index transactions_kind_idx on transactions (kind);
create index transactions_at_idx on transactions (at desc);
create index transactions_token_idx on transactions (token_id);
create index transactions_parties_idx on transactions using gin (parties);

-- ----------------------------------------------------------------------------- fraud alerts
create table fraud_alerts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('inspection_approved', 'inspection_revoked', 'vehicle_registered', 'tax_paid', 'transfer_requested', 'transfer_approved', 'transfer_cancelled', 'transfer_completed', 'vehicle_status')),
  tx_hash text not null,
  log_index integer not null,
  token_id integer,
  plate text,
  subject_wallet text,
  score double precision not null,
  level text not null check (level in ('low', 'medium', 'high')),
  reasons text[] not null default '{}',
  engine text not null check (engine in ('isolation-forest', 'rules')),
  features jsonb,
  status text not null default 'open' check (status in ('open', 'confirmed', 'dismissed')),
  reviewed_by uuid references users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text check (char_length(review_note) <= 1000),
  at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tx_hash, log_index)
);
create index fraud_alerts_status_idx on fraud_alerts (status);
create index fraud_alerts_at_idx on fraud_alerts (at desc);
create index fraud_alerts_reviewed_by_idx on fraud_alerts (reviewed_by);

-- ----------------------------------------------------------------------------- notifications
create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  kind text not null check (kind in ('tax_due', 'tax_overdue', 'tax_paid', 'inspection_approved', 'vehicle_registered', 'transfer_requested', 'transfer_approved', 'transfer_completed', 'transfer_cancelled', 'vehicle_status', 'fraud_alert')),
  title text not null check (char_length(title) <= 140),
  body text check (char_length(body) <= 400),
  -- App path the notification leads to, e.g. /vehicles/3
  link text,
  read boolean not null default false,
  -- Stops the same notification being created twice (event replays, repeated reminder runs).
  dedupe_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index notifications_user_idx on notifications (user_id, created_at desc);
create index notifications_unread_idx on notifications (user_id) where read = false;
create unique index notifications_dedupe_key on notifications (user_id, dedupe_key) where dedupe_key is not null;

-- ----------------------------------------------------------------------------- ownership history
-- ER diagram: OwnershipHistory. One row per period of ownership; end_date is empty for the current owner.
create table ownership_history (
  id uuid primary key default gen_random_uuid(),
  token_id integer not null,
  plate text not null,
  owner_wallet text not null check (owner_wallet = lower(owner_wallet)),
  owner_id uuid references users (id) on delete set null,
  owner_name text,
  start_date timestamptz not null,
  end_date timestamptz,
  start_tx_hash text not null,
  end_tx_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (token_id, start_tx_hash)
);
create index ownership_history_token_idx on ownership_history (token_id);
create index ownership_history_owner_idx on ownership_history (owner_wallet);
create index ownership_history_owner_id_idx on ownership_history (owner_id);

-- ----------------------------------------------------------------------------- plumbing
-- Atomic sequences (application numbers, plate series).
create table counters (
  id text primary key,
  value integer not null default 0
);

-- Where the chain indexer got to, per contract address, so restarts resume instead of replaying.
create table indexer_state (
  id text primary key,
  last_block integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Which chain the database describes, so a reset local chain clears stale data (see reconcile.ts).
create table chain_meta (
  id text primary key,
  fingerprint text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Single-use wallet sign-in nonces; the API deletes ones older than 10 minutes.
create table nonces (
  id uuid primary key default gen_random_uuid(),
  address text not null check (address = lower(address)),
  nonce text not null unique,
  issued_at text not null,
  created_at timestamptz not null default now()
);
create index nonces_address_idx on nonces (address, created_at desc);

-- ----------------------------------------------------------------------------- updated_at triggers
do $$
declare t text;
begin
  foreach t in array array['users', 'catalog_vehicles', 'applications', 'appointments', 'vehicles', 'transfers', 'transactions', 'fraud_alerts', 'notifications', 'ownership_history', 'indexer_state', 'chain_meta']
  loop
    execute format('create trigger %I before update on %I for each row execute function set_updated_at()', t || '_updated_at', t);
  end loop;
end;
$$;

-- ----------------------------------------------------------------------------- row level security
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end;
$$;

-- The helper function must not be callable through the public REST API either.
revoke all on function set_updated_at() from public;
