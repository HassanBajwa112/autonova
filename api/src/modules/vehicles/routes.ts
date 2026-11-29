import { Router } from 'express';
import { z } from 'zod';
import { normalizePlate } from '@taxtron/shared';
import type { AppDeps } from '../../deps.ts';
import { validate } from '../../lib/validate.ts';
import { conflict, notFound, unavailable } from '../../lib/errors.ts';
import { isStaff, requireAuth, requireRole } from '../../auth/session.ts';
import { Vehicle, type VehicleDoc } from '../../models/Vehicle.ts';
import { FUEL_TYPES } from '@taxtron/shared';
import { Transfer } from '../../models/Transfer.ts';
import { OwnershipHistory } from '../../models/OwnershipHistory.ts';
import type { UserDoc } from '../../models/User.ts';

export const serializeVehicle = (v: VehicleDoc) => ({
  tokenId: v.tokenId,
  plate: v.plate,
  ownerWallet: v.ownerWallet,
  make: v.make,
  model: v.model,
  modelYear: v.modelYear,
  engineCC: v.engineCC,
  vehicleClass: v.vehicleClass,
  status: v.status,
  statusReason: v.statusReason ?? null,
  registeredYear: v.registeredYear,
  registeredAt: v.registeredAt,
  registrationNumber: v.plate,
  isVerified: v.isVerified,
  color: v.color ?? null,
  fuelType: v.fuelType ?? null,
  archived: v.archived,
  registrationTxHash: v.registrationTxHash,
  metadataUri: v.metadataUri ?? null,
  taxPayments: v.taxPayments,
});

const tokenParam = z.object({ tokenId: z.coerce.number().int().positive() });

export const vehiclesRouter = (deps: AppDeps) => {
  const router = Router();

  const loadVisible = async (tokenId: number, user: UserDoc) => {
    const vehicle = await Vehicle.findOne({ tokenId });
    // Hide other people's vehicles behind 404 rather than 403, so IDs can't be probed.
    if (!vehicle || (!isStaff(user.role) && vehicle.ownerWallet !== user.walletAddress)) throw notFound('Vehicle');
    return vehicle;
  };

  router.get('/mine', requireAuth, async (req, res) => {
    const wallet = req.user!.walletAddress;
    const vehicles = await Vehicle.find({ ownerWallet: wallet, archived: { $ne: true } }).sort({ registeredAt: -1 });
    const pending = await Transfer.find({
      tokenId: { $in: vehicles.map((v) => v.tokenId) },
      state: { $in: ['requested', 'approved'] },
    }).lean();
    const pendingByToken = new Map(pending.map((t) => [t.tokenId, t]));
    const currentYear = deps.chain.isConfigured() ? await deps.chain.currentYear() : new Date().getUTCFullYear();
    res.json({
      currentYear,
      vehicles: vehicles.map((v) => ({
        ...serializeVehicle(v),
        taxPaidThisYear: v.taxPayments.some((p) => p.year === currentYear),
        pendingTransfer: pendingByToken.get(v.tokenId)
          ? { state: pendingByToken.get(v.tokenId)!.state, toWallet: pendingByToken.get(v.tokenId)!.toWallet }
          : null,
      })),
    });
  });

  /** Staff: search registered vehicles by plate. */
  router.get(
    '/',
    requireRole('inspector', 'admin'),
    validate({ query: z.object({ plate: z.string().trim().max(12).optional() }) }),
    async (req, res) => {
      const plate = req.valid.query.plate as string | undefined;
      const filter = { archived: { $ne: true }, ...(plate ? { plate: new RegExp(`^${normalizePlate(plate)}`) } : {}) };
      const vehicles = await Vehicle.find(filter).sort({ registeredAt: -1 }).limit(200);
      res.json({ vehicles: vehicles.map(serializeVehicle) });
    },
  );

  router.get('/:tokenId', requireAuth, validate({ params: tokenParam }), async (req, res) => {
    const vehicle = await loadVisible(req.valid.params.tokenId, req.user!);
    const transfer = await Transfer.findOne({ tokenId: vehicle.tokenId, state: { $in: ['requested', 'approved'] } }).lean();
    res.json({
      vehicle: { ...serializeVehicle(vehicle), history: vehicle.history },
      pendingTransfer: transfer ? { state: transfer.state, toWallet: transfer.toWallet, requestedAt: transfer.requestedAt } : null,
    });
  });

  /** Live from the contract: every unpaid year with its exact amount in PKR and wei. */
  router.get('/:tokenId/tax', requireAuth, validate({ params: tokenParam }), async (req, res) => {
    const vehicle = await loadVisible(req.valid.params.tokenId, req.user!);
    const [outstanding, currentYear] = await Promise.all([
      deps.chain.outstandingTax(vehicle.tokenId),
      deps.chain.currentYear(),
    ]);
    res.json({ tokenId: vehicle.tokenId, currentYear, outstanding, paid: vehicle.taxPayments });
  });

  /** CRUD "update": the owner (or an admin) corrects off-chain details such as a repaint. */
  router.patch(
    '/:tokenId',
    requireAuth,
    validate({
      params: tokenParam,
      body: z
        .object({ color: z.string().trim().min(3).max(30).optional(), fuelType: z.enum(FUEL_TYPES).optional() })
        .refine((body) => body.color !== undefined || body.fuelType !== undefined, 'Nothing to update.'),
    }),
    async (req, res) => {
      const vehicle = await loadVisible(req.valid.params.tokenId, req.user!);
      if (req.user!.role === 'inspector') throw notFound('Vehicle');
      Object.assign(vehicle, req.valid.body);
      await vehicle.save();
      res.json({ vehicle: serializeVehicle(vehicle) });
    },
  );

  /**
   * CRUD "delete": an admin retires the off-chain record of a vehicle that has been suspended
   * (scrapped, stolen). The blockchain record cannot be erased, by design: it stays verifiable.
   */
  router.delete('/:tokenId', requireRole('admin'), validate({ params: tokenParam }), async (req, res) => {
    const vehicle = await Vehicle.findOne({ tokenId: req.valid.params.tokenId });
    if (!vehicle) throw notFound('Vehicle');
    if (vehicle.status !== 'Suspended') throw conflict('Suspend the vehicle on the blockchain first, then retire its record.');
    vehicle.archived = true;
    await vehicle.save();
    res.status(204).end();
  });

  /** SRS: "User can verify their vehicle data". Compares what AutoNova shows with the blockchain. */
  router.get('/:tokenId/verify', requireAuth, validate({ params: tokenParam }), async (req, res) => {
    const vehicle = await loadVisible(req.valid.params.tokenId, req.user!);
    let onChain;
    try {
      onChain = await deps.chain.readVehicle(vehicle.tokenId);
    } catch {
      throw unavailable('The blockchain network is unavailable. Please try again shortly.');
    }
    const checks = [
      ['Registration number', vehicle.plate, onChain.plate],
      ['Owner wallet', vehicle.ownerWallet, onChain.owner.toLowerCase()],
      ['Make', vehicle.make, onChain.make],
      ['Model', vehicle.model, onChain.model],
      ['Model year', String(vehicle.modelYear), String(onChain.modelYear)],
      ['Engine size (cc)', String(vehicle.engineCC), String(onChain.engineCC)],
      ['Vehicle class', vehicle.vehicleClass, onChain.vehicleClass],
      ['Status', vehicle.status, onChain.status],
    ].map(([field, recorded, chain]) => ({ field, recorded, onChain: chain, match: recorded === chain }));
    res.json({ tokenId: vehicle.tokenId, verified: checks.every((c) => c.match), checkedAt: new Date().toISOString(), checks });
  });

  /** ER diagram: OwnershipHistory. Every owner, with start and end dates. */
  router.get('/:tokenId/ownership-history', requireAuth, validate({ params: tokenParam }), async (req, res) => {
    const vehicle = await loadVisible(req.valid.params.tokenId, req.user!);
    const periods = await OwnershipHistory.find({ tokenId: vehicle.tokenId }).sort({ startDate: -1 });
    const staff = isStaff(req.user!.role);
    res.json({
      owners: periods.map((p) => ({
        ownerWallet: p.ownerWallet,
        // Previous and current owners' names are private; staff and the current owner may see them.
        ownerName: staff || p.ownerWallet === req.user!.walletAddress ? (p.ownerName ?? null) : null,
        startDate: p.startDate,
        endDate: p.endDate ?? null,
        current: !p.endDate,
      })),
    });
  });

  return router;
};
