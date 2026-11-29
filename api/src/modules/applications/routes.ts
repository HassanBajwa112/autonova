import { Router } from 'express';
import { z } from 'zod';
import {
  FUEL_TYPES,
  VEHICLE_CLASSES,
  inspectionIdFor,
  normalizeSerial,
  serialHash,
  vehicleClassIndex,
  type VehicleClass,
} from '@taxtron/shared';
import type { AppDeps } from '../../deps.ts';
import { validate } from '../../lib/validate.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { choosePlate } from '../../lib/plates.ts';
import { isStaff, requireAuth, requireRole } from '../../auth/session.ts';
import { Application, type ApplicationDoc } from '../../models/Application.ts';
import { Appointment } from '../../models/Appointment.ts';
import { CatalogVehicle } from '../../models/CatalogVehicle.ts';
import { nextSequence } from '../../models/Counter.ts';
import { User } from '../../models/User.ts';
import { chassisInUse } from '../catalog/routes.ts';
import { dateProblem, SLOT_TIMES } from '../appointments/slots.ts';

const serial = z.string().trim().min(5, 'Too short.').max(30).transform(normalizeSerial);
const currentYear = new Date().getUTCFullYear();

const CreateApplication = z.object({
  source: z.enum(['catalog', 'manual']),
  chassisNumber: serial,
  engineNumber: serial,
  make: z.string().trim().min(2).max(40),
  model: z.string().trim().min(1).max(40),
  variant: z.string().trim().max(40).optional(),
  modelYear: z.coerce.number().int().min(1950).max(currentYear + 1),
  engineCC: z.coerce.number().int().min(50).max(20_000),
  fuelType: z.enum(FUEL_TYPES),
  color: z.string().trim().min(3).max(30),
  vehicleClass: z.enum(VEHICLE_CLASSES),
  appointment: z.object({ date: z.string(), time: z.string() }),
});

const idParam = z.object({ applicationId: z.string().regex(/^APP-\d{4}-\d{5,}$/) });

export const serializeApplication = (app: ApplicationDoc, opts: { includeApplicant?: boolean } = {}) => {
  const applicant = app.populated('applicant') ? (app.applicant as unknown as Record<string, unknown>) : null;
  return {
    applicationId: app.applicationId,
    inspectionId: app.inspectionId,
    status: app.status,
    vehicle: app.vehicle,
    source: app.source,
    appointment: app.appointment,
    plate: app.plate ?? null,
    totalFeePkr: app.totalFeePkr ?? null,
    inspectorNotes: app.inspectorNotes ?? null,
    rejectionReason: app.rejectionReason ?? null,
    approvalTxHash: app.approvalTxHash ?? null,
    approvedAt: app.approvedAt ?? null,
    tokenId: app.tokenId ?? null,
    registrationTxHash: app.registrationTxHash ?? null,
    registeredAt: app.registeredAt ?? null,
    applicantWallet: app.applicantWallet,
    createdAt: app.createdAt,
    ...(opts.includeApplicant && applicant
      ? {
          applicant: {
            id: String(applicant._id),
            fullName: applicant.fullName,
            fatherName: applicant.fatherName ?? null,
            cnic: applicant.cnic,
            email: applicant.email,
            phone: applicant.phone ?? null,
          },
        }
      : {}),
  };
};

export const applicationsRouter = (deps: AppDeps) => {
  const router = Router();

  const load = async (applicationId: string) => {
    const app = await Application.findOne({ applicationId }).populate('applicant');
    if (!app) throw notFound('Application');
    return app;
  };

  /** Citizen: submit a vehicle for registration and book the inspection slot in one step. */
  router.post('/', requireRole('citizen'), validate({ body: CreateApplication }), async (req, res) => {
    const input = req.valid.body as z.infer<typeof CreateApplication>;
    const user = req.user!;

    const problem = dateProblem(input.appointment.date);
    if (problem) throw badRequest(problem);
    if (!SLOT_TIMES.includes(input.appointment.time)) throw badRequest('Pick one of the listed time slots.');

    // Catalog applications use the catalog's data, not whatever the browser sent.
    let vehicle = {
      make: input.make,
      model: input.model,
      variant: input.variant,
      modelYear: input.modelYear,
      engineCC: input.engineCC,
      fuelType: input.fuelType,
      color: input.color,
      vehicleClass: input.vehicleClass as VehicleClass,
      chassisNumber: input.chassisNumber,
      engineNumber: input.engineNumber,
    };
    if (input.source === 'catalog') {
      const record = await CatalogVehicle.findOne({ chassisNumber: input.chassisNumber }).lean();
      if (!record) throw badRequest('This chassis number is not in the catalog. Enter the details manually.');
      vehicle = {
        make: record.make,
        model: record.model,
        variant: record.variant ?? undefined,
        modelYear: record.modelYear,
        engineCC: record.engineCC,
        fuelType: record.fuelType as (typeof FUEL_TYPES)[number],
        color: input.color || record.color || 'Unknown',
        vehicleClass: record.vehicleClass as VehicleClass,
        chassisNumber: record.chassisNumber,
        engineNumber: record.engineNumber,
      };
    }

    if (await chassisInUse(deps, vehicle.chassisNumber)) {
      throw conflict('This vehicle is already registered or has an application in progress.');
    }

    let appointment;
    try {
      appointment = await Appointment.create({ ...input.appointment, bookedBy: user._id });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw conflict('That time slot was just taken. Please pick another.');
      }
      throw error;
    }

    try {
      const sequence = await nextSequence(`application-${currentYear}`);
      const applicationId = `APP-${currentYear}-${String(sequence).padStart(5, '0')}`;
      const app = await Application.create({
        applicationId,
        inspectionId: inspectionIdFor(applicationId),
        applicant: user._id,
        applicantWallet: user.walletAddress,
        totalFeePkr: (await deps.chain.fees().catch(() => undefined))?.registrationFeePkr,
        vehicle,
        source: input.source,
        appointment: input.appointment,
      });
      appointment.application = app._id;
      await appointment.save();
      res.status(201).json({ application: serializeApplication(app) });
    } catch (error) {
      await appointment.deleteOne(); // free the slot if the application could not be saved
      throw error;
    }
  });

  router.get('/mine', requireAuth, async (req, res) => {
    const apps = await Application.find({ applicant: req.user!._id }).sort({ createdAt: -1 });
    res.json({ applications: apps.map((app) => serializeApplication(app)) });
  });

  /** Staff: the inspection queue. */
  router.get(
    '/',
    requireRole('inspector', 'admin'),
    validate({
      query: z.object({
        status: z.enum(['submitted', 'approved', 'rejected', 'registered']).optional(),
        q: z.string().trim().max(50).optional(),
      }),
    }),
    async (req, res) => {
      const { status, q } = req.valid.query as { status?: string; q?: string };
      const filter: Record<string, unknown> = {};
      if (status) filter.status = status;
      if (q) {
        const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        const users = await User.find({ $or: [{ fullName: pattern }, { cnic: pattern }] }).select('_id').lean();
        filter.$or = [
          { applicationId: pattern },
          { plate: pattern },
          { 'vehicle.chassisNumber': pattern },
          { applicant: { $in: users.map((u) => u._id) } },
        ];
      }
      const apps = await Application.find(filter).sort({ createdAt: -1 }).limit(200).populate('applicant');
      res.json({ applications: apps.map((app) => serializeApplication(app, { includeApplicant: true })) });
    },
  );

  router.get('/:applicationId', requireAuth, validate({ params: idParam }), async (req, res) => {
    const app = await load(req.valid.params.applicationId);
    const staff = isStaff(req.user!.role);
    const applicantId = String((app.applicant as unknown as { _id: unknown })._id);
    if (!staff && applicantId !== req.user!.id) throw notFound('Application');
    res.json({ application: serializeApplication(app, { includeApplicant: staff }) });
  });

  /** Citizen: withdraw an application before it is reviewed, freeing the appointment slot. */
  router.delete('/:applicationId', requireRole('citizen'), validate({ params: idParam }), async (req, res) => {
    const app = await load(req.valid.params.applicationId);
    if (String((app.applicant as unknown as { _id: unknown })._id) !== req.user!.id) throw notFound('Application');
    if (app.status !== 'submitted' || app.plate) {
      throw conflict('This application is already being processed and can no longer be withdrawn.');
    }
    await Appointment.deleteOne({ application: app._id });
    await app.deleteOne();
    res.status(204).end();
  });

  /**
   * Inspector: reserve a plate and get the exact arguments for `approveInspection`. The inspector
   * signs that transaction with their own wallet; the application only becomes `approved` once
   * the indexer sees the InspectionApproved event. The API never approves anything by itself.
   */
  router.post(
    '/:applicationId/prepare-approval',
    requireRole('inspector', 'admin'),
    validate({
      params: idParam,
      body: z.object({
        plate: z.string().trim().max(12).optional(),
        notes: z.string().trim().max(1000).optional(),
      }),
    }),
    async (req, res) => {
      if (!deps.chain.isConfigured() || !deps.chain.registryAddress) {
        throw conflict('The contract is not deployed. Run `npm run deploy:local`.');
      }
      const app = await load(req.valid.params.applicationId);
      if (app.status !== 'submitted') throw conflict(`This application is already ${app.status}.`);
      const vehicle = app.vehicle!;
      if (await chassisInUse(deps, vehicle.chassisNumber, app.applicationId)) {
        throw conflict('This chassis number is already registered or under another application.');
      }

      const body = req.valid.body as { plate?: string; notes?: string };
      const plate =
        body.plate || !app.plate
          ? await choosePlate(deps.chain, app.applicationId, body.plate, deps.config.platePrefix)
          : app.plate;
      app.plate = plate;
      if (body.notes !== undefined) app.inspectorNotes = body.notes;
      app.reviewedBy = req.user!._id;
      await app.save();

      res.json({
        application: serializeApplication(app, { includeApplicant: true }),
        transaction: {
          chainId: deps.chain.chainId,
          address: deps.chain.registryAddress,
          functionName: 'approveInspection',
          args: {
            inspectionId: app.inspectionId,
            applicant: app.applicantWallet,
            spec: {
              make: vehicle.make,
              model: vehicle.model,
              plate,
              modelYear: vehicle.modelYear,
              engineCC: vehicle.engineCC,
              vehicleClass: vehicleClassIndex(vehicle.vehicleClass as VehicleClass),
              chassisHash: serialHash(vehicle.chassisNumber),
              engineHash: serialHash(vehicle.engineNumber),
            },
          },
        },
      });
    },
  );

  /** Inspector: reject an application that has not been approved on-chain. */
  router.post(
    '/:applicationId/reject',
    requireRole('inspector', 'admin'),
    validate({ params: idParam, body: z.object({ reason: z.string().trim().min(5, 'Give the applicant a reason.').max(1000) }) }),
    async (req, res) => {
      const app = await load(req.valid.params.applicationId);
      if (app.status === 'approved') {
        throw conflict('This application is approved on the blockchain. Revoke the approval with your wallet instead.');
      }
      if (app.status !== 'submitted') throw conflict(`This application is already ${app.status}.`);
      app.status = 'rejected';
      app.rejectionReason = req.valid.body.reason;
      app.reviewedBy = req.user!._id;
      app.set('plate', undefined);
      await app.save();
      await Appointment.updateOne({ application: app._id }, { status: 'completed' });
      res.json({ application: serializeApplication(app, { includeApplicant: true }) });
    },
  );

  return router;
};

