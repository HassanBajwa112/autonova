import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { TRANSFER_STATES } from '@taxtron/shared';

/** Read model of on-chain ownership transfers, written only by the chain indexer. */
const transferSchema = new Schema(
  {
    /** ER diagram: OwnershipTransfer.transferId, a readable reference such as TRF-2026-00001. */
    transferId: { type: String, unique: true, sparse: true },
    tokenId: { type: Number, required: true, index: true },
    plate: { type: String, required: true },
    fromWallet: { type: String, required: true, lowercase: true, index: true },
    toWallet: { type: String, required: true, lowercase: true, index: true },
    state: { type: String, enum: TRANSFER_STATES, required: true, index: true },
    requestTxHash: { type: String, required: true },
    approveTxHash: { type: String },
    completeTxHash: { type: String },
    cancelTxHash: { type: String },
    cancelledBy: { type: String, lowercase: true },
    feeWei: { type: String },
    transferFeePkr: { type: Number },
    requestedAt: { type: Date, required: true },
    settledAt: { type: Date },
  },
  { timestamps: true },
);

export type TransferFields = InferSchemaType<typeof transferSchema>;
export type TransferDoc = HydratedDocument<TransferFields>;
export const Transfer = model('Transfer', transferSchema);
