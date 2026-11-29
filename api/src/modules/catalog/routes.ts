import { Router } from 'express';
import { z } from 'zod';
import { normalizeSerial, serialHash } from '@taxtron/shared';
import type { AppDeps } from '../../deps.ts';
import { validate } from '../../lib/validate.ts';
import { notFound, unavailable } from '../../lib/errors.ts';
import { requireAuth } from '../../auth/session.ts';
import { CatalogVehicle } from '../../models/CatalogVehicle.ts';
import { Application } from '../../models/Application.ts';

/** Is this chassis already registered, or part of an application in progress? */
export const chassisInUse = async (deps: AppDeps, chassisNumber: string, exceptApplicationId?: string) => {
  const active = await Application.exists({
    'vehicle.chassisNumber': chassisNumber,
    status: { $in: ['submitted', 'approved', 'registered'] },
    ...(exceptApplicationId ? { applicationId: { $ne: exceptApplicationId } } : {}),
  });
  if (active) return true;
  if (!deps.chain.isConfigured()) throw unavailable('The blockchain network is not available. Please try again shortly.');
  // SRS use case 4.6.3: "Blockchain network must be available."
  return !(await deps.chain.isChassisAvailable(serialHash(chassisNumber)).catch(() => {
    throw unavailable('The blockchain network is not available. Please try again shortly.');
  }));
};

export const catalogRouter = (deps: AppDeps) => {
  const router = Router();

  /** Look up manufacturer data by chassis number to pre-fill the registration form. */
  router.get(
    '/:chassisNumber',
    requireAuth,
    validate({ params: z.object({ chassisNumber: z.string().min(5).max(30).transform(normalizeSerial) }) }),
    async (req, res) => {
      const chassisNumber: string = req.valid.params.chassisNumber;
      const record = await CatalogVehicle.findOne({ chassisNumber }).lean();
      if (!record) throw notFound('No vehicle with this chassis number in the catalog');
      res.json({
        vehicle: {
          chassisNumber: record.chassisNumber,
          engineNumber: record.engineNumber,
          make: record.make,
          model: record.model,
          variant: record.variant ?? null,
          modelYear: record.modelYear,
          engineCC: record.engineCC,
          fuelType: record.fuelType,
          color: record.color ?? null,
          vehicleClass: record.vehicleClass,
        },
        alreadyRegistered: await chassisInUse(deps, chassisNumber),
      });
    },
  );

  return router;
};
