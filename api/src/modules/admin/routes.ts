import { Router, type Response } from 'express';
import { z } from 'zod';
import { getAddress, isAddress } from 'viem';
import {
  CNIC_PATTERN,
  FUEL_TYPES,
  VEHICLE_CLASSES,
  FRAUD_ALERT_STATUSES,
  type FraudAlertStatus,
  TRANSACTION_KINDS,
  classForBodyType,
  daysUntilTaxDeadline,
  normalizeCnic,
  normalizeSerial,
  taxDeadline,
} from '@taxtron/shared';
import type { AppDeps } from '../../deps.ts';
import { validate } from '../../lib/validate.ts';
import { conflict, notFound } from '../../lib/errors.ts';
import { hashPassword } from '../../lib/password.ts';
import { requireRole } from '../../auth/session.ts';
import { Application } from '../../models/Application.ts';
import { CatalogVehicle } from '../../models/CatalogVehicle.ts';
import { Transfer } from '../../models/Transfer.ts';
import { User, toSelf } from '../../models/User.ts';
import { Vehicle } from '../../models/Vehicle.ts';
import { FraudAlert } from '../../models/FraudAlert.ts';
import { Transaction } from '../../models/Transaction.ts';
import { todayInPakistan } from '../appointments/slots.ts';
import { serializeTransaction } from '../history/routes.ts';
import type { IndexerStatus } from '../../chain/indexer.ts';

const CatalogRow = z.object({
  chassisNumber: z.string().min(5).max(30).transform(normalizeSerial),
  engineNumber: z.string().min(3).max(30).transform(normalizeSerial),
  make: z.string().trim().min(2).max(40),
  model: z.string().trim().min(1).max(40),
  variant: z.string().trim().max(40).optional(),
  modelYear: z.coerce.number().int().min(1950).max(2100),
  engineCC: z.coerce.number().int().min(50).max(20_000),
  fuelType: z.enum(FUEL_TYPES).default('Petrol'),
  color: z.string().trim().max(30).optional(),
  bodyType: z.string().trim().max(30).optional(),
  vehicleClass: z.enum(VEHICLE_CLASSES).optional(),
  basePrice: z.coerce.number().min(0).optional(),
  taxRate: z.coerce.number().min(0).max(100).optional(),
});

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const csvCell = (value: unknown) => {
  const text = value === undefined || value === null ? '' : String(value);
  // Prefix formula-looking cells so spreadsheets don't execute them (CSV injection).
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const sendCsv = (res: Response, filename: string, header: string[], rows: unknown[][]) => {
  res
    .type('text/csv')
    .set('Content-Disposition', `attachment; filename="${filename}"`)
    .send([header, ...rows].map((row) => row.map(csvCell).join(',')).join('\n') + '\n');
};

export const adminRouter = (deps: AppDeps, indexerStatus: () => IndexerStatus) => {
  const router = Router();
  router.use(requireRole('admin', 'inspector'));

  router.get('/stats', async (_req, res) => {
    const year = deps.chain.isConfigured() ? await deps.chain.currentYear() : new Date().getUTCFullYear();
    const [byStatus, vehicles, activeTransfers, taxThisYear, citizens, openFraud, activeVehicles, recent] = await Promise.all([
      Application.aggregate<{ _id: string; count: number }>([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Vehicle.countDocuments(),
      Transfer.countDocuments({ state: { $in: ['requested', 'approved'] } }),
      Vehicle.aggregate<{ total: number; count: number }>([
        { $unwind: '$taxPayments' },
        { $match: { 'taxPayments.year': year } },
        { $group: { _id: null, total: { $sum: '$taxPayments.amountPkr' }, count: { $sum: 1 } } },
      ]),
      User.countDocuments({ role: 'citizen' }),
      FraudAlert.countDocuments({ status: 'open' }),
      Vehicle.countDocuments({ status: 'Active', archived: { $ne: true } }),
      Transaction.find().sort({ at: -1 }).limit(6),
    ]);
    const paidThisYear = taxThisYear[0]?.count ?? 0;
    res.json({
      openFraudAlerts: openFraud,
      compliancePercent: activeVehicles ? Math.round((paidThisYear / activeVehicles) * 100) : 100,
      recentTransactions: recent.map(serializeTransaction),
      year,
      applications: Object.fromEntries(byStatus.map((s) => [s._id, s.count])),
      vehicles,
      citizens,
      activeTransfers,
      taxCollectedPkr: taxThisYear[0]?.total ?? 0,
      taxPaymentsThisYear: taxThisYear[0]?.count ?? 0,
      indexer: indexerStatus(),
    });
  });

  // ------------------------------------------------------------------ admin-only below

  router.get(
    '/users',
    requireRole('admin'),
    validate({ query: z.object({ role: z.enum(['citizen', 'inspector', 'admin']).optional(), q: z.string().max(50).optional() }) }),
    async (req, res) => {
      const { role, q } = req.valid.query as { role?: string; q?: string };
      const filter: Record<string, unknown> = {};
      if (role) filter.role = role;
      if (q) {
        const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        filter.$or = [{ fullName: pattern }, { email: pattern }, { cnic: pattern }, { walletAddress: pattern }];
      }
      const users = await User.find(filter).sort({ createdAt: -1 }).limit(200);
      res.json({ users: users.map((u) => ({ ...toSelf(u), isActive: u.isActive, lastLoginAt: u.lastLoginAt ?? null })) });
    },
  );

  /**
   * Create an inspector or admin account. Their wallet also needs the matching on-chain role,
   * which the admin grants from the console with their own wallet (`grantRole`).
   */
  router.post(
    '/staff',
    requireRole('admin'),
    validate({
      body: z.object({
        fullName: z.string().trim().min(3).max(100),
        email: z.email().transform((v) => v.toLowerCase()),
        cnic: z.string().transform(normalizeCnic).refine((v) => CNIC_PATTERN.test(v), 'Invalid CNIC.'),
        walletAddress: z.string().refine((v) => isAddress(v, { strict: false }), 'Invalid wallet address.').transform((v) => getAddress(v).toLowerCase()),
        role: z.enum(['inspector', 'admin']),
        password: z.string().min(12, 'Staff passwords need at least 12 characters.').max(200),
      }),
    }),
    async (req, res) => {
      const { password, ...profile } = req.valid.body;
      const clash = await User.exists({ $or: [{ email: profile.email }, { cnic: profile.cnic }, { walletAddress: profile.walletAddress }] });
      if (clash) throw conflict('A user with this email, CNIC or wallet already exists.');
      const user = await User.create({ ...profile, passwordHash: await hashPassword(password) });
      res.status(201).json({ user: toSelf(user) });
    },
  );

  router.patch(
    '/users/:id',
    requireRole('admin'),
    validate({
      params: z.object({ id: z.string().regex(/^[0-9a-f]{24}$/) }),
      body: z.object({ isActive: z.boolean().optional(), isVerified: z.boolean().optional() }).refine((b) => b.isActive !== undefined || b.isVerified !== undefined, 'Nothing to update.'),
    }),
    async (req, res) => {
      if (req.valid.params.id === req.user!.id && req.valid.body.isActive === false) throw conflict('You cannot deactivate your own account.');
      const user = await User.findByIdAndUpdate(req.valid.params.id, req.valid.body, { new: true });
      if (!user) throw notFound('User');
      res.json({ user: { ...toSelf(user), isActive: user.isActive, isVerified: user.isVerified } });
    },
  );

  /** Bulk add or update catalog records (replaces the old unauthenticated bulk import). */
  router.post(
    '/catalog',
    requireRole('admin'),
    validate({ body: z.object({ vehicles: z.array(z.unknown()).min(1).max(1000) }) }),
    async (req, res) => {
      const rows = req.valid.body.vehicles as unknown[];
      const errors: { row: number; message: string }[] = [];
      const ops = [];
      for (const [index, raw] of rows.entries()) {
        const parsed = CatalogRow.safeParse(raw);
        if (!parsed.success) {
          errors.push({ row: index + 1, message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
          continue;
        }
        const row = parsed.data;
        const doc = { ...row, vehicleClass: row.vehicleClass ?? classForBodyType(row.bodyType ?? 'car') };
        ops.push({ updateOne: { filter: { chassisNumber: row.chassisNumber }, update: { $set: doc }, upsert: true } });
      }
      const result = ops.length ? await CatalogVehicle.bulkWrite(ops) : { upsertedCount: 0, modifiedCount: 0 };
      res.json({ inserted: result.upsertedCount, updated: result.modifiedCount, errors });
    },
  );

  // ------------------------------------------------------------------ blockchain monitor

  /** SRS: "Admin can monitor all transactions on the blockchain." */
  router.get(
    '/transactions',
    requireRole('admin'),
    validate({
      query: z.object({
        kind: z.enum(TRANSACTION_KINDS).optional(),
        q: z.string().trim().max(80).optional(),
        flagged: z.enum(['true']).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
        skip: z.coerce.number().int().min(0).default(0),
      }),
    }),
    async (req, res) => {
      const { kind, q, flagged, limit, skip } = req.valid.query as { kind?: string; q?: string; flagged?: string; limit: number; skip: number };
      const filter: Record<string, unknown> = {};
      if (kind) filter.kind = kind;
      if (flagged) filter.fraudScore = { $gte: 0.6 };
      if (q) {
        const pattern = new RegExp(escapeRegex(q), 'i');
        filter.$or = [{ plate: pattern }, { txHash: pattern }, { parties: q.toLowerCase() }];
      }
      const [items, total] = await Promise.all([Transaction.find(filter).sort({ at: -1 }).skip(skip).limit(limit), Transaction.countDocuments(filter)]);
      res.json({ total, transactions: items.map((t) => ({ ...serializeTransaction(t), fraudScore: t.fraudScore ?? null })) });
    },
  );

  // ------------------------------------------------------------------ tax records and reports

  /** SRS: "Admin can access tax payment records." */
  router.get(
    '/tax-payments',
    requireRole('admin'),
    validate({
      query: z.object({
        year: z.coerce.number().int().min(2000).max(2200).optional(),
        q: z.string().trim().max(40).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
        skip: z.coerce.number().int().min(0).default(0),
      }),
    }),
    async (req, res) => {
      const { year, q, limit, skip } = req.valid.query as { year?: number; q?: string; limit: number; skip: number };
      const match: Record<string, unknown> = {};
      if (q) match.plate = new RegExp(`^${escapeRegex(q.toUpperCase())}`);
      const pipeline = [
        { $match: match },
        { $unwind: '$taxPayments' },
        ...(year ? [{ $match: { 'taxPayments.year': year } }] : []),
        { $sort: { 'taxPayments.paidAt': -1 as const } },
        { $project: { _id: 0, tokenId: 1, plate: 1, ownerName: 1, vehicleClass: 1, year: '$taxPayments.year', amountPkr: '$taxPayments.amountPkr', payer: '$taxPayments.payer', txHash: '$taxPayments.txHash', paidAt: '$taxPayments.paidAt' } },
      ];
      const [rows, totals] = await Promise.all([
        Vehicle.aggregate([...pipeline, { $skip: skip }, { $limit: limit }]),
        Vehicle.aggregate([...pipeline, { $group: { _id: null, count: { $sum: 1 }, amountPkr: { $sum: '$amountPkr' } } }]),
      ]);
      res.json({ total: totals[0]?.count ?? 0, totalPkr: totals[0]?.amountPkr ?? 0, payments: rows });
    },
  );

  /**
   * SRS: "Admin can generate reports related to tax compliance." For a year: how many active
   * vehicles have paid, what was collected, and who has not paid. `format=csv` downloads it.
   */
  router.get(
    '/reports/tax-compliance',
    requireRole('admin'),
    validate({ query: z.object({ year: z.coerce.number().int().min(2000).max(2200).optional(), format: z.enum(['json', 'csv']).default('json') }) }),
    async (req, res) => {
      const today = todayInPakistan();
      const year = (req.valid.query as { year?: number }).year ?? Number(today.slice(0, 4));
      const vehicles = await Vehicle.find({ registeredYear: { $lte: year }, status: 'Active', archived: { $ne: true } }).sort({ plate: 1 }).lean();
      const rows = vehicles.map((v) => {
        const payment = v.taxPayments.find((p) => p.year === year);
        return {
          tokenId: v.tokenId,
          plate: v.plate,
          ownerName: v.ownerName ?? '',
          ownerWallet: v.ownerWallet,
          make: v.make,
          model: v.model,
          vehicleClass: v.vehicleClass,
          paid: Boolean(payment),
          amountPkr: payment?.amountPkr ?? 0,
          paidAt: payment?.paidAt ?? null,
        };
      });
      if ((req.valid.query as { format: string }).format === 'csv') {
        return sendCsv(
          res,
          `tax-compliance-${year}.csv`,
          ['Plate', 'Make', 'Model', 'Class', 'Owner', 'Owner wallet', `${year} tax`, 'Amount (PKR)', 'Paid on'],
          rows.map((r) => [r.plate, r.make, r.model, r.vehicleClass, r.ownerName, r.ownerWallet, r.paid ? 'Paid' : 'Unpaid', r.amountPkr, r.paidAt ? new Date(r.paidAt).toISOString().slice(0, 10) : '']),
        );
      }
      const paid = rows.filter((r) => r.paid);
      const byClass = Object.values(
        rows.reduce<Record<string, { vehicleClass: string; vehicles: number; paid: number; collectedPkr: number }>>((acc, r) => {
          const entry = (acc[r.vehicleClass] ??= { vehicleClass: r.vehicleClass, vehicles: 0, paid: 0, collectedPkr: 0 });
          entry.vehicles += 1;
          entry.paid += r.paid ? 1 : 0;
          entry.collectedPkr += r.amountPkr;
          return acc;
        }, {}),
      );
      res.json({
        year,
        deadline: taxDeadline(year),
        daysToDeadline: daysUntilTaxDeadline(year, today),
        generatedAt: new Date().toISOString(),
        totals: {
          vehicles: rows.length,
          paid: paid.length,
          unpaid: rows.length - paid.length,
          compliancePercent: rows.length ? Math.round((paid.length / rows.length) * 100) : 100,
          collectedPkr: paid.reduce((sum, r) => sum + r.amountPkr, 0),
        },
        byClass,
        unpaid: rows.filter((r) => !r.paid),
      });
    },
  );

  // ------------------------------------------------------------------ fraud detection

  /** SRS 4.1.1 and "Admin can detect suspicious activities using AI insights." */
  router.get(
    '/fraud-alerts',
    requireRole('admin'),
    validate({ query: z.object({ status: z.enum(FRAUD_ALERT_STATUSES).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }) }),
    async (req, res) => {
      const { status, limit } = req.valid.query as { status?: string; limit: number };
      const [alerts, counts] = await Promise.all([
        FraudAlert.find(status ? { status: status as FraudAlertStatus } : {}).sort({ at: -1 }).limit(limit).populate('reviewedBy', 'fullName'),
        FraudAlert.aggregate<{ _id: string; count: number }>([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      ]);
      res.json({
        counts: Object.fromEntries(counts.map((c) => [c._id, c.count])),
        modelAvailable: deps.fraud.engineAvailable(),
        alerts: alerts.map((a) => ({
          id: a.id as string,
          kind: a.kind,
          txHash: a.txHash,
          tokenId: a.tokenId ?? null,
          plate: a.plate ?? null,
          subjectWallet: a.subjectWallet ?? null,
          score: a.score,
          level: a.level,
          reasons: a.reasons,
          engine: a.engine,
          status: a.status,
          reviewNote: a.reviewNote ?? null,
          reviewedBy: (a.reviewedBy as unknown as { fullName?: string } | null)?.fullName ?? null,
          reviewedAt: a.reviewedAt ?? null,
          at: a.at,
        })),
      });
    },
  );

  router.patch(
    '/fraud-alerts/:id',
    requireRole('admin'),
    validate({
      params: z.object({ id: z.string().regex(/^[0-9a-f]{24}$/) }),
      body: z.object({ status: z.enum(['confirmed', 'dismissed']), note: z.string().trim().min(3, 'Add a short note for the record.').max(1000) }),
    }),
    async (req, res) => {
      const alert = await FraudAlert.findById(req.valid.params.id);
      if (!alert) throw notFound('Alert');
      alert.status = req.valid.body.status;
      alert.reviewNote = req.valid.body.note;
      alert.reviewedBy = req.user!._id;
      alert.reviewedAt = new Date();
      await alert.save();
      res.json({ ok: true });
    },
  );

  // ------------------------------------------------------------------ vehicle catalog (CRUD)

  router.get(
    '/catalog',
    requireRole('admin'),
    validate({ query: z.object({ q: z.string().trim().max(40).optional(), limit: z.coerce.number().int().min(1).max(200).default(50), skip: z.coerce.number().int().min(0).default(0) }) }),
    async (req, res) => {
      const { q, limit, skip } = req.valid.query as { q?: string; limit: number; skip: number };
      const filter = q ? { $or: [{ chassisNumber: new RegExp(escapeRegex(q), 'i') }, { make: new RegExp(escapeRegex(q), 'i') }, { model: new RegExp(escapeRegex(q), 'i') }] } : {};
      const [vehicles, total] = await Promise.all([CatalogVehicle.find(filter).sort({ make: 1, model: 1 }).skip(skip).limit(limit).lean(), CatalogVehicle.countDocuments(filter)]);
      res.json({ total, vehicles });
    },
  );

  router.post('/catalog/vehicle', requireRole('admin'), validate({ body: CatalogRow }), async (req, res) => {
    const row = req.valid.body as z.infer<typeof CatalogRow>;
    if (await CatalogVehicle.exists({ chassisNumber: row.chassisNumber })) throw conflict('A catalog record with this chassis number already exists.');
    const vehicle = await CatalogVehicle.create({ ...row, vehicleClass: row.vehicleClass ?? classForBodyType(row.bodyType ?? 'car') });
    res.status(201).json({ vehicle });
  });

  router.patch(
    '/catalog/:chassisNumber',
    requireRole('admin'),
    validate({ params: z.object({ chassisNumber: z.string().min(5).max(30).transform(normalizeSerial) }), body: CatalogRow.omit({ chassisNumber: true }).partial() }),
    async (req, res) => {
      const vehicle = await CatalogVehicle.findOneAndUpdate({ chassisNumber: req.valid.params.chassisNumber }, { $set: req.valid.body }, { new: true });
      if (!vehicle) throw notFound('Catalog record');
      res.json({ vehicle });
    },
  );

  router.delete('/catalog/:chassisNumber', requireRole('admin'), validate({ params: z.object({ chassisNumber: z.string().min(5).max(30).transform(normalizeSerial) }) }), async (req, res) => {
    const result = await CatalogVehicle.deleteOne({ chassisNumber: req.valid.params.chassisNumber });
    if (!result.deletedCount) throw notFound('Catalog record');
    res.status(204).end();
  });

  return router;
};
