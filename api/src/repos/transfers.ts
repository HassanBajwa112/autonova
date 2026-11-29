import type { TransferStateName } from '@taxtron/shared';
import { sql, fields } from '../db/client.ts';

export interface Transfer {
  id: string;
  transferId: string | null;
  tokenId: number;
  plate: string;
  fromWallet: string;
  toWallet: string;
  state: TransferStateName;
  requestTxHash: string;
  approveTxHash: string | null;
  completeTxHash: string | null;
  cancelTxHash: string | null;
  cancelledBy: string | null;
  feeWei: string | null;
  transferFeePkr: number | null;
  requestedAt: Date;
  settledAt: Date | null;
}

const COLUMNS = ['id', 'transferId', 'tokenId', 'plate', 'fromWallet', 'toWallet', 'state', 'requestTxHash', 'approveTxHash', 'completeTxHash', 'cancelTxHash', 'cancelledBy', 'feeWei', 'transferFeePkr', 'requestedAt', 'settledAt'];

export const transferRequestExists = async (requestTxHash: string): Promise<boolean> => {
  const [row] = await sql<{ present: boolean }[]>`select exists (select 1 from transfers where request_tx_hash = ${requestTxHash}) as present`;
  return row!.present;
};

export const createTransfer = async (input: { transferId: string; tokenId: number; plate: string; fromWallet: string; toWallet: string; requestTxHash: string; requestedAt: Date }) => {
  await sql`insert into transfers ${sql({ ...input, state: 'requested' }, 'transferId', 'tokenId', 'plate', 'fromWallet', 'toWallet', 'state', 'requestTxHash', 'requestedAt')}`;
};

/** Move the newest transfer of a vehicle that is in one of `fromStates` to a new state. */
export const advanceTransfer = async (
  tokenId: number,
  fromStates: TransferStateName[],
  patch: Partial<{ state: TransferStateName; approveTxHash: string; completeTxHash: string; cancelTxHash: string; cancelledBy: string; feeWei: string; transferFeePkr: number; settledAt: Date }>,
): Promise<Transfer | undefined> => {
  const keys = Object.keys(patch);
  const [row] = await sql<Transfer[]>`
    update transfers set ${fields(patch, ...keys)}
    where id = (select id from transfers where token_id = ${tokenId} and state = any(${fromStates}) order by requested_at desc limit 1)
    returning ${sql(COLUMNS)}`;
  return row;
};

export const latestTransfer = async (tokenId: number): Promise<Transfer | undefined> => {
  const [row] = await sql<Transfer[]>`select ${sql(COLUMNS)} from transfers where token_id = ${tokenId} order by requested_at desc limit 1`;
  return row;
};

export const listTransfersForWallet = async (wallet: string, limit = 100): Promise<Transfer[]> =>
  sql<Transfer[]>`select ${sql(COLUMNS)} from transfers where from_wallet = ${wallet.toLowerCase()} or to_wallet = ${wallet.toLowerCase()} order by requested_at desc limit ${limit}`;

export const listTransfers = async (opts: { state?: TransferStateName; limit?: number }): Promise<Transfer[]> =>
  sql<Transfer[]>`select ${sql(COLUMNS)} from transfers ${opts.state ? sql`where state = ${opts.state}` : sql``} order by requested_at desc limit ${opts.limit ?? 200}`;

export const listTransfersForToken = async (tokenId: number): Promise<Transfer[]> =>
  sql<Transfer[]>`select ${sql(COLUMNS)} from transfers where token_id = ${tokenId} order by requested_at desc`;

/** Transfers still in flight (requested or approved) for these vehicles, newest first. */
export const pendingTransfersFor = async (tokenIds: number[]): Promise<Transfer[]> => {
  if (!tokenIds.length) return [];
  return sql<Transfer[]>`
    select ${sql(COLUMNS)} from transfers where token_id = any(${tokenIds}) and state in ('requested', 'approved') order by requested_at desc`;
};

export const countActiveTransfers = async (): Promise<number> => {
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from transfers where state in ('requested', 'approved')`;
  return row!.n;
};

export const deleteAllTransfers = async () => {
  await sql`delete from transfers`;
};
