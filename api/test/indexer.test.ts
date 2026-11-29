import { describe, expect, it, vi } from 'vitest';
import type { Hex } from 'viem';
import { handleEvent, type ChainEvent } from '../src/chain/handlers.ts';
import { Application } from '../src/models/Application.ts';
import { Transfer } from '../src/models/Transfer.ts';
import { Vehicle } from '../src/models/Vehicle.ts';
import { applicationBody, FakeChain, makeApp, newWallet, seedCatalog, signInCitizen } from './helpers.ts';

let block = 100n;
const event = (eventName: string, args: Record<string, unknown>, tx = `0x${(++block).toString(16).padStart(64, '0')}`): ChainEvent => ({
  eventName,
  args,
  transactionHash: tx as Hex,
  blockNumber: block,
  logIndex: 0,
});

const setup = async () => {
  const { app } = makeApp();
  await seedCatalog();
  const citizen = await signInCitizen(app);
  const { body } = await citizen.agent.post('/api/applications').send(applicationBody()).expect(201);
  const chain = new FakeChain();
  const onRegistered = vi.fn();
  const ctx = { chain, at: new Date('2026-06-15T10:00:00Z'), onRegistered };
  const wallet = citizen.account.address.toLowerCase();
  chain.vehicles.set(1, {
    plate: 'AAA-0001', make: 'Honda', model: 'Civic', modelYear: 2023, engineCC: 1799, vehicleClass: 'Car',
    inspectionId: body.application.inspectionId, registeredYear: 2026, registeredAt: ctx.at, status: 'Active',
    owner: citizen.account.address,
  });
  return { ctx, chain, onRegistered, wallet, inspectionId: body.application.inspectionId as string, applicationId: body.application.applicationId as string };
};

describe('chain indexer', () => {
  it('marks an application approved only from the on-chain event, using the contract plate', async () => {
    const { ctx, wallet, inspectionId, applicationId } = await setup();
    await handleEvent(event('InspectionApproved', { inspectionId, applicant: wallet, plate: 'AAA-0001' }), ctx);
    const app = await Application.findOne({ applicationId }).lean();
    expect(app).toMatchObject({ status: 'approved', plate: 'AAA-0001' });
    expect(app?.approvalTxHash).toMatch(/^0x/);
  });

  it('ignores an approval naming a different wallet than the applicant', async () => {
    const { ctx, inspectionId, applicationId } = await setup();
    await handleEvent(event('InspectionApproved', { inspectionId, applicant: newWallet().address, plate: 'AAA-0001' }), ctx);
    expect((await Application.findOne({ applicationId }).lean())?.status).toBe('submitted');
  });

  it('turns a revoked approval into a rejection', async () => {
    const { ctx, wallet, inspectionId, applicationId } = await setup();
    await handleEvent(event('InspectionApproved', { inspectionId, applicant: wallet, plate: 'AAA-0001' }), ctx);
    await handleEvent(event('InspectionRevoked', { inspectionId }), ctx);
    const app = await Application.findOne({ applicationId }).lean();
    expect(app?.status).toBe('rejected');
    expect(app?.plate).toBeUndefined();
  });

  it('creates the vehicle on registration, once, even when the event is replayed', async () => {
    const { ctx, wallet, inspectionId, applicationId, onRegistered } = await setup();
    const registered = event('VehicleRegistered', { tokenId: 1n, inspectionId, owner: wallet, plate: 'AAA-0001', feeWei: 5n * 10n ** 15n });
    await handleEvent(registered, ctx);
    await handleEvent(registered, ctx); // replay after a crash

    expect(await Vehicle.countDocuments()).toBe(1);
    expect(onRegistered).toHaveBeenCalledTimes(1);
    const vehicle = await Vehicle.findOne({ tokenId: 1 }).lean();
    expect(vehicle).toMatchObject({ plate: 'AAA-0001', ownerWallet: wallet, make: 'Honda', registeredYear: 2026 });
    expect(vehicle?.history).toHaveLength(1);
    expect(await Application.findOne({ applicationId }).lean()).toMatchObject({ status: 'registered', tokenId: 1 });
  });

  it('records each tax year once', async () => {
    const { ctx, wallet, inspectionId } = await setup();
    await handleEvent(event('VehicleRegistered', { tokenId: 1n, inspectionId, owner: wallet, plate: 'AAA-0001', feeWei: 1n }), ctx);
    const paid = event('TaxPaid', { tokenId: 1n, year: 2026, payer: wallet, amountPkr: 6000n, amountWei: 6n * 10n ** 15n });
    await handleEvent(paid, ctx);
    await handleEvent(paid, ctx);
    const vehicle = await Vehicle.findOne({ tokenId: 1 }).lean();
    expect(vehicle?.taxPayments).toHaveLength(1);
    expect(vehicle?.taxPayments[0]).toMatchObject({ year: 2026, amountPkr: 6000 });
    expect(vehicle?.history.filter((h) => h.kind === 'tax_paid')).toHaveLength(1);
  });

  it('follows a transfer from request to completion and moves ownership', async () => {
    const { ctx, wallet, inspectionId } = await setup();
    const buyer = newWallet().address.toLowerCase();
    await handleEvent(event('VehicleRegistered', { tokenId: 1n, inspectionId, owner: wallet, plate: 'AAA-0001', feeWei: 1n }), ctx);

    const requested = event('TransferRequested', { tokenId: 1n, from: wallet, to: buyer });
    await handleEvent(requested, ctx);
    await handleEvent(requested, ctx);
    expect(await Transfer.countDocuments()).toBe(1);

    await handleEvent(event('TransferApproved', { tokenId: 1n }), ctx);
    expect((await Transfer.findOne().lean())?.state).toBe('approved');

    const completed = event('TransferCompleted', { tokenId: 1n, from: wallet, to: buyer, feeWei: 5n });
    await handleEvent(completed, ctx);
    await handleEvent(completed, ctx);

    const transfer = await Transfer.findOne().lean();
    expect(transfer).toMatchObject({ state: 'completed', plate: 'AAA-0001', toWallet: buyer });
    const vehicle = await Vehicle.findOne({ tokenId: 1 }).lean();
    expect(vehicle?.ownerWallet).toBe(buyer);
    expect(vehicle?.history.filter((h) => h.kind === 'transferred')).toHaveLength(1);
  });

  it('records cancellations and status changes', async () => {
    const { ctx, wallet, inspectionId } = await setup();
    await handleEvent(event('VehicleRegistered', { tokenId: 1n, inspectionId, owner: wallet, plate: 'AAA-0001', feeWei: 1n }), ctx);
    await handleEvent(event('TransferRequested', { tokenId: 1n, from: wallet, to: newWallet().address }), ctx);
    await handleEvent(event('TransferCancelled', { tokenId: 1n, cancelledBy: wallet }), ctx);
    expect((await Transfer.findOne().lean())?.state).toBe('cancelled');

    await handleEvent(event('VehicleStatusChanged', { tokenId: 1n, status: 2, reason: 'Reported stolen' }), ctx);
    expect(await Vehicle.findOne({ tokenId: 1 }).lean()).toMatchObject({ status: 'Suspended', statusReason: 'Reported stolen' });
  });

  it('stores the metadata URI when the contract announces it', async () => {
    const { ctx, chain, wallet, inspectionId } = await setup();
    await handleEvent(event('VehicleRegistered', { tokenId: 1n, inspectionId, owner: wallet, plate: 'AAA-0001', feeWei: 1n }), ctx);
    chain.tokenUris.set(1, 'ipfs://bafyMetadata');
    await handleEvent(event('MetadataUpdate', { _tokenId: 1n }), ctx);
    expect((await Vehicle.findOne({ tokenId: 1 }).lean())?.metadataUri).toBe('ipfs://bafyMetadata');
  });

  it('ignores events it has no use for', async () => {
    const { ctx } = await setup();
    await expect(handleEvent(event('RoleGranted', { role: '0x00' }), ctx)).resolves.toBeUndefined();
  });
});

describe('chain reset detection', () => {
  it('records the first chain without clearing anything', async () => {
    const { reconcileChain } = await import('../src/chain/reconcile.ts');
    const { ctx, wallet, inspectionId } = await setup();
    await handleEvent(event('VehicleRegistered', { tokenId: 1n, inspectionId, owner: wallet, plate: 'AAA-0001', feeWei: 1n }), ctx);
    expect(await reconcileChain('31337:0xgenesisA:0xregistry')).toBe(false);
    expect(await Vehicle.countDocuments()).toBe(1);
    expect(await reconcileChain('31337:0xgenesisA:0xregistry')).toBe(false); // same chain again
    expect(await Vehicle.countDocuments()).toBe(1);
  });

  it('clears chain-derived records when the chain is replaced, keeping accounts', async () => {
    const { reconcileChain } = await import('../src/chain/reconcile.ts');
    const { User } = await import('../src/models/User.ts');
    const { ctx, wallet, inspectionId } = await setup();
    await reconcileChain('31337:0xgenesisA:0xregistry');
    await handleEvent(event('VehicleRegistered', { tokenId: 1n, inspectionId, owner: wallet, plate: 'AAA-0001', feeWei: 1n }), ctx);
    const users = await User.countDocuments();

    expect(await reconcileChain('31337:0xgenesisB:0xregistry')).toBe(true); // fresh chain, same address
    expect(await Vehicle.countDocuments()).toBe(0);
    expect(await Application.countDocuments()).toBe(0);
    expect(await User.countDocuments()).toBe(users);
  });
});
