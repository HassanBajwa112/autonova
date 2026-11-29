-- Chassis numbers on vehicles, and buyer-initiated transfer requests.
--
-- A buyer searches a vehicle by chassis number and asks its owner to transfer it. The request lives
-- off-chain; the contract only lets the owner start a transfer, so when the owner accepts, their own
-- wallet sends `requestTransfer` and the indexer then marks the request accepted.

-- The chassis number is private to AutoNova (the contract keeps only its hash). It is copied from the
-- application at registration; existing vehicles are filled in from their applications.
alter table vehicles add column chassis_number text;
create index vehicles_chassis_idx on vehicles (chassis_number);
update vehicles v set chassis_number = a.vehicle_chassis_number
from applications a where a.id = v.application_id and v.chassis_number is null;

create table transfer_requests (
  id uuid primary key default gen_random_uuid(),
  token_id integer not null references vehicles (token_id) on delete cascade,
  buyer_id uuid not null references users (id) on delete cascade,
  buyer_wallet text not null check (buyer_wallet = lower(buyer_wallet)),
  -- The owner when the request was made.
  owner_wallet text not null check (owner_wallet = lower(owner_wallet)),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'cancelled')),
  message text check (char_length(message) <= 300),
  decision_note text check (char_length(decision_note) <= 300),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One open request per buyer and vehicle.
create unique index transfer_requests_open_key on transfer_requests (token_id, buyer_id) where status = 'pending';
create index transfer_requests_owner_idx on transfer_requests (owner_wallet, status);
create index transfer_requests_buyer_idx on transfer_requests (buyer_id);
create trigger transfer_requests_updated_at before update on transfer_requests for each row execute function set_updated_at();
alter table transfer_requests enable row level security;

-- Notifications for the new steps.
alter table notifications drop constraint notifications_kind_check;
alter table notifications add constraint notifications_kind_check check (kind in (
  'tax_due', 'tax_overdue', 'tax_paid', 'inspection_approved', 'vehicle_registered', 'transfer_requested', 'transfer_approved',
  'transfer_completed', 'transfer_cancelled', 'vehicle_status', 'fraud_alert',
  'transfer_request_received', 'transfer_request_accepted', 'transfer_request_rejected'));
