import { Schema, model, Types, type InferSchemaType, type HydratedDocument } from 'mongoose';

/**
 * ER diagram: OwnershipHistory (vehicleId, ownerId, startDate, endDate). One row per period of
 * ownership. `endDate` is empty for the current owner. Written only by the chain indexer.
 */
const ownershipHistorySchema = new Schema(
  {
    tokenId: { type: Number, required: true, index: true },
    plate: { type: String, required: true },
    ownerWallet: { type: String, required: true, lowercase: true, index: true },
    owner: { type: Types.ObjectId, ref: 'User' },
    ownerName: { type: String },
    startDate: { type: Date, required: true },
    endDate: { type: Date },
    startTxHash: { type: String, required: true },
    endTxHash: { type: String },
  },
  { timestamps: true },
);
ownershipHistorySchema.index({ tokenId: 1, startTxHash: 1 }, { unique: true });

export type OwnershipHistoryFields = InferSchemaType<typeof ownershipHistorySchema>;
export type OwnershipHistoryDoc = HydratedDocument<OwnershipHistoryFields>;
export const OwnershipHistory = model('OwnershipHistory', ownershipHistorySchema);
