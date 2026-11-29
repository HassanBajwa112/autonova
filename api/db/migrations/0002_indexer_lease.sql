-- A lease so only one server instance indexes chain events at a time (several can run at once on
-- serverless hosting). The holder renews by extending locked_until; an expired lease can be taken over.
create table indexer_lease (
  id text primary key,
  locked_until timestamptz not null
);
alter table indexer_lease enable row level security;
