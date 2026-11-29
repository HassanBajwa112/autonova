import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { TRANSACTION_KINDS } from '@taxtron/shared';

/**
 * One row per on-chain event, for the admin's blockchain monitor (SRS: "Admin can monitor all
 * transactions on the blockchain") and the user's history (SRS: "view transaction history (tax
 * and ownership)"). Written only by the chain indexer.
 */
const transactionSchema = new Schema(
  {
    kind: { type: String, enum: TRANSACTION_KINDS, required: true, index: true },
    txHash: { type: String, required: true },
    logIndex: { type: Number, required: true },
    blockNumber: { type: Number, required: true, index: true },
    at: { type: Date, required: true, index: true },
    tokenId: { type: Number, index: true },
    plate: { type: String },
    fromWallet: { type: String, lowercase: true },
    toWallet: { type: String, lowercase: true },
    /** Every wallet involved, so "my history" is one indexed lookup. */
    parties: { type: [String], index: true },
    amountPkr: { type: Number },
    amountWei: { type: String },
    year: { type: Number },
    detail: { type: String },
    /** The inputs the fraud model scored, kept so the model can learn from past activity. */
    features: { type: Schema.Types.Mixed },
    fraudScore: { type: Number },
  },
  { timestamps: true },
);
transactionSchema.index({ txHash: 1, logIndex: 1 }, { unique: true });

export type TransactionFields = InferSchemaType<typeof transactionSchema>;
export type TransactionDoc = HydratedDocument<TransactionFields>;
export const Transaction = model('Transaction', transactionSchema);
