import type { Hex } from 'viem';
import { VEHICLE_STATUSES, formatPkr, type FraudFeatures, type TransactionKind } from '@taxtron/shared';
import { logger } from '../logger.ts';
import { completeAppointmentsForApplication } from '../repos/appointments.ts';
import { findApplicationByInspectionId, updateApplication } from '../repos/applications.ts';
import { nextSequence } from '../repos/counters.ts';
import { insertFraudAlertOnce } from '../repos/fraud.ts';
import { closeOwnership, openOwnership } from '../repos/ownership.ts';
import { countTransferRequests, countWalletActivity, insertTransactionOnce, recentFeatures, setFraudScore } from '../repos/transactions.ts';
import { advanceTransfer, createTransfer, latestTransfer, transferRequestExists } from '../repos/transfers.ts';
import { markWalletVerified, usersByWallets } from '../repos/users.ts';
import { acceptRequestsFor, cancelOpenRequestsFor } from '../repos/transferRequests.ts';
import { addHistory, addTaxPayment, createVehicle, findVehicle, updateVehicle, vehicleExists, type HistoryKind } from '../repos/vehicles.ts';
import type { FraudService } from '../fraud/service.ts';
import { notifyAdmins, notifyUser, notifyWallets } from '../modules/notifications/service.ts';
import type { ChainService } from './service.ts';

/** A decoded contract event, as viem's getContractEvents returns it (only the fields we use). */
export interface ChainEvent {
  eventName: string;
  args: Record<string, unknown>;
  transactionHash: Hex;
  blockNumber: bigint;
  logIndex: number;
}

export interface HandlerContext {
  chain: ChainService;
  /** Block time of the event. */
  at: Date;
  /** Scores transactions for fraud. When absent (tests, scripts) nothing is scored. */
  fraud?: FraudService;
  /** Called after a vehicle is registered, to create its certificate metadata. */
  onRegistered?: (tokenId: number) => void;
}

const lower = (value: unknown) => String(value).toLowerCase();
const num = (value: unknown) => Number(value as bigint | number);
const DAY = 86_400_000;

/** Push a history entry once per (transaction, kind). True when it is new, so replays never repeat the change that goes with it. */
const pushHistory = (tokenId: number, entry: { kind: HistoryKind; from?: string; to?: string; detail?: string }, event: ChainEvent, at: Date) =>
  addHistory(tokenId, { ...entry, txHash: event.transactionHash, blockNumber: Number(event.blockNumber), at });

interface TxInfo {
  kind: TransactionKind;
  tokenId?: number;
  plate?: string;
  from?: string;
  to?: string;
  /** The wallet that acted. */
  actor?: string;
  /** The other party, for the fraud model. */
  counterparty?: string;
  amountPkr?: number;
  amountWei?: string;
  year?: number;
  detail?: string;
}

const FRAUD_KINDS: TransactionKind[] = ['vehicle_registered', 'tax_paid', 'transfer_requested', 'transfer_completed'];

const accountAgeDays = async (wallet: string | undefined, at: Date): Promise<number> => {
  if (!wallet) return 365;
  const [user] = await usersByWallets([wallet]);
  if (!user || user.role !== 'citizen') return 365; // staff and unknown wallets are not "new accounts"
  return Math.max(0, (at.getTime() - new Date(user.createdAt).getTime()) / DAY);
};

/** Turn one transaction into the numbers the fraud model scores. */
export const buildFeatures = async (info: TxInfo, at: Date): Promise<FraudFeatures> => {
  const actor = info.actor?.toLowerCase();
  const [events24, events7, transfers30, vehicle, accountAge, counterAge] = await Promise.all([
    actor ? countWalletActivity(actor, new Date(at.getTime() - DAY), at) : 0,
    actor ? countWalletActivity(actor, new Date(at.getTime() - 7 * DAY), at) : 0,
    info.tokenId ? countTransferRequests(info.tokenId, new Date(at.getTime() - 30 * DAY), at) : 0,
    info.tokenId ? findVehicle(info.tokenId) : null,
    accountAgeDays(actor, at),
    accountAgeDays(info.counterparty ?? actor, at),
  ]);
  const pktHour = (at.getUTCHours() + 5) % 24;
  return {
    account_age_days: Number(accountAge.toFixed(2)),
    events_24h: events24 + 1,
    events_7d: events7 + 1,
    vehicle_age_hours: info.kind === 'vehicle_registered' || !vehicle ? 0 : Math.max(0, Number(((at.getTime() - new Date(vehicle.registeredAt).getTime()) / 3_600_000).toFixed(2))),
    vehicle_transfers_30d: info.kind === 'transfer_requested' ? transfers30 + 1 : transfers30,
    counterparty_age_days: Number(counterAge.toFixed(2)),
    off_hours: pktHour < 5 ? 1 : 0,
  };
};

/**
 * Everything that should happen once per on-chain event, after the database state is updated:
 * the transaction log (admin monitor and user history), fraud scoring, and notifications. The
 * transaction row is inserted first and doubles as the "already done" marker, so replaying an
 * event after a restart never repeats any of it.
 */
const afterEvent = async (event: ChainEvent, ctx: HandlerContext, info: TxInfo) => {
  const parties = [...new Set([info.from, info.to, info.actor, info.counterparty].filter((w): w is string => Boolean(w)).map((w) => w.toLowerCase()))];
  const features = FRAUD_KINDS.includes(info.kind) ? await buildFeatures(info, ctx.at) : undefined;
  const inserted = await insertTransactionOnce({
    kind: info.kind,
    txHash: event.transactionHash,
    logIndex: event.logIndex,
    blockNumber: Number(event.blockNumber),
    at: ctx.at,
    tokenId: info.tokenId,
    plate: info.plate,
    fromWallet: info.from?.toLowerCase(),
    toWallet: info.to?.toLowerCase(),
    parties,
    amountPkr: info.amountPkr,
    amountWei: info.amountWei,
    year: info.year,
    detail: info.detail,
    features,
  });
  if (!inserted) return; // this event was already processed

  if (features && ctx.fraud) {
    const history = await recentFeatures(ctx.at, 400);
    const result = await ctx.fraud.score(info.kind, features, history);
    await setFraudScore(event.transactionHash, event.logIndex, result.score);
    if (result.flagged) {
      await insertFraudAlertOnce({
        kind: info.kind,
        txHash: event.transactionHash,
        logIndex: event.logIndex,
        tokenId: info.tokenId,
        plate: info.plate,
        subjectWallet: info.actor?.toLowerCase(),
        score: result.score,
        level: result.level,
        reasons: result.reasons,
        engine: result.engine,
        features,
        at: ctx.at,
      });
      await notifyAdmins({
        kind: 'fraud_alert',
        title: `Suspicious ${info.kind.replace(/_/g, ' ')}${info.plate ? ` for ${info.plate}` : ''}`,
        body: result.reasons[0] ?? 'Flagged by the fraud model for review.',
        link: '/console/fraud',
        dedupeKey: `fraud:${event.transactionHash}:${event.logIndex}`,
      });
      logger.warn({ kind: info.kind, plate: info.plate, score: result.score, engine: result.engine }, 'Transaction flagged for review');
    }
  }
};

/**
 * Apply one contract event to the database. Every handler is idempotent: replaying the same
 * event (after a crash or restart) leaves the database unchanged.
 */
export const handleEvent = async (event: ChainEvent, ctx: HandlerContext): Promise<void> => {
  const { args } = event;
  switch (event.eventName) {
    case 'InspectionApproved': {
      const inspectionId = lower(args.inspectionId);
      const app = await findApplicationByInspectionId(inspectionId);
      if (!app) {
        logger.warn({ inspectionId }, 'InspectionApproved for an unknown application');
        return;
      }
      if (lower(args.applicant) !== app.applicantWallet) {
        logger.error({ inspectionId }, 'On-chain approval names a different wallet than the applicant; ignoring');
        return;
      }
      if (app.status === 'registered') return;
      await updateApplication(app.id, {
        status: 'approved',
        plate: String(args.plate), // the contract's copy is authoritative
        approvalTxHash: event.transactionHash,
        approvedAt: ctx.at,
        rejectionReason: undefined,
      });
      await completeAppointmentsForApplication(app.id);
      // The inspector has checked the applicant's CNIC in person (ER diagram: User.isVerified).
      await markWalletVerified(app.applicantWallet);
      await afterEvent(event, ctx, { kind: 'inspection_approved', plate: String(args.plate), actor: lower(args.applicant), to: lower(args.applicant), detail: app.applicationId });
      await notifyWallets([app.applicantWallet], {
        kind: 'inspection_approved',
        title: `${app.vehicle.make} ${app.vehicle.model} passed inspection`.replace(/\s+/g, ' '),
        body: `Plate ${String(args.plate)} is reserved for you. Pay the registration fee to receive your certificate.`,
        link: `/applications/${app.applicationId}`,
        dedupeKey: `approved:${app.applicationId}`,
      });
      return;
    }

    case 'InspectionRevoked': {
      const app = await findApplicationByInspectionId(lower(args.inspectionId));
      if (!app || app.status !== 'approved') return;
      await updateApplication(app.id, {
        status: 'rejected',
        rejectionReason: app.rejectionReason ?? 'The inspector withdrew the approval.',
        plate: undefined,
      });
      await afterEvent(event, ctx, { kind: 'inspection_revoked', actor: app.applicantWallet, to: app.applicantWallet, detail: app.applicationId });
      return;
    }

    case 'VehicleRegistered': {
      const tokenId = num(args.tokenId);
      const inspectionId = lower(args.inspectionId);
      const owner = lower(args.owner);
      const app = await findApplicationByInspectionId(inspectionId);
      const [ownerUser] = await usersByWallets([owner]);

      if (!(await vehicleExists(tokenId))) {
        const onChain = await ctx.chain.readVehicle(tokenId);
        await createVehicle({
          tokenId,
          inspectionId,
          applicationId: app?.id,
          plate: String(args.plate),
          ownerWallet: owner,
          ownerName: ownerUser?.fullName,
          chassisNumber: app?.vehicle.chassisNumber,
          make: onChain.make,
          model: onChain.model,
          modelYear: onChain.modelYear,
          engineCC: onChain.engineCC,
          vehicleClass: onChain.vehicleClass,
          color: app?.vehicle.color,
          fuelType: app?.vehicle.fuelType,
          registeredYear: onChain.registeredYear,
          registeredAt: ctx.at,
          registrationTxHash: event.transactionHash,
          registrationFeeWei: String(args.feeWei),
          blockNumber: Number(event.blockNumber),
        });
        ctx.onRegistered?.(tokenId);
      }

      await openOwnership({ tokenId, plate: String(args.plate), ownerWallet: owner, ownerId: ownerUser?.id, ownerName: ownerUser?.fullName, startDate: ctx.at, startTxHash: event.transactionHash });

      if (app && app.status !== 'registered') {
        await updateApplication(app.id, {
          status: 'registered',
          tokenId,
          registrationTxHash: event.transactionHash,
          registeredAt: ctx.at,
          registrationYear: ctx.at.getUTCFullYear(),
        });
      }
      await afterEvent(event, ctx, { kind: 'vehicle_registered', tokenId, plate: String(args.plate), actor: owner, to: owner, amountWei: String(args.feeWei), amountPkr: app?.totalFeePkr ?? undefined });
      await notifyWallets([owner], {
        kind: 'vehicle_registered',
        title: `${String(args.plate)} is registered`,
        body: 'Your registration certificate has been issued to your wallet.',
        link: `/vehicles/${tokenId}`,
        dedupeKey: `registered:${tokenId}`,
      });
      return;
    }

    case 'TaxPaid': {
      const tokenId = num(args.tokenId);
      const year = num(args.year);
      const payer = lower(args.payer);
      await addTaxPayment(tokenId, { year, amountPkr: num(args.amountPkr), amountWei: String(args.amountWei), payer, txHash: event.transactionHash, paidAt: ctx.at });
      await pushHistory(tokenId, { kind: 'tax_paid', detail: `Tax for ${year}`, from: payer }, event, ctx.at);
      const vehicle = await findVehicle(tokenId);
      await afterEvent(event, ctx, { kind: 'tax_paid', tokenId, plate: vehicle?.plate, actor: payer, from: payer, amountPkr: num(args.amountPkr), amountWei: String(args.amountWei), year, detail: `Tax for ${year}` });
      await notifyWallets([payer], {
        kind: 'tax_paid',
        title: `${year} tax paid for ${vehicle?.plate ?? `#${tokenId}`}`,
        body: `${formatPkr(num(args.amountPkr))} received. Thank you.`,
        link: `/vehicles/${tokenId}`,
        dedupeKey: `taxpaid:${tokenId}:${year}`,
      });
      return;
    }

    case 'TransferRequested': {
      const tokenId = num(args.tokenId);
      const from = lower(args.from);
      const to = lower(args.to);
      const vehicle = await findVehicle(tokenId);
      if (!(await transferRequestExists(event.transactionHash))) {
        const sequence = await nextSequence(`transfer-${ctx.at.getUTCFullYear()}`);
        await createTransfer({
          transferId: `TRF-${ctx.at.getUTCFullYear()}-${String(sequence).padStart(5, '0')}`,
          tokenId,
          plate: vehicle?.plate ?? `#${tokenId}`,
          fromWallet: from,
          toWallet: to,
          requestTxHash: event.transactionHash,
          requestedAt: ctx.at,
        });
      }
      // A buyer who asked for this vehicle: the owner's transaction is the answer "yes".
      for (const accepted of await acceptRequestsFor(tokenId, to)) {
        await notifyUser(accepted.buyerId, {
          kind: 'transfer_request_accepted',
          title: `The owner of ${vehicle?.plate ?? `#${tokenId}`} accepted your request`,
          body: 'An officer reviews it next. Then you pay the transfer fee to complete it.',
          link: '/transfers',
          dedupeKey: `treq-accepted:${accepted.id}`,
        });
      }
      await afterEvent(event, ctx, { kind: 'transfer_requested', tokenId, plate: vehicle?.plate, actor: from, counterparty: to, from, to });
      await notifyWallets([from], { kind: 'transfer_requested', title: `Transfer of ${vehicle?.plate ?? `#${tokenId}`} requested`, body: 'An officer will review it, then the buyer completes it.', link: '/transfers', dedupeKey: `trf-req-s:${event.transactionHash}` });
      await notifyWallets([to], { kind: 'transfer_requested', title: `${vehicle?.plate ?? 'A vehicle'} is being transferred to you`, body: 'You will be asked to pay the transfer fee once an officer approves it.', link: '/transfers', dedupeKey: `trf-req-b:${event.transactionHash}` });
      return;
    }

    case 'TransferApproved': {
      const tokenId = num(args.tokenId);
      const transfer = await advanceTransfer(tokenId, ['requested'], { state: 'approved', approveTxHash: event.transactionHash });
      const current = transfer ?? (await latestTransfer(tokenId));
      await afterEvent(event, ctx, { kind: 'transfer_approved', tokenId, plate: current?.plate, from: current?.fromWallet, to: current?.toWallet });
      await notifyWallets([current?.toWallet], { kind: 'transfer_approved', title: `Transfer of ${current?.plate ?? `#${tokenId}`} approved`, body: 'Pay the transfer fee to complete it.', link: '/transfers', dedupeKey: `trf-appr-b:${event.transactionHash}` });
      await notifyWallets([current?.fromWallet], { kind: 'transfer_approved', title: `Transfer of ${current?.plate ?? `#${tokenId}`} approved`, body: 'Waiting for the buyer to complete it.', link: `/vehicles/${tokenId}`, dedupeKey: `trf-appr-s:${event.transactionHash}` });
      return;
    }

    case 'TransferCancelled': {
      const tokenId = num(args.tokenId);
      const transfer = await advanceTransfer(tokenId, ['requested', 'approved'], { state: 'cancelled', cancelTxHash: event.transactionHash, cancelledBy: lower(args.cancelledBy), settledAt: ctx.at });
      await afterEvent(event, ctx, { kind: 'transfer_cancelled', tokenId, plate: transfer?.plate, actor: lower(args.cancelledBy), from: transfer?.fromWallet, to: transfer?.toWallet });
      await notifyWallets([transfer?.fromWallet, transfer?.toWallet], { kind: 'transfer_cancelled', title: `Transfer of ${transfer?.plate ?? `#${tokenId}`} was cancelled`, link: '/transfers', dedupeKey: `trf-cancel:${event.transactionHash}` });
      return;
    }

    case 'TransferCompleted': {
      const tokenId = num(args.tokenId);
      const from = lower(args.from);
      const to = lower(args.to);
      const fees = await ctx.chain.fees().catch(() => undefined);
      const transfer = await advanceTransfer(tokenId, ['approved'], {
        state: 'completed',
        completeTxHash: event.transactionHash,
        feeWei: String(args.feeWei),
        transferFeePkr: fees?.transferFeePkr,
        settledAt: ctx.at,
      });
      const [buyer] = await usersByWallets([to]);
      if (await pushHistory(tokenId, { kind: 'transferred', from, to }, event, ctx.at)) {
        await updateVehicle(tokenId, { ownerWallet: to, ownerName: buyer?.fullName });
      }
      // Close the seller's period of ownership and open the buyer's (ER diagram: OwnershipHistory).
      await closeOwnership(tokenId, from, ctx.at, event.transactionHash);
      await cancelOpenRequestsFor(tokenId); // anyone else who asked for it: too late
      const vehicle = await findVehicle(tokenId);
      await openOwnership({ tokenId, plate: vehicle?.plate ?? transfer?.plate ?? `#${tokenId}`, ownerWallet: to, ownerId: buyer?.id, ownerName: buyer?.fullName, startDate: ctx.at, startTxHash: event.transactionHash });
      await afterEvent(event, ctx, { kind: 'transfer_completed', tokenId, plate: vehicle?.plate, actor: to, counterparty: from, from, to, amountWei: String(args.feeWei), amountPkr: fees?.transferFeePkr });
      await notifyWallets([from, to], { kind: 'transfer_completed', title: `Ownership of ${vehicle?.plate ?? `#${tokenId}`} has changed`, body: 'The transfer is complete and recorded on the blockchain.', link: `/vehicles/${tokenId}`, dedupeKey: `trf-done:${event.transactionHash}` });
      return;
    }

    case 'VehicleStatusChanged': {
      const tokenId = num(args.tokenId);
      const status = VEHICLE_STATUSES[num(args.status)] ?? 'Active';
      const reason = String(args.reason ?? '');
      if (await pushHistory(tokenId, { kind: 'status_changed', detail: `${status}${reason ? `: ${reason}` : ''}` }, event, ctx.at)) {
        await updateVehicle(tokenId, { status, statusReason: reason || undefined });
      }
      const vehicle = await findVehicle(tokenId);
      await afterEvent(event, ctx, { kind: 'vehicle_status', tokenId, plate: vehicle?.plate, to: vehicle?.ownerWallet, detail: `${status}${reason ? `: ${reason}` : ''}` });
      await notifyWallets([vehicle?.ownerWallet], { kind: 'vehicle_status', title: `${vehicle?.plate ?? `#${tokenId}`} is now ${status.toLowerCase()}`, body: reason || undefined, link: `/vehicles/${tokenId}`, dedupeKey: `status:${event.transactionHash}` });
      return;
    }

    case 'MetadataUpdate': {
      const tokenId = num(args._tokenId);
      const uri = await ctx.chain.tokenURI(tokenId).catch(() => undefined);
      if (await pushHistory(tokenId, { kind: 'metadata_set', detail: uri }, event, ctx.at) && uri) {
        await updateVehicle(tokenId, { metadataUri: uri });
      }
      return;
    }

    default:
      // Role changes, ERC-721 Transfer events, fee updates, etc. need no database change.
      return;
  }
};
