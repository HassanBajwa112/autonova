import type { FraudFeatures, TransactionKind } from '@taxtron/shared';
import { sql, likePattern } from '../db/client.ts';

export interface Transaction {
  id: string;
  kind: TransactionKind;
  txHash: string;
  logIndex: number;
  blockNumber: number;
  at: Date;
  tokenId: number | null;
  plate: string | null;
  fromWallet: string | null;
  toWallet: string | null;
  parties: string[];
  amountPkr: number | null;
  amountWei: string | null;
  year: number | null;
  detail: string | null;
  fraudScore: number | null;
}

const COLUMNS = ['id', 'kind', 'txHash', 'logIndex', 'blockNumber', 'at', 'tokenId', 'plate', 'fromWallet', 'toWallet', 'parties', 'amountPkr', 'amountWei', 'year', 'detail', 'fraudScore'];

export interface NewTransaction {
  kind: TransactionKind;
  txHash: string;
  logIndex: number;
  blockNumber: number;
  at: Date;
  tokenId?: number;
  plate?: string;
  fromWallet?: string;
  toWallet?: string;
  parties: string[];
  amountPkr?: number;
  amountWei?: string;
  year?: number;
  detail?: string;
  features?: FraudFeatures;
}

/** Insert the row for an on-chain event. Returns false when it already exists (a replay). */
export const insertTransactionOnce = async (input: NewTransaction): Promise<boolean> => {
  const { features, ...rest } = input;
  const rows = await sql`
    insert into transactions ${sql({ ...rest, features: features ? sql.json(features as never) : null } as never, 'kind', 'txHash', 'logIndex', 'blockNumber', 'at', 'tokenId', 'plate', 'fromWallet', 'toWallet', 'parties', 'amountPkr', 'amountWei', 'year', 'detail', 'features')}
    on conflict (tx_hash, log_index) do nothing
    returning id`;
  return rows.length > 0;
};

export const setFraudScore = async (txHash: string, logIndex: number, score: number) => {
  await sql`update transactions set fraud_score = ${score} where tx_hash = ${txHash} and log_index = ${logIndex}`;
};

/** How many transactions involved this wallet in a time window (inclusive). */
export const countWalletActivity = async (wallet: string, from: Date, to: Date): Promise<number> => {
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from transactions where parties @> ${[wallet.toLowerCase()]} and at >= ${from} and at <= ${to}`;
  return row!.n;
};

export const countTransferRequests = async (tokenId: number, from: Date, to: Date): Promise<number> => {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from transactions where token_id = ${tokenId} and kind = 'transfer_requested' and at >= ${from} and at <= ${to}`;
  return row!.n;
};

/** Features of earlier transactions, newest first: the fraud model learns from past activity. */
export const recentFeatures = async (before: Date, limit = 400): Promise<Partial<FraudFeatures>[]> =>
  (await sql<{ features: Partial<FraudFeatures> }[]>`select features from transactions where features is not null and at < ${before} order by at desc limit ${limit}`).map((row) => row.features);

export const recentTransactions = async (limit: number): Promise<Transaction[]> =>
  sql<Transaction[]>`select ${sql(COLUMNS)} from transactions order by at desc limit ${limit}`;

export const searchTransactions = async (opts: { kind?: string; q?: string; flagged?: boolean; limit: number; skip: number }) => {
  const pattern = opts.q ? likePattern(opts.q) : undefined;
  const where = sql`
    where true
      ${opts.kind ? sql`and kind = ${opts.kind}` : sql``}
      ${opts.flagged ? sql`and fraud_score >= 0.6` : sql``}
      ${pattern ? sql`and (plate ilike ${pattern} or tx_hash ilike ${pattern} or parties @> ${[opts.q!.toLowerCase()]})` : sql``}`;
  const [items, [count]] = await Promise.all([
    sql<Transaction[]>`select ${sql(COLUMNS)} from transactions ${where} order by at desc limit ${opts.limit} offset ${opts.skip}`,
    sql<{ n: number }[]>`select count(*)::int as n from transactions ${where}`,
  ]);
  return { items, total: count!.n };
};

export const transactionsForWallet = async (wallet: string, kinds: TransactionKind[], limit: number, skip: number) => {
  const where = sql`where parties @> ${[wallet.toLowerCase()]} and kind = any(${kinds})`;
  const [items, [count]] = await Promise.all([
    sql<Transaction[]>`select ${sql(COLUMNS)} from transactions ${where} order by at desc limit ${limit} offset ${skip}`,
    sql<{ n: number }[]>`select count(*)::int as n from transactions ${where}`,
  ]);
  return { items, total: count!.n };
};
