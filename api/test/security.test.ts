import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { applicationBody, makeApp, newWallet, seedCatalog, signInCitizen, signInStaff } from './helpers.ts';
import { Application } from '../src/models/Application.ts';
import { Vehicle } from '../src/models/Vehicle.ts';
import { User } from '../src/models/User.ts';

/** Regression tests for the access-control findings in AUDIT.md (B-1 to B-4, H-4). */
describe('audit regressions: access control', () => {
  const staffOnly: [string, string][] = [
    ['get', '/api/applications'],
    ['post', '/api/applications/APP-2026-00001/prepare-approval'],
    ['post', '/api/applications/APP-2026-00001/reject'],
    ['get', '/api/admin/stats'],
    ['get', '/api/transfers'],
    ['get', '/api/appointments'],
    ['get', '/api/vehicles'],
  ];
  const adminOnly: [string, string][] = [
    ['get', '/api/admin/users'],
    ['post', '/api/admin/staff'],
    ['patch', '/api/admin/users/0123456789abcdef01234567'],
    ['post', '/api/admin/catalog'],
  ];

  it('B-1: staff and admin routes reject anonymous callers', async () => {
    const { app } = makeApp();
    for (const [method, path] of [...staffOnly, ...adminOnly]) {
      const res = await (request(app) as unknown as Record<string, (p: string) => request.Test>)[method]!(path);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(401);
    }
  });

  it('B-2: a citizen session cannot use staff or admin routes', async () => {
    const { app } = makeApp();
    const { agent } = await signInCitizen(app);
    for (const [method, path] of [...staffOnly, ...adminOnly]) {
      const res = await (agent as unknown as Record<string, (p: string) => request.Test>)[method]!(path).send({});
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(403);
    }
  });

  it('B-2: an inspector cannot use admin-only routes', async () => {
    const { app } = makeApp();
    const { agent } = await signInStaff(app, 'inspector');
    for (const [method, path] of adminOnly) {
      const res = await (agent as unknown as Record<string, (p: string) => request.Test>)[method]!(path).send({});
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(403);
    }
  });

  it('B-1: there is no public way to create an admin', async () => {
    const { app } = makeApp();
    const legacy = await request(app).post('/api/admin/create').send({ email: 'x@y.z', password: 'p' });
    expect([401, 404]).toContain(legacy.status);
    await request(app).post('/api/admin/staff').send({ email: 'x@y.z', role: 'admin' }).expect(401);
    expect(await User.countDocuments({ role: 'admin' })).toBe(0);
  });

  it("B-3: citizens cannot read each other's applications", async () => {
    const { app } = makeApp();
    await seedCatalog();
    const owner = await signInCitizen(app);
    const { body } = await owner.agent.post('/api/applications').send(applicationBody()).expect(201);
    const stranger = await signInCitizen(app);
    await stranger.agent.get(`/api/applications/${body.application.applicationId}`).expect(404);
    await request(app).get(`/api/applications/${body.application.applicationId}`).expect(401);
  });

  it('B-4: a client cannot set status, plate or token fields when applying (mass assignment)', async () => {
    const { app } = makeApp();
    await seedCatalog();
    const { agent } = await signInCitizen(app);
    const { body } = await agent
      .post('/api/applications')
      .send(applicationBody({ status: 'registered', plate: 'VIP-1', tokenId: 1, approvalTxHash: '0xabc' }))
      .expect(201);
    const stored = await Application.findOne({ applicationId: body.application.applicationId }).lean();
    expect(stored).toMatchObject({ status: 'submitted' });
    expect(stored?.plate).toBeUndefined();
    expect(stored?.tokenId).toBeUndefined();
  });

  it('B-4: no route lets a browser mark a vehicle paid or registered', async () => {
    const { app } = makeApp();
    const { agent } = await signInCitizen(app);
    for (const path of ['/api/vehicles/1/pay-tax', '/api/inspections/x/payment', '/api/inspections/test-payment/x', '/api/vehicles/admin/x/set-tax-amount']) {
      const res = await agent.post(path).send({ isPaid: true, transactionHash: '0xfake' });
      expect(res.status, path).toBe(404);
    }
  });

  it('B-3: public plate verification exposes no personal data', async () => {
    const { app } = makeApp();
    const owner = newWallet();
    await Vehicle.create({
      tokenId: 7, inspectionId: '0x01', plate: 'ABC-0007', ownerWallet: owner.address.toLowerCase(),
      make: 'Honda', model: 'Civic', modelYear: 2023, engineCC: 1799, vehicleClass: 'Car',
      registeredYear: 2026, registeredAt: new Date(), registrationTxHash: '0x02', registrationFeeWei: '1',
      taxPayments: [{ year: 2026, amountPkr: 6000, amountWei: '1', txHash: '0x03', paidAt: new Date() }],
    });
    const { body } = await request(app).get('/api/public/verify/abc 0007').expect(200);
    expect(body.vehicle).toMatchObject({ plate: 'ABC-0007', taxPaidThisYear: true });
    const json = JSON.stringify(body);
    expect(json).not.toContain(owner.address.toLowerCase()); // wallet is shortened
    for (const field of ['cnic', 'email', 'fullName', 'phone']) expect(json).not.toContain(`"${field}"`);
  });

  it('hides other people\'s vehicles behind 404', async () => {
    const { app } = makeApp();
    await Vehicle.create({
      tokenId: 9, inspectionId: '0x09', plate: 'ABC-0009', ownerWallet: newWallet().address.toLowerCase(),
      make: 'Honda', model: 'City', modelYear: 2020, engineCC: 1300, vehicleClass: 'Car',
      registeredYear: 2026, registeredAt: new Date(), registrationTxHash: '0x02', registrationFeeWei: '1',
    });
    const { agent } = await signInCitizen(app);
    await agent.get('/api/vehicles/9').expect(404);
    await agent.get('/api/vehicles/9/tax').expect(404);
  });

  it('rejects malformed JSON and unknown endpoints cleanly', async () => {
    const { app } = makeApp();
    const bad = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":').expect(400);
    expect(bad.body.error.code).toBe('bad_json');
    await request(app).get('/api/nope').expect(404);
  });

  it('sends security headers and no X-Powered-By', async () => {
    const { app } = makeApp();
    const res = await request(app).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('only allows CORS from the configured web origin', async () => {
    const { app } = makeApp();
    const evil = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    const ok = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });
});
