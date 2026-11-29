import { Router } from 'express';
import { z } from 'zod';
import { maskCnic, maskName, normalizeSerial } from '@taxtron/shared';
import type { AppDeps } from '../../deps.ts';
import { validate } from '../../lib/validate.ts';
import { badRequest, conflict, notFound, unavailable } from '../../lib/errors.ts';
import { authLimiter } from '../../lib/rateLimit.ts';
import { requireRole } from '../../auth/session.ts';
import { isUniqueViolation } from '../../db/client.ts';
import { findVehicle, findVehicleByChassis, type Vehicle } from '../../repos/vehicles.ts';
import { pendingTransfersFor } from '../../repos/transfers.ts';
import { findUserByWallet, usersByWallets, type User } from '../../repos/users.ts';
import {
  createTransferRequest,
  decideRequest,
  findOpenRequest,
  findTransferRequest,
  listIncomingRequests,
  listOutgoingRequests,
  type TransferRequest,
} from '../../repos/transferRequests.ts';
import { notifyUser } from '../notifications/service.ts';

const idParam = z.object({ id: z.uuid() });

const shortWallet = (wallet: string) => `${wallet.slice(0, 6)}…${wallet.slice(-4)}`;

const serializeIncoming = (r: TransferRequest) => ({
  id: r.id,
  tokenId: r.tokenId,
  plate: r.plate,
  make: r.make,
  model: r.model,
  modelYear: r.modelYear,
  chassisNumber: r.chassisNumber,
  status: r.status,
  message: r.message,
  decisionNote: r.decisionNote,
  createdAt: r.createdAt,
  decidedAt: r.decidedAt,
  // What the owner needs to recognise the person who called them, without exposing the full CNIC.
  buyer: { name: r.buyerName, cnic: maskCnic(r.buyerCnic), wallet: r.buyerWallet },
});

const serializeOutgoing = (r: TransferRequest) => ({
  id: r.id,
  tokenId: r.tokenId,
  plate: r.plate,
  make: r.make,
  model: r.model,
  modelYear: r.modelYear,
  status: r.status,
  message: r.message,
  decisionNote: r.decisionNote,
  createdAt: r.createdAt,
  decidedAt: r.decidedAt,
  owner: { name: r.ownerName ? maskName(r.ownerName) : null, wallet: shortWallet(r.ownerWallet) },
});

/**
 * Buyer-initiated transfers. A buyer finds a vehicle by chassis number and asks its owner to transfer
 * it. The request is only a request: the contract lets just the owner start a transfer, so accepting
 * hands the owner the exact `requestTransfer` transaction to sign, and the request becomes accepted
 * when the indexer sees it on-chain. From there the usual steps apply (an officer approves, the buyer
 * pays the transfer fee and completes it).
 */
export const transferRequestsRouter = (deps: AppDeps) => {
  const router = Router();

  /** Why this vehicle can or cannot be requested by this buyer right now. */
  const relation = async (vehicle: Vehicle, buyerId: string, buyerWallet: string) => {
    if (vehicle.ownerWallet === buyerWallet) return { state: 'yours' as const };
    if (vehicle.status !== 'Active') return { state: 'unavailable' as const, reason: 'This vehicle is not active, so it cannot be transferred right now.' };
    const [pending] = await pendingTransfersFor([vehicle.tokenId]);
    if (pending) return { state: 'in_transfer' as const, reason: 'A transfer of this vehicle is already in progress.' };
    const open = await findOpenRequest(vehicle.tokenId, buyerId);
    if (open) return { state: 'requested' as const, requestId: open.id };
    return { state: 'available' as const };
  };

  /** Buyer: find a vehicle by the chassis number the owner gave them. Shows only what is needed to recognise it. */
  router.get(
    '/lookup',
    authLimiter,
    requireRole('citizen'),
    validate({ query: z.object({ chassis: z.string().min(5).max(30).transform(normalizeSerial) }) }),
    async (req, res) => {
      const vehicle = await findVehicleByChassis(req.valid.query.chassis as string);
      if (!vehicle) throw notFound('No registered vehicle with this chassis number');
      const [owner] = await usersByWallets([vehicle.ownerWallet]);
      const rel = await relation(vehicle, req.user!.id, req.user!.walletAddress);
      res.json({
        vehicle: {
          tokenId: vehicle.tokenId,
          plate: vehicle.plate,
          make: vehicle.make,
          model: vehicle.model,
          modelYear: vehicle.modelYear,
          vehicleClass: vehicle.vehicleClass,
          color: vehicle.color,
          chassisNumber: vehicle.chassisNumber,
          registeredYear: vehicle.registeredYear,
          status: vehicle.status,
          ownerName: owner ? maskName(owner.fullName) : null,
        },
        ...rel,
      });
    },
  );

  /** Buyer: ask the owner to transfer the vehicle to me. */
  router.post(
    '/',
    requireRole('citizen'),
    validate({ body: z.object({ tokenId: z.coerce.number().int().positive(), message: z.string().trim().max(300).optional() }) }),
    async (req, res) => {
      const { tokenId, message } = req.valid.body as { tokenId: number; message?: string };
      const user = req.user!;
      const vehicle = await findVehicle(tokenId);
      if (!vehicle || vehicle.archived) throw notFound('Vehicle');
      const rel = await relation(vehicle, user.id, user.walletAddress);
      if (rel.state === 'yours') throw badRequest('This vehicle is already yours.');
      if (rel.state === 'unavailable' || rel.state === 'in_transfer') throw conflict(rel.reason);
      if (rel.state === 'requested') throw conflict('You have already asked for this vehicle. Wait for the owner to answer.');

      let request: TransferRequest;
      try {
        request = await createTransferRequest({ tokenId, buyerId: user.id, buyerWallet: user.walletAddress, ownerWallet: vehicle.ownerWallet, message });
      } catch (error) {
        if (isUniqueViolation(error)) throw conflict('You have already asked for this vehicle. Wait for the owner to answer.');
        throw error;
      }

      const owner = await findUserByWallet(vehicle.ownerWallet);
      if (owner) {
        await notifyUser(owner.id, {
          kind: 'transfer_request_received',
          title: `${user.fullName} wants ${vehicle.plate} transferred to them`,
          body: 'Open Transfers to accept or reject the request.',
          link: '/transfers',
          dedupeKey: `treq:${request.id}`,
        });
      }
      res.status(201).json({ request: serializeOutgoing(request) });
    },
  );

  /** Requests to me as an owner, and requests I made as a buyer. */
  router.get('/mine', requireRole('citizen'), async (req, res) => {
    const [incoming, outgoing] = await Promise.all([listIncomingRequests(req.user!.walletAddress), listOutgoingRequests(req.user!.id)]);
    res.json({ incoming: incoming.map(serializeIncoming), outgoing: outgoing.map(serializeOutgoing) });
  });

  /** Load a request and check the caller is allowed to act on it. */
  const load = async (id: string, who: 'owner' | 'buyer', user: User) => {
    const request = await findTransferRequest(id);
    if (!request) throw notFound('Request');
    const allowed = who === 'owner' ? request.ownerWallet === user.walletAddress : request.buyerId === user.id;
    if (!allowed) throw notFound('Request'); // not theirs: do not reveal it exists
    if (request.status !== 'pending') throw conflict(`This request is already ${request.status}.`);
    return request;
  };

  /** Owner: say no. */
  router.post(
    '/:id/reject',
    requireRole('citizen'),
    validate({ params: idParam, body: z.object({ note: z.string().trim().max(300).optional() }) }),
    async (req, res) => {
      const request = await load(req.valid.params.id, 'owner', req.user!);
      if (!(await decideRequest(request.id, 'rejected', req.valid.body.note))) throw conflict('This request was already answered.');
      await notifyUser(request.buyerId, {
        kind: 'transfer_request_rejected',
        title: `The owner of ${request.plate} declined your request`,
        body: req.valid.body.note ?? undefined,
        link: '/transfers',
        dedupeKey: `treq-rejected:${request.id}`,
      });
      res.status(204).end();
    },
  );

  /**
   * Owner: say yes. Nothing changes here; the owner gets the exact transaction to sign with their
   * wallet. Once the chain shows it, the indexer marks the request accepted and tells the buyer.
   */
  router.post('/:id/accept', requireRole('citizen'), validate({ params: idParam }), async (req, res) => {
    const request = await load(req.valid.params.id, 'owner', req.user!);
    if (!deps.chain.isConfigured() || !deps.chain.registryAddress) throw unavailable('The blockchain network is not available. Please try again shortly.');

    const vehicle = await findVehicle(request.tokenId);
    if (!vehicle || vehicle.ownerWallet !== req.user!.walletAddress) {
      await decideRequest(request.id, 'cancelled', 'The vehicle changed hands.');
      throw conflict('You no longer own this vehicle, so this request was closed.');
    }
    if (vehicle.status !== 'Active') throw conflict('This vehicle is not active, so it cannot be transferred right now.');
    const [pending] = await pendingTransfersFor([vehicle.tokenId]);
    if (pending) throw conflict('A transfer of this vehicle is already in progress.');
    const outstanding = await deps.chain.outstandingTax(vehicle.tokenId).catch(() => {
      throw unavailable('The blockchain network is not available. Please try again shortly.');
    });
    if (outstanding.length > 0) throw conflict('This vehicle has unpaid tax. Pay it first, then accept the request.');

    res.json({
      request: serializeIncoming(request),
      transaction: {
        chainId: deps.chain.chainId,
        address: deps.chain.registryAddress,
        functionName: 'requestTransfer',
        args: { tokenId: vehicle.tokenId, to: request.buyerWallet },
      },
    });
  });

  /** Buyer: withdraw a request that has not been answered. */
  router.post('/:id/cancel', requireRole('citizen'), validate({ params: idParam }), async (req, res) => {
    const request = await load(req.valid.params.id, 'buyer', req.user!);
    if (!(await decideRequest(request.id, 'cancelled'))) throw conflict('This request was already answered.');
    res.status(204).end();
  });

  return router;
};
