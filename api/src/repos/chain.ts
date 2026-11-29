import { sql } from '../db/client.ts';

// ------------------------------------------------------------------ indexer position
export const getIndexerBlock = async (id: string): Promise<number | undefined> => {
  const [row] = await sql<{ lastBlock: number }[]>`select last_block from indexer_state where id = ${id}`;
  return row?.lastBlock;
};

export const setIndexerBlock = async (id: string, lastBlock: number) => {
  await sql`
    insert into indexer_state (id, last_block) values (${id}, ${lastBlock})
    on conflict (id) do update set last_block = excluded.last_block`;
};

export const clearIndexerState = async () => {
  await sql`delete from indexer_state`;
};

/** Try to become the one indexer for `id` for the next `seconds`. False when another instance holds the lease. */
export const acquireIndexerLease = async (id: string, seconds: number): Promise<boolean> => {
  const rows = await sql`
    insert into indexer_lease (id, locked_until) values (${id}, now() + make_interval(secs => ${seconds}))
    on conflict (id) do update set locked_until = excluded.locked_until where indexer_lease.locked_until < now()
    returning id`;
  return rows.length > 0;
};

export const releaseIndexerLease = async (id: string) => {
  await sql`update indexer_lease set locked_until = now() where id = ${id}`;
};

// ------------------------------------------------------------------ which chain the data describes
export const getChainFingerprint = async (): Promise<string | undefined> => {
  const [row] = await sql<{ fingerprint: string }[]>`select fingerprint from chain_meta where id = 'current'`;
  return row?.fingerprint;
};

export const setChainFingerprint = async (fingerprint: string) => {
  await sql`
    insert into chain_meta (id, fingerprint) values ('current', ${fingerprint})
    on conflict (id) do update set fingerprint = excluded.fingerprint`;
};

// ------------------------------------------------------------------ wallet sign-in nonces
const NONCE_MINUTES = 10;

export const createNonce = async (input: { address: string; nonce: string; issuedAt: string }) => {
  await sql`delete from nonces where created_at < now() - make_interval(mins => ${NONCE_MINUTES})`;
  await sql`insert into nonces ${sql({ ...input, address: input.address.toLowerCase() }, 'address', 'nonce', 'issuedAt')}`;
};

/** The wallet's most recent unexpired nonces, newest first. */
export const recentNonces = async (address: string, limit = 5): Promise<{ nonce: string; issuedAt: string }[]> =>
  sql`
    select nonce, issued_at from nonces
    where address = ${address.toLowerCase()} and created_at > now() - make_interval(mins => ${NONCE_MINUTES})
    order by created_at desc limit ${limit}`;

export const deleteNonces = async (address: string) => {
  await sql`delete from nonces where address = ${address.toLowerCase()}`;
};
