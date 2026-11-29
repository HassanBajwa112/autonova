import { describe, expect, it } from 'vitest';
import { inspectionIdFor, serialHash } from '@taxtron/shared';
import { applicationBody, bookableDate, makeApp, seedCatalog, signInCitizen, signInStaff } from './helpers.ts';
import { sql } from '../src/db/client.ts';

const appointmentCount = async () => (await sql<{ n: number }[]>`select count(*)::int as n from appointments`)[0]!.n;

describe('applications', () => {
  it('uses catalog data, not what the browser sent, for catalog applications', async () => {
    const { app } = makeApp();
    await seedCatalog();
    const { agent, account } = await signInCitizen(app);
    const { body } = await agent
      .post('/api/applications')
      .send(applicationBody({ make: 'Ferrari', engineCC: 999, modelYear: 2026 }))
      .expect(201);
    expect(body.application).toMatchObject({
      status: 'submitted',
      applicantWallet: account.address.toLowerCase(),
      vehicle: { make: 'Honda', engineCC: 1799, modelYear: 2023, vehicleClass: 'Car' },
    });
    expect(body.application.applicationId).toMatch(/^APP-\d{4}-\d{5}$/);
    expect(body.application.inspectionId).toBe(inspectionIdFor(body.application.applicationId));
  });

  it('accepts manual entries for vehicles not in the catalog', async () => {
    const { app } = makeApp();
    const { agent } = await signInCitizen(app);
    const { body } = await agent
      .post('/api/applications')
      .send(applicationBody({ source: 'manual', chassisNumber: 'manual chassis 001', make: 'Suzuki', model: 'Alto', engineCC: 660 }))
      .expect(201);
    expect(body.application.vehicle).toMatchObject({ make: 'Suzuki', chassisNumber: 'MANUALCHASSIS001' });
  });

  it('prevents double-booking a slot and validates dates', async () => {
    const { app } = makeApp();
    await seedCatalog();
    const first = await signInCitizen(app);
    await first.agent.post('/api/applications').send(applicationBody()).expect(201);

    const second = await signInCitizen(app);
    const taken = await second.agent
      .post('/api/applications')
      .send(applicationBody({ source: 'manual', chassisNumber: 'OTHERCHASSIS9' }))
      .expect(409);
    expect(taken.body.error.message).toMatch(/slot/);

    const past = await second.agent
      .post('/api/applications')
      .send(applicationBody({ source: 'manual', chassisNumber: 'OTHERCHASSIS9', appointment: { date: '2020-01-01', time: '09:00' } }))
      .expect(400);
    expect(past.body.error.message).toMatch(/tomorrow/);

    const badTime = await second.agent
      .post('/api/applications')
      .send(applicationBody({ source: 'manual', chassisNumber: 'OTHERCHASSIS9', appointment: { date: bookableDate(), time: '03:00' } }))
      .expect(400);
    expect(badTime.body.error.message).toMatch(/time slot/);

    const slots = await second.agent.get('/api/appointments/slots').query({ date: bookableDate() }).expect(200);
    expect(slots.body.slots.find((s: { time: string }) => s.time === '09:00').available).toBe(false);
  });

  it('refuses a second application for the same chassis, including one already on-chain', async () => {
    const { app, chain } = makeApp();
    await seedCatalog();
    const { agent } = await signInCitizen(app);
    await agent.post('/api/applications').send(applicationBody()).expect(201);
    await agent.post('/api/applications').send(applicationBody({ appointment: { date: bookableDate(), time: '10:00' } })).expect(409);

    chain.takenChassis.add(serialHash('ONCHAINCHASSIS1'));
    await agent
      .post('/api/applications')
      .send(applicationBody({ source: 'manual', chassisNumber: 'ONCHAINCHASSIS1', appointment: { date: bookableDate(), time: '11:00' } }))
      .expect(409);
  });

  it('lets a citizen withdraw before review, freeing the slot', async () => {
    const { app } = makeApp();
    await seedCatalog();
    const { agent } = await signInCitizen(app);
    const { body } = await agent.post('/api/applications').send(applicationBody()).expect(201);
    expect(await appointmentCount()).toBe(1);
    await agent.delete(`/api/applications/${body.application.applicationId}`).expect(204);
    expect(await appointmentCount()).toBe(0);
    const mine = await agent.get('/api/applications/mine').expect(200);
    expect(mine.body.applications).toHaveLength(0);
  });
});

describe('inspection review', () => {
  const submit = async () => {
    const ctx = makeApp();
    await seedCatalog();
    const citizen = await signInCitizen(ctx.app);
    const { body } = await citizen.agent.post('/api/applications').send(applicationBody()).expect(201);
    const inspector = await signInStaff(ctx.app, 'inspector');
    return { ...ctx, citizen, inspector, id: body.application.applicationId as string };
  };

  it('prepares the exact on-chain approval call, with a reserved plate and hashed serials', async () => {
    const { inspector, citizen, id } = await submit();
    const { body } = await inspector.agent.post(`/api/applications/${id}/prepare-approval`).send({ notes: 'All good' }).expect(200);
    expect(body.transaction).toMatchObject({
      chainId: 31337,
      functionName: 'approveInspection',
      args: {
        inspectionId: inspectionIdFor(id),
        applicant: citizen.account.address.toLowerCase(),
        spec: {
          make: 'Honda',
          plate: 'AAA-0001',
          modelYear: 2023,
          engineCC: 1799,
          vehicleClass: 1,
          chassisHash: serialHash('JHMFA1F80AS123456'),
          engineHash: serialHash('R18A1-123456'),
        },
      },
    });
    // Preparing again keeps the same plate instead of burning another number.
    const again = await inspector.agent.post(`/api/applications/${id}/prepare-approval`).send({}).expect(200);
    expect(again.body.transaction.args.spec.plate).toBe('AAA-0001');
    // Approval itself only happens on-chain, so the status is still "submitted".
    expect(again.body.application.status).toBe('submitted');
  });

  it('accepts a requested plate after normalising it, and refuses taken or malformed ones', async () => {
    const { inspector, id, chain } = await submit();
    const ok = await inspector.agent.post(`/api/applications/${id}/prepare-approval`).send({ plate: 'lea 1234' }).expect(200);
    expect(ok.body.transaction.args.spec.plate).toBe('LEA-1234');

    chain.takenPlates.add('ICT-0001');
    await inspector.agent.post(`/api/applications/${id}/prepare-approval`).send({ plate: 'ICT-0001' }).expect(409);
    await inspector.agent.post(`/api/applications/${id}/prepare-approval`).send({ plate: '1234-ABC' }).expect(400);
  });

  it('rejects with a reason the citizen can see', async () => {
    const { inspector, citizen, id } = await submit();
    await inspector.agent.post(`/api/applications/${id}/reject`).send({ reason: 'no' }).expect(400);
    await inspector.agent.post(`/api/applications/${id}/reject`).send({ reason: 'Chassis number does not match the vehicle.' }).expect(200);
    const { body } = await citizen.agent.get(`/api/applications/${id}`).expect(200);
    expect(body.application).toMatchObject({ status: 'rejected', rejectionReason: 'Chassis number does not match the vehicle.' });
    expect(body.application.applicant).toBeUndefined(); // citizens don't get the staff view
  });

  it('shows staff the applicant details in the queue, filterable by status and search', async () => {
    const { inspector, id } = await submit();
    const { body } = await inspector.agent.get('/api/applications').query({ status: 'submitted', q: 'Ali Raza' }).expect(200);
    expect(body.applications).toHaveLength(1);
    expect(body.applications[0]).toMatchObject({ applicationId: id, applicant: { fullName: 'Ali Raza Khan' } });
  });
});
