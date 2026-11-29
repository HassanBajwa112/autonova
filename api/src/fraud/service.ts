import { FRAUD_FLAG_THRESHOLD, fraudLevel, type FraudFeatures, type FraudScore, type TransactionKind } from '@taxtron/shared';
import { logger } from '../logger.ts';

/** Scores one transaction. `history` is recent feature rows, so "normal" adapts to real usage. */
export interface FraudService {
  score(kind: TransactionKind, features: FraudFeatures, history: Partial<FraudFeatures>[]): Promise<FraudScore>;
  /** Whether the Python model service answered the last request. */
  readonly engineAvailable: () => boolean;
}

const isTransfer = (kind: string) => kind.startsWith('transfer');

/**
 * Rule-only scoring. The same red flags as the Python model, used when that service is
 * unreachable, so a model outage never means unmonitored transactions.
 */
export const rulesScore = (kind: TransactionKind, f: FraudFeatures): FraudScore => {
  let total = 0;
  const reasons: string[] = [];
  const add = (weight: number, text: string) => {
    total += weight;
    reasons.push(text);
  };
  if (isTransfer(kind) && f.vehicle_age_hours < 24) add(0.35, 'Vehicle transferred within 24 hours of being registered');
  else if (isTransfer(kind) && f.vehicle_age_hours < 72) add(0.15, 'Vehicle transferred within 3 days of being registered');
  if (isTransfer(kind) && f.vehicle_transfers_30d >= 3) add(0.35, `Vehicle changed hands ${f.vehicle_transfers_30d} times in 30 days`);
  if (f.events_24h >= 5) add(0.3, `${f.events_24h} transactions from one wallet in 24 hours`);
  else if (f.events_24h >= 3) add(0.15, `${f.events_24h} transactions from one wallet in 24 hours`);
  if (f.events_7d >= 12) add(0.15, `${f.events_7d} transactions from one wallet in a week`);
  if (f.account_age_days < 1) add(0.2, 'Account created less than a day ago');
  if (isTransfer(kind) && f.counterparty_age_days < 1) add(0.25, "Buyer's account was created less than a day ago");
  if (f.off_hours >= 1) add(0.12, 'Made between midnight and 5 am (Pakistan time)');
  const score = Math.min(1, total);
  return { score, level: fraudLevel(score), flagged: score >= FRAUD_FLAG_THRESHOLD, reasons: reasons.slice(0, 5), engine: 'rules' };
};

export const createFraudService = (baseUrl: string | undefined, timeoutMs = 4000): FraudService => {
  let available = false;
  return {
    engineAvailable: () => available,
    async score(kind, features, history) {
      if (!baseUrl) return rulesScore(kind, features);
      try {
        const response = await fetch(`${baseUrl}/score`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ kind, features, history }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) throw new Error(`fraud service answered ${response.status}`);
        const body = (await response.json()) as FraudScore;
        available = true;
        return {
          score: body.score,
          level: fraudLevel(body.score),
          flagged: body.score >= FRAUD_FLAG_THRESHOLD,
          reasons: Array.isArray(body.reasons) ? body.reasons.map(String) : [],
          engine: 'isolation-forest',
        };
      } catch (error) {
        if (available) logger.warn({ err: (error as Error).message }, 'Fraud model service unreachable; using rule-based scoring');
        available = false;
        return rulesScore(kind, features);
      }
    },
  };
};
