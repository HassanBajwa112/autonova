import type { FraudAlertStatus, FraudFeatures, FraudLevel, TransactionKind } from '@taxtron/shared';
import { sql } from '../db/client.ts';

export interface FraudAlert {
  id: string;
  kind: TransactionKind;
  txHash: string;
  tokenId: number | null;
  plate: string | null;
  subjectWallet: string | null;
  score: number;
  level: FraudLevel;
  reasons: string[];
  engine: 'isolation-forest' | 'rules';
  status: FraudAlertStatus;
  reviewNote: string | null;
  reviewedByName: string | null;
  reviewedAt: Date | null;
  at: Date;
}

export const insertFraudAlertOnce = async (alert: {
  kind: TransactionKind; txHash: string; logIndex: number; tokenId?: number; plate?: string; subjectWallet?: string;
  score: number; level: FraudLevel; reasons: string[]; engine: 'isolation-forest' | 'rules'; features?: FraudFeatures; at: Date;
}) => {
  const { features, ...rest } = alert;
  await sql`
    insert into fraud_alerts ${sql({ ...rest, features: features ? sql.json(features as never) : null } as never, 'kind', 'txHash', 'logIndex', 'tokenId', 'plate', 'subjectWallet', 'score', 'level', 'reasons', 'engine', 'features', 'at')}
    on conflict (tx_hash, log_index) do nothing`;
};

const SELECT = () => sql`
  select f.id, f.kind, f.tx_hash, f.token_id, f.plate, f.subject_wallet, f.score, f.level, f.reasons, f.engine, f.status,
         f.review_note, u.full_name as reviewed_by_name, f.reviewed_at, f.at
  from fraud_alerts f left join users u on u.id = f.reviewed_by`;

export const listFraudAlerts = async (opts: { status?: string; limit: number }): Promise<FraudAlert[]> =>
  sql<FraudAlert[]>`${SELECT()} ${opts.status ? sql`where f.status = ${opts.status}` : sql``} order by f.at desc limit ${opts.limit}`;

export const fraudAlertCounts = async (): Promise<Record<string, number>> => {
  const rows = await sql<{ status: string; count: number }[]>`select status, count(*)::int as count from fraud_alerts group by status`;
  return Object.fromEntries(rows.map((r) => [r.status, r.count]));
};

export const countOpenFraudAlerts = async (): Promise<number> => {
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from fraud_alerts where status = 'open'`;
  return row!.n;
};

/** Record an admin's decision. Returns false when the alert does not exist. */
export const reviewFraudAlert = async (id: string, review: { status: 'confirmed' | 'dismissed'; note: string; reviewedBy: string }): Promise<boolean> => {
  const result = await sql`
    update fraud_alerts set status = ${review.status}, review_note = ${review.note}, reviewed_by = ${review.reviewedBy}, reviewed_at = now()
    where id = ${id}`;
  return result.count > 0;
};
