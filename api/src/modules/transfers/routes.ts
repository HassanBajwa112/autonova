import { Router } from 'express';
import { z } from 'zod';
import { CNIC_PATTERN, maskCnic, maskName, normalizeCnic, TRANSFER_STATES, type TransferStateName } from '@taxtron/shared';
import type { AppDeps } from '../../deps.ts';
import { validate } from '../../lib/validate.ts';
import { badRequest, notFound } from '../../lib/errors.ts';
import { requireAuth, requireRole } from '../../auth/session.ts';
import { Transfer, type TransferDoc } from '../../models/Transfer.ts';
import { User } from '../../models/User.ts';
import { Vehicle } from '../../models/Vehicle.ts';

const serializeTransfer = (t: TransferDoc, names: Map<string, string>) => ({
  id: t.id as string,
  tokenId: t.tokenId,
  plate: t.plate,
  fromWallet: t.fromWallet,
  fromName: names.get(t.fromWallet) ?? null,
  toWallet: t.toWallet,
  toName: names.get(t.toWallet) ?? null,
  state: t.state,
  requestTxHash: t.requestTxHash,
  approveTxHash: t.approveTxHash ?? null,
  completeTxHash: t.completeTxHash ?? null,
  cancelTxHash: t.cancelTxHash ?? null,
  requestedAt: t.requestedAt,
  settledAt: t.settledAt ?? null,
});

const namesFor = async (transfers: { fromWallet: string; toWallet: string }[], mask: boolean) => {
  const wallets = [...new Set(transfers.flatMap((t) => [t.fromWallet, t.toWallet]))];
  const users = await User.find({ walletAddress: { $in: wallets } }).select('walletAddress fullName').lean();
  return new Map(users.map((u) => [u.walletAddress, mask ? maskName(u.fullName) : u.fullName]));
};

export const transfersRouter = (_deps: AppDeps) => {
  const router = Router();

  /**
   * Seller: find the buyer's wallet by CNIC before calling `requestTransfer`. Only a masked name
   * and CNIC come back, enough to confirm "is this the right person?" without exposing PII.
   */
  router.get(
    '/recipient',
    requireRole('citizen'),
    validate({
      query: z.object({
        cnic: z
          .string()
          .transform(normalizeCnic)
          .refine((v) => CNIC_PATTERN.test(v), 'CNIC must look like 35202-1234567-8.'),
      }),
    }),
    async (req, res) => {
      const cnic: string = req.valid.query.cnic;
      if (cnic === req.user!.cnic) throw badRequest('You cannot transfer a vehicle to yourself.');
      const buyer = await User.findOne({ cnic, role: 'citizen', isActive: true }).lean();
      if (!buyer) throw notFound('No AutoNova account with this CNIC. Ask the buyer to sign up first');
      res.json({
        recipient: { name: maskName(buyer.fullName), cnic: maskCnic(buyer.cnic), walletAddress: buyer.walletAddress },
      });
    },
  );

  router.get('/mine', requireAuth, async (req, res) => {
    const wallet = req.user!.walletAddress;
    const transfers = await Transfer.find({ $or: [{ fromWallet: wallet }, { toWallet: wallet }] })
      .sort({ requestedAt: -1 })
      .limit(100);
    const names = await namesFor(transfers, true);
    res.json({
      outgoing: transfers.filter((t) => t.fromWallet === wallet).map((t) => serializeTransfer(t, names)),
      incoming: transfers.filter((t) => t.toWallet === wallet).map((t) => serializeTransfer(t, names)),
    });
  });

  /** Staff: the transfer approval queue, with full names. */
  router.get(
    '/',
    requireRole('admin', 'inspector'),
    validate({ query: z.object({ state: z.enum(TRANSFER_STATES).optional() }) }),
    async (req, res) => {
      const state = req.valid.query.state as TransferStateName | undefined;
      const transfers: TransferDoc[] = await Transfer.find(state ? { state } : {}).sort({ requestedAt: -1 }).limit(200);
      const names = await namesFor(transfers, false);
      res.json({ transfers: transfers.map((t) => serializeTransfer(t, names)) });
    },
  );

  /** Ownership history of one vehicle, for its owner or staff. */
  router.get(
    '/vehicle/:tokenId',
    requireAuth,
    validate({ params: z.object({ tokenId: z.coerce.number().int().positive() }) }),
    async (req, res) => {
      const tokenId: number = req.valid.params.tokenId;
      const vehicle = await Vehicle.findOne({ tokenId }).lean();
      const staff = req.user!.role !== 'citizen';
      if (!vehicle || (!staff && vehicle.ownerWallet !== req.user!.walletAddress)) throw notFound('Vehicle');
      const transfers = await Transfer.find({ tokenId }).sort({ requestedAt: -1 });
      const names = await namesFor(transfers, !staff);
      res.json({ transfers: transfers.map((t) => serializeTransfer(t, names)) });
    },
  );

  return router;
};
