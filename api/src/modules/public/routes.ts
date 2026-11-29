import { Router } from 'express';
import { z } from 'zod';
import { normalizePlate } from '@taxtron/shared';
import type { AppDeps } from '../../deps.ts';
import { validate } from '../../lib/validate.ts';
import { notFound } from '../../lib/errors.ts';
import { sql } from '../../db/client.ts';
import { findVehicleByPlate } from '../../repos/vehicles.ts';
import type { IndexerStatus } from '../../chain/indexer.ts';

const shortWallet = (wallet: string) => `${wallet.slice(0, 6)}…${wallet.slice(-4)}`;

/** GET /api/health: database, chain and indexer status for monitoring and the admin console. */
export const healthRouter = (deps: AppDeps, indexerStatus: () => IndexerStatus) => {
  const router = Router();
  router.get('/health', async (_req, res) => {
    const db = await sql`select 1`.then(() => true).catch(() => false);
    let chain = false;
    if (deps.chain.isConfigured()) chain = await deps.chain.currentYear().then(() => true).catch(() => false);
    res.status(db ? 200 : 503).json({ ok: db && chain, db, chain, uptimeSeconds: Math.round(process.uptime()), indexer: indexerStatus() });
  });
  return router;
};

/** /api/public/*: routes anyone can use without signing in. None of them return personal data. */
export const publicRouter = (deps: AppDeps) => {
  const router = Router();

  /** Fees and the tax schedule, read live from the contract. */
  router.get('/pricing', async (_req, res) => {
    const [fees, schedule, currentYear] = await Promise.all([
      deps.chain.fees(),
      deps.chain.taxSchedule(),
      deps.chain.currentYear(),
    ]);
    res.json({ currentYear, fees, schedule, chainId: deps.chain.chainId, registryAddress: deps.chain.registryAddress });
  });

  /** Verify a plate: is it a real, active AutoNova registration with this year's tax paid? */
  router.get(
    '/verify/:plate',
    validate({ params: z.object({ plate: z.string().min(3).max(15).transform(normalizePlate) }) }),
    async (req, res) => {
      const vehicle = await findVehicleByPlate(req.valid.params.plate);
      if (!vehicle) throw notFound('No registered vehicle with this plate');
      const year = deps.chain.isConfigured() ? await deps.chain.currentYear() : new Date().getUTCFullYear();
      res.json({
        verified: true,
        vehicle: {
          tokenId: vehicle.tokenId,
          plate: vehicle.plate,
          make: vehicle.make,
          model: vehicle.model,
          modelYear: vehicle.modelYear,
          vehicleClass: vehicle.vehicleClass,
          status: vehicle.status,
          registeredYear: vehicle.registeredYear,
          owner: shortWallet(vehicle.ownerWallet),
          taxPaidThisYear: vehicle.taxPayments.some((p) => p.year === year),
          year,
        },
        registryAddress: deps.chain.registryAddress,
        chainId: deps.chain.chainId,
      });
    },
  );

  return router;
};
