import { Router } from 'express';
import { z } from 'zod';
import type { TransactionKind } from '@taxtron/shared';
import type { AppDeps } from '../../deps.ts';
import { validate } from '../../lib/validate.ts';
import { requireAuth } from '../../auth/session.ts';
import { Transaction, type TransactionDoc } from '../../models/Transaction.ts';

export const serializeTransaction = (t: TransactionDoc) => ({
  id: t.id as string,
  kind: t.kind,
  txHash: t.txHash,
  blockNumber: t.blockNumber,
  at: t.at,
  tokenId: t.tokenId ?? null,
  plate: t.plate ?? null,
  fromWallet: t.fromWallet ?? null,
  toWallet: t.toWallet ?? null,
  amountPkr: t.amountPkr ?? null,
  year: t.year ?? null,
  detail: t.detail ?? null,
});

const TAX: TransactionKind[] = ['tax_paid'];
const OWNERSHIP: TransactionKind[] = ['vehicle_registered', 'transfer_requested', 'transfer_approved', 'transfer_cancelled', 'transfer_completed'];

/** SRS: "User can view transaction history (tax and ownership)". */
export const historyRouter = (_deps: AppDeps) => {
  const router = Router();

  router.get(
    '/mine',
    requireAuth,
    validate({
      query: z.object({
        type: z.enum(['tax', 'ownership', 'all']).default('all'),
        limit: z.coerce.number().int().min(1).max(200).default(50),
        skip: z.coerce.number().int().min(0).default(0),
      }),
    }),
    async (req, res) => {
      const { type, limit, skip } = req.valid.query as { type: 'tax' | 'ownership' | 'all'; limit: number; skip: number };
      const kinds = type === 'tax' ? TAX : type === 'ownership' ? OWNERSHIP : [...TAX, ...OWNERSHIP];
      const filter = { parties: req.user!.walletAddress, kind: { $in: kinds } };
      const [items, total] = await Promise.all([
        Transaction.find(filter).sort({ at: -1 }).skip(skip).limit(limit),
        Transaction.countDocuments(filter),
      ]);
      res.json({ total, transactions: items.map(serializeTransaction) });
    },
  );

  return router;
};
