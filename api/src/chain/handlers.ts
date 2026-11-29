import type { Hex } from 'viem';
import { VEHICLE_STATUSES, formatPkr, type FraudFeatures, type TransactionKind } from '@taxtron/shared';
import { logger } from '../logger.ts';
import { Application } from '../models/Application.ts';
import { Appointment } from '../models/Appointment.ts';
import { FraudAlert } from '../models/FraudAlert.ts';
import { nextSequence } from '../models/Counter.ts';
import { OwnershipHistory } from '../models/OwnershipHistory.ts';
import { Transaction } from '../models/Transaction.ts';
import { Transfer } from '../models/Transfer.ts';
import { User } from '../models/User.ts';
import { Vehicle } from '../models/Vehicle.ts';
import type { FraudService } from '../fraud/service.ts';
import { notifyAdmins, notifyWallets } from '../modules/notifications/service.ts';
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

type HistoryKind = 'registered' | 'tax_paid' | 'transferred' | 'status_changed' | 'metadata_set';

/** Push a history entry once per (transaction, kind), so replays never duplicate it. */
const pushHistory = async (
  tokenId: number,
  entry: { kind: HistoryKind; from?: string; to?: string; detail?: string },
  event: ChainEvent,
  at: Date,
  extra: Record<string, unknown> = {},
) => {
  await Vehicle.updateOne(
    { tokenId, history: { $not: { $elemMatch: { txHash: event.transactionHash, kind: entry.kind } } } },
    {
      ...extra,
      $push: { history: { ...entry, txHash: event.transactionHash, blockNumber: Number(event.blockNumber), at } },
    },
  );
};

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
  const user = await User.findOne({ walletAddress: wallet.toLowerCase() }).select('createdAt role').lean();
  if (!user || user.role !== 'citizen') return 365; // staff and unknown wallets are not "new accounts"
  return Math.max(0, (at.getTime() - new Date(user.createdAt).getTime()) / DAY);
};

/** Turn one transaction into the numbers the fraud model scores. */
export const buildFeatures = async (info: TxInfo, at: Date): Promise<FraudFeatures> => {
  const actor = info.actor?.toLowerCase();
  const [events24, events7, transfers30, vehicle, accountAge, counterAge] = await Promise.all([
    actor ? Transaction.countDocuments({ parties: actor, at: { $gte: new Date(at.getTime() - DAY), $lte: at } }) : 0,
    actor ? Transaction.countDocuments({ parties: actor, at: { $gte: new Date(at.getTime() - 7 * DAY), $lte: at } }) : 0,
    info.tokenId ? Transaction.countDocuments({ tokenId: info.tokenId, kind: 'transfer_requested', at: { $gte: new Date(at.getTime() - 30 * DAY), $lte: at } }) : 0,
    info.tokenId ? Vehicle.findOne({ tokenId: info.tokenId }).select('registeredAt').lean() : null,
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
  const inserted = await Transaction.updateOne(
    { txHash: event.transactionHash, logIndex: event.logIndex },
    {
      $setOnInsert: {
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
      },
    },
    { upsert: true },
  );
  if (inserted.upsertedCount === 0) return; // this event was already processed

  if (features && ctx.fraud) {
    const history = (await Transaction.find({ features: { $exists: true }, at: { $lt: ctx.at } }).sort({ at: -1 }).limit(400).select('features').lean()).map((t) => t.features as Partial<FraudFeatures>);
    const result = await ctx.fraud.score(info.kind, features, history);
    await Transaction.updateOne({ txHash: event.transactionHash, logIndex: event.logIndex }, { fraudScore: result.score });
    if (result.flagged) {
      await FraudAlert.updateOne(
        { txHash: event.transactionHash, logIndex: event.logIndex },
        {
          $setOnInsert: {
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
          },
        },
        { upsert: true },
      );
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
      const app = await Application.findOne({ inspectionId });
      if (!app) {
        logger.warn({ inspectionId }, 'InspectionApproved for an unknown application');
        return;
      }
      if (lower(args.applicant) !== app.applicantWallet) {
        logger.error({ inspectionId }, 'On-chain approval names a different wallet than the applicant; ignoring');
        return;
      }
      if (app.status === 'registered') return;
      app.status = 'approved';
      app.plate = String(args.plate); // the contract's copy is authoritative
      app.approvalTxHash = event.transactionHash;
      app.approvedAt = ctx.at;
      app.set('rejectionReason', undefined);
      await app.save();
      await Appointment.updateOne({ application: app._id }, { status: 'completed' });
      // The inspector has checked the applicant's CNIC in person (ER diagram: User.isVerified).
      await User.updateOne({ walletAddress: app.applicantWallet }, { isVerified: true });
      await afterEvent(event, ctx, { kind: 'inspection_approved', plate: String(args.plate), actor: lower(args.applicant), to: lower(args.applicant), detail: app.applicationId });
      await notifyWallets([app.applicantWallet], {
        kind: 'inspection_approved',
        title: `${app.vehicle?.make ?? 'Your vehicle'} ${app.vehicle?.model ?? ''} passed inspection`.replace(/\s+/g, ' '),
        body: `Plate ${String(args.plate)} is reserved for you. Pay the registration fee to receive your certificate.`,
        link: `/applications/${app.applicationId}`,
        dedupeKey: `approved:${app.applicationId}`,
      });
      return;
    }

    case 'InspectionRevoked': {
      const app = await Application.findOne({ inspectionId: lower(args.inspectionId) });
      if (!app || app.status !== 'approved') return;
      app.status = 'rejected';
      app.rejectionReason ??= 'The inspector withdrew the approval.';
      app.set('plate', undefined);
      await app.save();
      await afterEvent(event, ctx, { kind: 'inspection_revoked', actor: app.applicantWallet, to: app.applicantWallet, detail: app.applicationId });
      return;
    }

    case 'VehicleRegistered': {
      const tokenId = num(args.tokenId);
      const inspectionId = lower(args.inspectionId);
      const owner = lower(args.owner);
      const app = await Application.findOne({ inspectionId });
      const ownerUser = await User.findOne({ walletAddress: owner }).select('fullName').lean();

      if (!(await Vehicle.exists({ tokenId }))) {
        const onChain = await ctx.chain.readVehicle(tokenId);
        await Vehicle.create({
          tokenId,
          inspectionId,
          application: app?._id,
          plate: String(args.plate),
          ownerWallet: owner,
          ownerName: ownerUser?.fullName,
          make: onChain.make,
          model: onChain.model,
          modelYear: onChain.modelYear,
          engineCC: onChain.engineCC,
          vehicleClass: onChain.vehicleClass,
          color: app?.vehicle?.color,
          fuelType: app?.vehicle?.fuelType,
          isVerified: true,
          status: 'Active',
          registeredYear: onChain.registeredYear,
          registeredAt: ctx.at,
          registrationTxHash: event.transactionHash,
          registrationFeeWei: String(args.feeWei),
          history: [{ kind: 'registered', to: owner, txHash: event.transactionHash, blockNumber: Number(event.blockNumber), at: ctx.at }],
        });
        ctx.onRegistered?.(tokenId);
      }

      await OwnershipHistory.updateOne(
        { tokenId, startTxHash: event.transactionHash },
        { $setOnInsert: { tokenId, plate: String(args.plate), ownerWallet: owner, owner: (await User.findOne({ walletAddress: owner }).select('_id').lean())?._id, ownerName: ownerUser?.fullName, startDate: ctx.at, startTxHash: event.transactionHash } },
        { upsert: true },
      );

      if (app && app.status !== 'registered') {
        app.status = 'registered';
        app.tokenId = tokenId;
        app.registrationTxHash = event.transactionHash;
        app.registeredAt = ctx.at;
        app.registrationYear = ctx.at.getUTCFullYear();
        await app.save();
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
      await Vehicle.updateOne(
        { tokenId, 'taxPayments.year': { $ne: year } },
        { $push: { taxPayments: { year, amountPkr: num(args.amountPkr), amountWei: String(args.amountWei), payer, txHash: event.transactionHash, paidAt: ctx.at } } },
      );
      await pushHistory(tokenId, { kind: 'tax_paid', detail: `Tax for ${year}`, from: payer }, event, ctx.at);
      const vehicle = await Vehicle.findOne({ tokenId }).select('plate').lean();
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
      const vehicle = await Vehicle.findOne({ tokenId }).select('plate').lean();
      if (!(await Transfer.exists({ requestTxHash: event.transactionHash }))) {
        const sequence = await nextSequence(`transfer-${ctx.at.getUTCFullYear()}`);
        await Transfer.create({
          transferId: `TRF-${ctx.at.getUTCFullYear()}-${String(sequence).padStart(5, '0')}`,
          tokenId,
          plate: vehicle?.plate ?? `#${tokenId}`,
          fromWallet: from,
          toWallet: to,
          state: 'requested',
          requestTxHash: event.transactionHash,
          requestedAt: ctx.at,
        });
      }
      await afterEvent(event, ctx, { kind: 'transfer_requested', tokenId, plate: vehicle?.plate, actor: from, counterparty: to, from, to });
      await notifyWallets([from], { kind: 'transfer_requested', title: `Transfer of ${vehicle?.plate ?? `#${tokenId}`} requested`, body: 'An officer will review it, then the buyer completes it.', link: '/transfers', dedupeKey: `trf-req-s:${event.transactionHash}` });
      await notifyWallets([to], { kind: 'transfer_requested', title: `${vehicle?.plate ?? 'A vehicle'} is being transferred to you`, body: 'You will be asked to pay the transfer fee once an officer approves it.', link: '/transfers', dedupeKey: `trf-req-b:${event.transactionHash}` });
      return;
    }

    case 'TransferApproved': {
      const tokenId = num(args.tokenId);
      const transfer = await Transfer.findOneAndUpdate({ tokenId, state: 'requested' }, { state: 'approved', approveTxHash: event.transactionHash }, { sort: { requestedAt: -1 }, new: true });
      const current = transfer ?? (await Transfer.findOne({ tokenId }).sort({ requestedAt: -1 }));
      await afterEvent(event, ctx, { kind: 'transfer_approved', tokenId, plate: current?.plate, from: current?.fromWallet, to: current?.toWallet });
      await notifyWallets([current?.toWallet], { kind: 'transfer_approved', title: `Transfer of ${current?.plate ?? `#${tokenId}`} approved`, body: 'Pay the transfer fee to complete it.', link: '/transfers', dedupeKey: `trf-appr-b:${event.transactionHash}` });
      await notifyWallets([current?.fromWallet], { kind: 'transfer_approved', title: `Transfer of ${current?.plate ?? `#${tokenId}`} approved`, body: 'Waiting for the buyer to complete it.', link: `/vehicles/${tokenId}`, dedupeKey: `trf-appr-s:${event.transactionHash}` });
      return;
    }

    case 'TransferCancelled': {
      const tokenId = num(args.tokenId);
      const transfer = await Transfer.findOneAndUpdate(
        { tokenId, state: { $in: ['requested', 'approved'] } },
        { state: 'cancelled', cancelTxHash: event.transactionHash, cancelledBy: lower(args.cancelledBy), settledAt: ctx.at },
        { sort: { requestedAt: -1 }, new: true },
      );
      await afterEvent(event, ctx, { kind: 'transfer_cancelled', tokenId, plate: transfer?.plate, actor: lower(args.cancelledBy), from: transfer?.fromWallet, to: transfer?.toWallet });
      await notifyWallets([transfer?.fromWallet, transfer?.toWallet], { kind: 'transfer_cancelled', title: `Transfer of ${transfer?.plate ?? `#${tokenId}`} was cancelled`, link: '/transfers', dedupeKey: `trf-cancel:${event.transactionHash}` });
      return;
    }

    case 'TransferCompleted': {
      const tokenId = num(args.tokenId);
      const from = lower(args.from);
      const to = lower(args.to);
      const fees = await ctx.chain.fees().catch(() => undefined);
      const transfer = await Transfer.findOneAndUpdate(
        { tokenId, state: 'approved' },
        { state: 'completed', completeTxHash: event.transactionHash, feeWei: String(args.feeWei), transferFeePkr: fees?.transferFeePkr, settledAt: ctx.at },
        { sort: { requestedAt: -1 }, new: true },
      );
      const buyer = await User.findOne({ walletAddress: to }).select('_id fullName').lean();
      await pushHistory(tokenId, { kind: 'transferred', from, to }, event, ctx.at, { $set: { ownerWallet: to, ownerName: buyer?.fullName } });
      // Close the seller's period of ownership and open the buyer's (ER diagram: OwnershipHistory).
      await OwnershipHistory.updateOne({ tokenId, endDate: { $exists: false }, ownerWallet: from }, { endDate: ctx.at, endTxHash: event.transactionHash });
      const vehicle = await Vehicle.findOne({ tokenId }).select('plate').lean();
      await OwnershipHistory.updateOne(
        { tokenId, startTxHash: event.transactionHash },
        { $setOnInsert: { tokenId, plate: vehicle?.plate ?? transfer?.plate ?? `#${tokenId}`, ownerWallet: to, owner: buyer?._id, ownerName: buyer?.fullName, startDate: ctx.at, startTxHash: event.transactionHash } },
        { upsert: true },
      );
      await afterEvent(event, ctx, { kind: 'transfer_completed', tokenId, plate: vehicle?.plate, actor: to, counterparty: from, from, to, amountWei: String(args.feeWei), amountPkr: fees?.transferFeePkr });
      await notifyWallets([from, to], { kind: 'transfer_completed', title: `Ownership of ${vehicle?.plate ?? `#${tokenId}`} has changed`, body: 'The transfer is complete and recorded on the blockchain.', link: `/vehicles/${tokenId}`, dedupeKey: `trf-done:${event.transactionHash}` });
      return;
    }

    case 'VehicleStatusChanged': {
      const tokenId = num(args.tokenId);
      const status = VEHICLE_STATUSES[num(args.status)] ?? 'Active';
      const reason = String(args.reason ?? '');
      await pushHistory(tokenId, { kind: 'status_changed', detail: `${status}${reason ? `: ${reason}` : ''}` }, event, ctx.at, { $set: { status, statusReason: reason || undefined } });
      const vehicle = await Vehicle.findOne({ tokenId }).select('plate ownerWallet').lean();
      await afterEvent(event, ctx, { kind: 'vehicle_status', tokenId, plate: vehicle?.plate, to: vehicle?.ownerWallet, detail: `${status}${reason ? `: ${reason}` : ''}` });
      await notifyWallets([vehicle?.ownerWallet], { kind: 'vehicle_status', title: `${vehicle?.plate ?? `#${tokenId}`} is now ${status.toLowerCase()}`, body: reason || undefined, link: `/vehicles/${tokenId}`, dedupeKey: `status:${event.transactionHash}` });
      return;
    }

    case 'MetadataUpdate': {
      const tokenId = num(args._tokenId);
      const uri = await ctx.chain.tokenURI(tokenId).catch(() => undefined);
      await pushHistory(tokenId, { kind: 'metadata_set', detail: uri }, event, ctx.at, uri ? { $set: { metadataUri: uri } } : {});
      return;
    }

    default:
      // Role changes, ERC-721 Transfer events, fee updates, etc. need no database change.
      return;
  }
};
