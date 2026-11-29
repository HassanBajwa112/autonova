import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Hex } from 'viem';
import { handleEvent, type ChainEvent } from '../src/chain/handlers.ts';
import { sql } from '../src/db/client.ts';
import { applicationBody, CIVIC, FakeChain, makeApp, newWallet, seedCatalog, signInCitizen } from './helpers.ts';

let block = 900n;
const event = (eventName: string, args: Record<string, unknown>): ChainEvent => ({
  eventName,
  args,
  transactionHash: `0x${(++block).toString(16).padStart(64, '0')}` as Hex,
  blockNumber: block,
  logIndex: 0,
});

/** A registered vehicle (Honda Civic, AAA-0001) owned by Sana Seller, plus the pieces a test needs. */
const setup = async () => {
  const { app, deps } = makeApp();
  await seedCatalog();
  const owner = await signInCitizen(app, newWallet(), { fullName: 'Sana Seller' });
  const { body } = await owner.agent.post('/api/applications').send(applicationBody()).expect(201);
  const chain = new FakeChain();
  const at = new Date('2026-06-15T10:00:00Z');
  const ctx = { chain, at, fraud: deps.fraud, onRegistered: vi.fn() };
  const wallet = owner.account.address.toLowerCase();
  chain.vehicles.set(1, {
    plate: 'AAA-0001', make: 'Honda', model: 'Civic', modelYear: 2023, engineCC: 1799, vehicleClass: 'Car',
    inspectionId: body.application.inspectionId, registeredYear: 2026, registeredAt: at, status: 'Active', owner: owner.account.address,
  });
  const inspectionId = body.application.inspectionId as string;
  await handleEvent(event('InspectionApproved', { inspectionId, applicant: wallet, plate: 'AAA-0001' }), ctx);
  await handleEvent(event('VehicleRegistered', { tokenId: 1n, inspectionId, owner: wallet, plate: 'AAA-0001', feeWei: 5n * 10n ** 15n }), ctx);
  const buyer = await signInCitizen(app, newWallet(), { fullName: 'Hamza Buyer' });
  return { app, deps, owner, buyer, ctx, wallet, buyerWallet: buyer.account.address.toLowerCase() };
};

const notificationKinds = async (agent: { get: (path: string) => request.Test }) =>
  ((await agent.get('/api/notifications').expect(200)).body.notifications as { kind: string }[]).map((n) => n.kind);

describe('chassis number', () => {
  it('is stored with the vehicle and shown to its owner', async () => {
    const { owner } = await setup();
    const { body } = await owner.agent.get('/api/vehicles/1').expect(200);
    expect(body.vehicle.chassisNumber).toBe(CIVIC.chassisNumber);
    const list = (await owner.agent.get('/api/vehicles/mine').expect(200)).body.vehicles;
    expect(list[0].chassisNumber).toBe(CIVIC.chassisNumber);
  });

  it('is not part of the public verification page', async () => {
    const { app } = await setup();
    const { body } = await request(app).get('/api/public/verify/AAA-0001').expect(200);
    expect(JSON.stringify(body)).not.toContain(CIVIC.chassisNumber);
  });
});

describe('finding a vehicle by chassis number', () => {
  it('shows a buyer only what is needed to recognise it, ignoring case and spaces', async () => {
    const { buyer } = await setup();
    const { body } = await buyer.agent.get('/api/transfer-requests/lookup?chassis=jhmfa1f80as 123456').expect(200);
    expect(body.state).toBe('available');
    expect(body.vehicle).toMatchObject({ tokenId: 1, plate: 'AAA-0001', make: 'Honda', model: 'Civic' });
    expect(body.vehicle.ownerName).toBe('Sana S.'); // masked, never the full name
    const json = JSON.stringify(body);
    for (const secret of ['Sana Seller', '@', 'cnic', 'walletAddress']) expect(json).not.toContain(secret);
  });

  it('tells the owner it is their own vehicle, and rejects unknown, short or anonymous searches', async () => {
    const { app, owner, buyer } = await setup();
    expect((await owner.agent.get(`/api/transfer-requests/lookup?chassis=${CIVIC.chassisNumber}`).expect(200)).body.state).toBe('yours');
    await buyer.agent.get('/api/transfer-requests/lookup?chassis=DOESNOTEXIST123').expect(404);
    await buyer.agent.get('/api/transfer-requests/lookup?chassis=AB').expect(400);
    await request(app).get(`/api/transfer-requests/lookup?chassis=${CIVIC.chassisNumber}`).expect(401);
  });
});

describe('asking the owner to transfer a vehicle', () => {
  it('creates a request the owner sees, once, and notifies the owner', async () => {
    const { owner, buyer, buyerWallet } = await setup();
    const created = await buyer.agent.post('/api/transfer-requests').send({ tokenId: 1, message: 'Agreed by phone' }).expect(201);
    expect(created.body.request).toMatchObject({ plate: 'AAA-0001', status: 'pending', message: 'Agreed by phone' });
    await buyer.agent.post('/api/transfer-requests').send({ tokenId: 1 }).expect(409); // already asked
    expect((await buyer.agent.get(`/api/transfer-requests/lookup?chassis=${CIVIC.chassisNumber}`).expect(200)).body.state).toBe('requested');

    const incoming = (await owner.agent.get('/api/transfer-requests/mine').expect(200)).body.incoming;
    expect(incoming).toHaveLength(1);
    expect(incoming[0].buyer).toMatchObject({ name: 'Hamza Buyer', wallet: buyerWallet });
    expect(incoming[0].buyer.cnic).toMatch(/^\d{5}-\*{7}-\d$/); // masked
    expect(await notificationKinds(owner.agent)).toContain('transfer_request_received');
    const outgoing = (await buyer.agent.get('/api/transfer-requests/mine').expect(200)).body.outgoing;
    expect(outgoing[0]).toMatchObject({ plate: 'AAA-0001', status: 'pending' });
  });

  it('refuses your own vehicle, unknown vehicles and a vehicle that is mid-transfer', async () => {
    const { owner, buyer, ctx, wallet, buyerWallet } = await setup();
    await owner.agent.post('/api/transfer-requests').send({ tokenId: 1 }).expect(400);
    await buyer.agent.post('/api/transfer-requests').send({ tokenId: 99 }).expect(404);
    await handleEvent(event('TransferRequested', { tokenId: 1n, from: wallet, to: newWallet().address }), ctx);
    await buyer.agent.post('/api/transfer-requests').send({ tokenId: 1 }).expect(409);
    expect((await buyer.agent.get(`/api/transfer-requests/lookup?chassis=${CIVIC.chassisNumber}`).expect(200)).body.state).toBe('in_transfer');
    void buyerWallet;
  });
});

describe('the owner answers', () => {
  it('rejecting tells the buyer and lets them ask again', async () => {
    const { owner, buyer } = await setup();
    const { body } = await buyer.agent.post('/api/transfer-requests').send({ tokenId: 1 }).expect(201);
    await owner.agent.post(`/api/transfer-requests/${body.request.id}/reject`).send({ note: 'Not selling to this person' }).expect(204);
    expect(await notificationKinds(buyer.agent)).toContain('transfer_request_rejected');
    const outgoing = (await buyer.agent.get('/api/transfer-requests/mine').expect(200)).body.outgoing;
    expect(outgoing[0]).toMatchObject({ status: 'rejected', decisionNote: 'Not selling to this person' });
    await owner.agent.post(`/api/transfer-requests/${body.request.id}/reject`).send({}).expect(409); // already answered
    await buyer.agent.post('/api/transfer-requests').send({ tokenId: 1 }).expect(201); // a new request is fine
  });

  it('accepting hands the owner the exact transaction, and the request is accepted only when the chain shows it', async () => {
    const { owner, buyer, ctx, wallet, buyerWallet } = await setup();
    const { body } = await buyer.agent.post('/api/transfer-requests').send({ tokenId: 1 }).expect(201);
    const accepted = await owner.agent.post(`/api/transfer-requests/${body.request.id}/accept`).send({}).expect(200);
    expect(accepted.body.transaction).toMatchObject({ functionName: 'requestTransfer', args: { tokenId: 1, to: buyerWallet } });
    // Nothing is decided by the API alone.
    expect((await buyer.agent.get('/api/transfer-requests/mine').expect(200)).body.outgoing[0].status).toBe('pending');

    await handleEvent(event('TransferRequested', { tokenId: 1n, from: wallet, to: buyerWallet }), ctx);
    expect((await buyer.agent.get('/api/transfer-requests/mine').expect(200)).body.outgoing[0].status).toBe('accepted');
    expect(await notificationKinds(buyer.agent)).toContain('transfer_request_accepted');
    // The usual transfer flow carries on from here.
    expect((await buyer.agent.get('/api/transfers/mine').expect(200)).body.incoming).toHaveLength(1);
  });

  it('will not hand out the transaction while tax is unpaid', async () => {
    const { owner, buyer, deps } = await setup();
    (deps.chain as unknown as FakeChain).outstanding.set(1, [{ year: 2026, amountPkr: 6000, amountWei: '6000000000000000' } as never]);
    const { body } = await buyer.agent.post('/api/transfer-requests').send({ tokenId: 1 }).expect(201);
    const res = await owner.agent.post(`/api/transfer-requests/${body.request.id}/accept`).send({}).expect(409);
    expect(res.body.error.message).toMatch(/unpaid tax/i);
  });

  it("keeps other people's requests private and lets only the buyer cancel", async () => {
    const { app, owner, buyer } = await setup();
    const stranger = await signInCitizen(app, newWallet(), { fullName: 'Nosy Neighbour' });
    const { body } = await buyer.agent.post('/api/transfer-requests').send({ tokenId: 1 }).expect(201);
    const id = body.request.id as string;
    await stranger.agent.post(`/api/transfer-requests/${id}/accept`).send({}).expect(404);
    await stranger.agent.post(`/api/transfer-requests/${id}/reject`).send({}).expect(404);
    await stranger.agent.post(`/api/transfer-requests/${id}/cancel`).send({}).expect(404);
    await owner.agent.post(`/api/transfer-requests/${id}/cancel`).send({}).expect(404); // only the buyer withdraws
    await buyer.agent.post(`/api/transfer-requests/${id}/cancel`).send({}).expect(204);
    expect((await stranger.agent.get('/api/transfer-requests/mine').expect(200)).body).toEqual({ incoming: [], outgoing: [] });
  });

  it("closes other buyers' open requests when the vehicle is sold", async () => {
    const { app, buyer, ctx, wallet, buyerWallet } = await setup();
    const other = await signInCitizen(app, newWallet(), { fullName: 'Late Bidder' });
    await buyer.agent.post('/api/transfer-requests').send({ tokenId: 1 }).expect(201);
    await other.agent.post('/api/transfer-requests').send({ tokenId: 1 }).expect(201);
    await handleEvent(event('TransferRequested', { tokenId: 1n, from: wallet, to: buyerWallet }), ctx);
    await handleEvent(event('TransferApproved', { tokenId: 1n }), ctx);
    await handleEvent(event('TransferCompleted', { tokenId: 1n, from: wallet, to: buyerWallet, feeWei: 5n }), ctx);
    const [row] = await sql<{ status: string; decisionNote: string }[]>`select status, decision_note from transfer_requests where buyer_wallet = ${other.account.address.toLowerCase()}`;
    expect(row).toMatchObject({ status: 'cancelled', decisionNote: 'The vehicle was sold to someone else.' });
  });
});
