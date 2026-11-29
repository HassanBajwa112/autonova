import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Hex } from 'viem';
import { daysUntilTaxDeadline, taxDeadline } from '@taxtron/shared';
import { handleEvent, type ChainEvent } from '../src/chain/handlers.ts';
import { rulesScore } from '../src/fraud/service.ts';
import { runTaxReminders } from '../src/modules/notifications/deadlines.ts';
import { CatalogVehicle } from '../src/models/CatalogVehicle.ts';
import { FraudAlert } from '../src/models/FraudAlert.ts';
import { Notification } from '../src/models/Notification.ts';
import { OwnershipHistory } from '../src/models/OwnershipHistory.ts';
import { Transaction } from '../src/models/Transaction.ts';
import { Transfer } from '../src/models/Transfer.ts';
import { User } from '../src/models/User.ts';
import { Vehicle } from '../src/models/Vehicle.ts';
import { applicationBody, FakeChain, makeApp, newWallet, seedCatalog, signInCitizen, signInStaff } from './helpers.ts';

let block = 500n;
const event = (eventName: string, args: Record<string, unknown>): ChainEvent => ({
  eventName,
  args,
  transactionHash: `0x${(++block).toString(16).padStart(64, '0')}` as Hex,
  blockNumber: block,
  logIndex: 0,
});

/** A registered vehicle owned by a real citizen, with the fraud scorer wired in. */
const registered = async (at = new Date('2026-06-15T10:00:00Z')) => {
  const { app, deps } = makeApp();
  await seedCatalog();
  const owner = await signInCitizen(app, newWallet(), { fullName: 'Sana Seller' });
  const { body } = await owner.agent.post('/api/applications').send(applicationBody()).expect(201);
  const chain = new FakeChain();
  const ctx = { chain, at, fraud: deps.fraud, onRegistered: vi.fn() };
  const wallet = owner.account.address.toLowerCase();
  chain.vehicles.set(1, {
    plate: 'AAA-0001', make: 'Honda', model: 'Civic', modelYear: 2023, engineCC: 1799, vehicleClass: 'Car',
    inspectionId: body.application.inspectionId, registeredYear: 2026, registeredAt: at, status: 'Active', owner: owner.account.address,
  });
  const inspectionId = body.application.inspectionId as string;
  await handleEvent(event('InspectionApproved', { inspectionId, applicant: wallet, plate: 'AAA-0001' }), ctx);
  await handleEvent(event('VehicleRegistered', { tokenId: 1n, inspectionId, owner: wallet, plate: 'AAA-0001', feeWei: 5n * 10n ** 15n }), ctx);
  return { app, deps, owner, ctx, wallet, inspectionId, applicationId: body.application.applicationId as string };
};

describe('SRS: ER diagram entities', () => {
  it('records ownership periods with start and end dates (OwnershipHistory)', async () => {
    const { owner, ctx, wallet } = await registered();
    const buyer = await signInCitizen((await import('./helpers.ts')).makeApp().app, newWallet(), { fullName: 'Hamza Buyer' });
    const to = buyer.account.address.toLowerCase();

    await handleEvent(event('TransferRequested', { tokenId: 1n, from: wallet, to }), ctx);
    await handleEvent(event('TransferApproved', { tokenId: 1n }), ctx);
    await handleEvent(event('TransferCompleted', { tokenId: 1n, from: wallet, to, feeWei: 5n }), { ...ctx, at: new Date('2026-07-01T10:00:00Z') });

    const periods = await OwnershipHistory.find({ tokenId: 1 }).sort({ startDate: 1 }).lean();
    expect(periods).toHaveLength(2);
    expect(periods[0]).toMatchObject({ ownerWallet: wallet, ownerName: 'Sana Seller' });
    expect(periods[0]!.endDate).toEqual(new Date('2026-07-01T10:00:00Z'));
    expect(periods[1]).toMatchObject({ ownerWallet: to });
    expect(periods[1]!.endDate).toBeUndefined();
    expect(await Transfer.findOne({ tokenId: 1 }).lean()).toMatchObject({ state: 'completed', transferId: expect.stringMatching(/^TRF-2026-\d{5}$/) });
    expect((await Vehicle.findOne({ tokenId: 1 }).lean())?.ownerName).toBe('Hamza Buyer');
    void owner;
  });

  it('marks the vehicle and the applicant verified after an on-chain approval (isVerified)', async () => {
    const { wallet } = await registered();
    expect((await Vehicle.findOne({ tokenId: 1 }).lean())?.isVerified).toBe(true);
    expect((await User.findOne({ walletAddress: wallet }).lean())?.isVerified).toBe(true);
  });

  it('keeps the registration fee, year and appointment status (Inspection, Appointment)', async () => {
    const { applicationId, owner } = await registered();
    const { body } = await owner.agent.get(`/api/applications/${applicationId}`).expect(200);
    expect(body.application.totalFeePkr).toBe(5000);
    const { Appointment } = await import('../src/models/Appointment.ts');
    expect((await Appointment.findOne().lean())?.status).toBe('completed');
  });

  it('stores basePrice and taxRate on catalog records (VehicleDatabase)', async () => {
    const created = await CatalogVehicle.create({ chassisNumber: 'CATALOG0001', engineNumber: 'E1', make: 'Honda', model: 'Civic', modelYear: 2023, engineCC: 1799, vehicleClass: 'Car', basePrice: 4_500_000, taxRate: 15 });
    expect(created).toMatchObject({ basePrice: 4_500_000, taxRate: 15 });
  });
});

describe('SRS: notifications for ownership updates and due taxes', () => {
  it('notifies seller and buyer through a transfer, once each, even when events replay', async () => {
    const { ctx, wallet, owner } = await registered();
    const buyer = await signInCitizen(makeApp().app, newWallet(), { fullName: 'Hamza Buyer' });
    const to = buyer.account.address.toLowerCase();
    const requested = event('TransferRequested', { tokenId: 1n, from: wallet, to });
    await handleEvent(requested, ctx);
    await handleEvent(requested, ctx); // replay
    await handleEvent(event('TransferApproved', { tokenId: 1n }), ctx);
    await handleEvent(event('TransferCompleted', { tokenId: 1n, from: wallet, to, feeWei: 5n }), ctx);

    const sellerUser = await User.findOne({ walletAddress: wallet }).lean();
    const buyerUser = await User.findOne({ walletAddress: to }).lean();
    const seller = await Notification.find({ user: sellerUser!._id }).lean();
    const buyers = await Notification.find({ user: buyerUser!._id }).lean();
    expect(seller.filter((n) => n.kind === 'transfer_requested')).toHaveLength(1);
    expect(buyers.map((n) => n.kind)).toEqual(expect.arrayContaining(['transfer_requested', 'transfer_approved', 'transfer_completed']));
    expect(seller.map((n) => n.kind)).toEqual(expect.arrayContaining(['inspection_approved', 'vehicle_registered', 'transfer_completed']));

    const list = await owner.agent.get('/api/notifications').expect(200);
    expect(list.body.unread).toBeGreaterThan(0);
    const first = list.body.notifications[0];
    await owner.agent.post(`/api/notifications/${first.id}/read`).expect(204);
    const after = await owner.agent.get('/api/notifications').expect(200);
    expect(after.body.unread).toBe(list.body.unread - 1);
    await owner.agent.post('/api/notifications/read-all').expect(204);
    expect((await owner.agent.get('/api/notifications?unread=true').expect(200)).body.notifications).toHaveLength(0);
  });

  it("never lets one user read or mark another's notifications", async () => {
    const { owner } = await registered();
    const stranger = await signInCitizen(makeApp().app, newWallet());
    const mine = (await owner.agent.get('/api/notifications').expect(200)).body.notifications[0];
    await stranger.agent.post(`/api/notifications/${mine.id}/read`).expect(404);
    expect((await stranger.agent.get('/api/notifications').expect(200)).body.notifications).toHaveLength(0);
  });

  it('sends tax-deadline reminders once, at the right time, and an overdue notice later', async () => {
    const { owner } = await registered(new Date('2026-01-10T10:00:00Z'));
    await Notification.deleteMany({});
    expect(taxDeadline(2026)).toBe('2026-12-31');
    expect(daysUntilTaxDeadline(2026, '2026-12-01')).toBe(30);

    expect(await runTaxReminders(new Date('2026-06-01T08:00:00Z'))).toBe(0); // 213 days away: nothing yet
    expect(await runTaxReminders(new Date('2026-11-02T08:00:00Z'))).toBe(1); // 59 days: the 60-day reminder
    expect(await runTaxReminders(new Date('2026-11-03T08:00:00Z'))).toBe(0); // same reminder, not repeated
    expect(await runTaxReminders(new Date('2026-12-01T08:00:00Z'))).toBe(1); // 30 days
    expect(await runTaxReminders(new Date('2027-01-05T08:00:00Z'))).toBe(1); // 2026 now overdue (2027 reminder not due yet)
    const kinds = (await owner.agent.get('/api/notifications').expect(200)).body.notifications.map((n: { kind: string; title: string }) => n.kind);
    expect(kinds).toEqual(expect.arrayContaining(['tax_due', 'tax_overdue']));

    // Once paid, no more reminders for that year.
    await Vehicle.updateOne({ tokenId: 1 }, { $push: { taxPayments: { year: 2026, amountPkr: 6000, amountWei: '1', txHash: '0x1', paidAt: new Date() } } });
    await Notification.deleteMany({});
    expect(await runTaxReminders(new Date('2027-01-06T08:00:00Z'))).toBe(0);
  });
});

describe('SRS: transaction log and history (tax and ownership)', () => {
  it('records every event once and lets a user see their own history by type', async () => {
    const { owner, ctx, wallet } = await registered();
    const tax = event('TaxPaid', { tokenId: 1n, year: 2026, payer: wallet, amountPkr: 6000n, amountWei: 6n * 10n ** 15n });
    await handleEvent(tax, ctx);
    await handleEvent(tax, ctx);
    expect(await Transaction.countDocuments({ kind: 'tax_paid' })).toBe(1);

    const all = (await owner.agent.get('/api/history/mine').expect(200)).body;
    expect(all.transactions.map((t: { kind: string }) => t.kind)).toEqual(expect.arrayContaining(['tax_paid', 'vehicle_registered']));
    const taxOnly = (await owner.agent.get('/api/history/mine?type=tax').expect(200)).body;
    expect(taxOnly.transactions).toHaveLength(1);
    const ownership = (await owner.agent.get('/api/history/mine?type=ownership').expect(200)).body;
    expect(ownership.transactions.every((t: { kind: string }) => t.kind !== 'tax_paid')).toBe(true);

    const stranger = await signInCitizen(makeApp().app, newWallet());
    expect((await stranger.agent.get('/api/history/mine').expect(200)).body.transactions).toHaveLength(0);
  });
});

describe('SRS 4.1.1: fraud detection', () => {
  it('scores ordinary activity low and a rushed, throwaway-account transfer high', () => {
    const normal = rulesScore('transfer_requested', { account_age_days: 120, events_24h: 1, events_7d: 2, vehicle_age_hours: 3000, vehicle_transfers_30d: 1, counterparty_age_days: 90, off_hours: 0 });
    expect(normal.flagged).toBe(false);
    const rushed = rulesScore('transfer_requested', { account_age_days: 0.2, events_24h: 6, events_7d: 14, vehicle_age_hours: 2, vehicle_transfers_30d: 4, counterparty_age_days: 0.1, off_hours: 1 });
    expect(rushed.flagged).toBe(true);
    expect(rushed.level).toBe('high');
    expect(rushed.reasons.join(' ')).toMatch(/within 24 hours/);
  });

  it('flags a suspicious transfer, notifies admins, and an admin reviews it', async () => {
    const { ctx, wallet } = await registered(new Date('2026-06-15T01:00:00Z')); // 6 am PKT
    const admin = await signInStaff(makeApp().app, 'admin');
    const buyer = await signInCitizen(makeApp().app, newWallet(), { fullName: 'Throwaway Buyer' });
    const to = buyer.account.address.toLowerCase();

    // Transferred an hour after registration, to an account created moments ago, at 2 am PKT.
    await handleEvent(event('TransferRequested', { tokenId: 1n, from: wallet, to }), { ...ctx, at: new Date('2026-06-15T21:00:00Z') });

    const alert = await FraudAlert.findOne().lean();
    expect(alert).toMatchObject({ kind: 'transfer_requested', status: 'open', plate: 'AAA-0001' });
    expect(alert!.score).toBeGreaterThanOrEqual(0.6);
    expect(alert!.reasons.length).toBeGreaterThan(0);
    expect((await Transaction.findOne({ kind: 'transfer_requested' }).lean())?.fraudScore).toBeGreaterThanOrEqual(0.6);
    expect(await Notification.countDocuments({ kind: 'fraud_alert' })).toBeGreaterThan(0);

    const list = (await admin.agent.get('/api/admin/fraud-alerts?status=open').expect(200)).body;
    expect(list.alerts).toHaveLength(1);
    expect(list.counts.open).toBe(1);

    await admin.agent.patch(`/api/admin/fraud-alerts/${list.alerts[0].id}`).send({ status: 'confirmed' }).expect(400); // a note is required
    await admin.agent.patch(`/api/admin/fraud-alerts/${list.alerts[0].id}`).send({ status: 'confirmed', note: 'Seller and buyer are the same person.' }).expect(200);
    const reviewed = (await admin.agent.get('/api/admin/fraud-alerts').expect(200)).body.alerts[0];
    expect(reviewed).toMatchObject({ status: 'confirmed', reviewNote: 'Seller and buyer are the same person.' });
    expect(reviewed.reviewedBy).toBeTruthy();
  });

  it('does not flag ordinary activity', async () => {
    const { ctx, wallet } = await registered();
    await handleEvent(event('TaxPaid', { tokenId: 1n, year: 2026, payer: wallet, amountPkr: 6000n, amountWei: 1n }), { ...ctx, at: new Date('2026-06-20T07:00:00Z') });
    expect(await FraudAlert.countDocuments()).toBe(0);
  });

  it('only admins can see fraud alerts', async () => {
    const { app } = makeApp();
    const citizen = await signInCitizen(app);
    const inspector = await signInStaff(app, 'inspector');
    await citizen.agent.get('/api/admin/fraud-alerts').expect(403);
    await inspector.agent.get('/api/admin/fraud-alerts').expect(403);
  });
});

describe('SRS: admin monitoring and reports', () => {
  it('lets an admin monitor every transaction and filter them', async () => {
    const { ctx, wallet } = await registered();
    await handleEvent(event('TaxPaid', { tokenId: 1n, year: 2026, payer: wallet, amountPkr: 6000n, amountWei: 1n }), ctx);
    const admin = await signInStaff(makeApp().app, 'admin');
    const all = (await admin.agent.get('/api/admin/transactions').expect(200)).body;
    expect(all.total).toBeGreaterThanOrEqual(3);
    const taxOnly = (await admin.agent.get('/api/admin/transactions?kind=tax_paid').expect(200)).body;
    expect(taxOnly.transactions.every((t: { kind: string }) => t.kind === 'tax_paid')).toBe(true);
    const byPlate = (await admin.agent.get('/api/admin/transactions?q=AAA-0001').expect(200)).body;
    expect(byPlate.total).toBeGreaterThan(0);
  });

  it('lists tax payment records with totals', async () => {
    const { ctx, wallet } = await registered();
    await handleEvent(event('TaxPaid', { tokenId: 1n, year: 2026, payer: wallet, amountPkr: 6000n, amountWei: 1n }), ctx);
    const admin = await signInStaff(makeApp().app, 'admin');
    const res = (await admin.agent.get('/api/admin/tax-payments?year=2026').expect(200)).body;
    expect(res).toMatchObject({ total: 1, totalPkr: 6000 });
    expect(res.payments[0]).toMatchObject({ plate: 'AAA-0001', year: 2026, amountPkr: 6000 });
    expect((await admin.agent.get('/api/admin/tax-payments?year=2025').expect(200)).body.total).toBe(0);
  });

  it('generates a tax-compliance report, as JSON and as a safe CSV', async () => {
    const { ctx, wallet } = await registered();
    await Vehicle.updateOne({ tokenId: 1 }, { ownerName: '=HYPERLINK("http://evil")' });
    const admin = await signInStaff(makeApp().app, 'admin');
    const before = (await admin.agent.get('/api/admin/reports/tax-compliance?year=2026').expect(200)).body;
    expect(before.totals).toMatchObject({ vehicles: 1, paid: 0, unpaid: 1, compliancePercent: 0 });
    expect(before.deadline).toBe('2026-12-31');
    expect(before.unpaid[0].plate).toBe('AAA-0001');

    await handleEvent(event('TaxPaid', { tokenId: 1n, year: 2026, payer: wallet, amountPkr: 6000n, amountWei: 1n }), ctx);
    const after = (await admin.agent.get('/api/admin/reports/tax-compliance?year=2026').expect(200)).body;
    expect(after.totals).toMatchObject({ paid: 1, unpaid: 0, compliancePercent: 100, collectedPkr: 6000 });
    expect(after.byClass[0]).toMatchObject({ vehicleClass: 'Car', vehicles: 1, paid: 1 });

    const csv = await admin.agent.get('/api/admin/reports/tax-compliance?year=2026&format=csv').expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.headers['content-disposition']).toContain('tax-compliance-2026.csv');
    expect(csv.text).toContain('AAA-0001');
    expect(csv.text).toContain("'=HYPERLINK"); // formula injection neutralised
    expect(csv.text).not.toMatch(/,=HYPERLINK/);
  });

  it('shows compliance and open alerts on the overview, and keeps these reports admin-only', async () => {
    const { app } = makeApp();
    const admin = await signInStaff(app, 'admin');
    const inspector = await signInStaff(app, 'inspector');
    const stats = (await admin.agent.get('/api/admin/stats').expect(200)).body;
    expect(stats).toMatchObject({ openFraudAlerts: 0, compliancePercent: 100 });
    for (const path of ['/api/admin/transactions', '/api/admin/tax-payments', '/api/admin/reports/tax-compliance']) {
      await inspector.agent.get(path).expect(403);
      await request(app).get(path).expect(401);
    }
  });

  it('lets an admin verify a user, and manage users', async () => {
    const { app } = makeApp();
    const admin = await signInStaff(app, 'admin');
    const citizen = await signInCitizen(app);
    const me = (await citizen.agent.get('/api/auth/me').expect(200)).body.user;
    expect(me.isVerified).toBe(false);
    await admin.agent.patch(`/api/admin/users/${me.id}`).send({ isVerified: true }).expect(200);
    expect((await citizen.agent.get('/api/auth/me').expect(200)).body.user.isVerified).toBe(true);
    await admin.agent.patch(`/api/admin/users/${me.id}`).send({}).expect(400);
  });
});

describe('SRS: CRUD on vehicle records', () => {
  it('creates, reads, updates and retires vehicle records', async () => {
    const { owner } = await registered(); // Create (registration) and Read (below)
    const admin = await signInStaff(makeApp().app, 'admin');
    const read = (await owner.agent.get('/api/vehicles/1').expect(200)).body.vehicle;
    expect(read).toMatchObject({ plate: 'AAA-0001', registrationNumber: 'AAA-0001', isVerified: true, color: 'White' });

    // Update: the owner corrects the colour; unknown fields are ignored; empty updates are refused.
    const updated = (await owner.agent.patch('/api/vehicles/1').send({ color: 'Midnight Blue', plate: 'HACK-1' }).expect(200)).body.vehicle;
    expect(updated).toMatchObject({ color: 'Midnight Blue', plate: 'AAA-0001' });
    await owner.agent.patch('/api/vehicles/1').send({}).expect(400);
    await signInCitizen(makeApp().app, newWallet()).then((s) => s.agent.patch('/api/vehicles/1').send({ color: 'Red' }).expect(404));

    // Delete: only an admin, and only after the vehicle is suspended. The chain record is untouched.
    await owner.agent.delete('/api/vehicles/1').expect(403);
    await admin.agent.delete('/api/vehicles/1').expect(409);
    await Vehicle.updateOne({ tokenId: 1 }, { status: 'Suspended' });
    await admin.agent.delete('/api/vehicles/1').expect(204);
    expect((await owner.agent.get('/api/vehicles/mine').expect(200)).body.vehicles).toHaveLength(0);
    expect(await Vehicle.countDocuments({ tokenId: 1, archived: true })).toBe(1);
  });

  it('gives an admin full CRUD on the vehicle catalog', async () => {
    const admin = await signInStaff(makeApp().app, 'admin');
    const body = { chassisNumber: 'crud 12345 vin', engineNumber: 'ENG-1', make: 'Suzuki', model: 'Alto', modelYear: 2024, engineCC: 660, bodyType: 'Hatchback', basePrice: 2_300_000, taxRate: 10 };
    const created = (await admin.agent.post('/api/admin/catalog/vehicle').send(body).expect(201)).body.vehicle;
    expect(created).toMatchObject({ chassisNumber: 'CRUD12345VIN', vehicleClass: 'Car', basePrice: 2_300_000 });
    await admin.agent.post('/api/admin/catalog/vehicle').send(body).expect(409);
    expect((await admin.agent.get('/api/admin/catalog?q=alto').expect(200)).body.total).toBe(1);
    const patched = (await admin.agent.patch('/api/admin/catalog/CRUD12345VIN').send({ color: 'Red', taxRate: 12 }).expect(200)).body.vehicle;
    expect(patched).toMatchObject({ color: 'Red', taxRate: 12 });
    await admin.agent.delete('/api/admin/catalog/CRUD12345VIN').expect(204);
    await admin.agent.delete('/api/admin/catalog/CRUD12345VIN').expect(404);
  });
});

describe('SRS: user can verify their vehicle data against the blockchain', () => {
  it('reports a match, then a mismatch if the record and the chain disagree', async () => {
    const { owner, deps } = await registered();
    const chain = deps.chain as FakeChain;
    chain.vehicles.set(1, { ...(await chain.readVehicle(1).catch(() => ({} as never))), plate: 'AAA-0001', make: 'Honda', model: 'Civic', modelYear: 2023, engineCC: 1799, vehicleClass: 'Car', inspectionId: '0x01', registeredYear: 2026, registeredAt: new Date(), status: 'Active', owner: owner.account.address });
    const ok = (await owner.agent.get('/api/vehicles/1/verify').expect(200)).body;
    expect(ok.verified).toBe(true);
    expect(ok.checks.every((c: { match: boolean }) => c.match)).toBe(true);

    await Vehicle.updateOne({ tokenId: 1 }, { make: 'Tampered' });
    const bad = (await owner.agent.get('/api/vehicles/1/verify').expect(200)).body;
    expect(bad.verified).toBe(false);
    expect(bad.checks.find((c: { field: string }) => c.field === 'Make')).toMatchObject({ recorded: 'Tampered', onChain: 'Honda', match: false });
  });

  it('says plainly when the blockchain is unavailable (SRS 4.6.3 special requirement)', async () => {
    const { owner, deps } = await registered();
    (deps.chain as FakeChain).readVehicle = async () => { throw new Error('connect ECONNREFUSED'); };
    const res = await owner.agent.get('/api/vehicles/1/verify').expect(503);
    expect(res.body.error.message).toMatch(/blockchain network is unavailable/i);

    (deps.chain as FakeChain).isChassisAvailable = async () => { throw new Error('connect ECONNREFUSED'); };
    await seedCatalog().catch(() => undefined);
    const lookup = await owner.agent.get('/api/catalog/JHMFA1F80AS123456').expect(200).catch(() => undefined);
    void lookup;
    const app = await owner.agent.post('/api/applications').send(applicationBody({ source: 'manual', chassisNumber: 'NEWCHASSIS0001', appointment: applicationBody().appointment })).expect(503);
    expect(app.body.error.message).toMatch(/blockchain network is not available/i);
  });
});

describe('SRS non-functional: performance', () => {
  it('reports how long each request took and answers well inside the 5 second target', async () => {
    const { app } = makeApp();
    const started = Date.now();
    const res = await request(app).get('/api/health');
    expect(res.headers['server-timing']).toMatch(/^app;dur=\d/);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(res.body.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });
});
