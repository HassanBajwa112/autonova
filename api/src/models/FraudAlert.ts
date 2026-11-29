import { Schema, model, Types, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { FRAUD_ALERT_STATUSES, FRAUD_LEVELS, TRANSACTION_KINDS } from '@taxtron/shared';

/** A transaction the fraud model flagged, waiting for (or past) admin review. */
const fraudAlertSchema = new Schema(
  {
    kind: { type: String, enum: TRANSACTION_KINDS, required: true },
    txHash: { type: String, required: true },
    logIndex: { type: Number, required: true },
    tokenId: { type: Number, index: true },
    plate: { type: String },
    subjectWallet: { type: String, lowercase: true, index: true },
    score: { type: Number, required: true },
    level: { type: String, enum: FRAUD_LEVELS, required: true },
    reasons: { type: [String], default: [] },
    engine: { type: String, enum: ['isolation-forest', 'rules'], required: true },
    features: { type: Schema.Types.Mixed },
    status: { type: String, enum: FRAUD_ALERT_STATUSES, default: 'open', index: true },
    reviewedBy: { type: Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    reviewNote: { type: String, maxlength: 1000 },
    at: { type: Date, required: true },
  },
  { timestamps: true },
);
fraudAlertSchema.index({ txHash: 1, logIndex: 1 }, { unique: true });

export type FraudAlertFields = InferSchemaType<typeof fraudAlertSchema>;
export type FraudAlertDoc = HydratedDocument<FraudAlertFields>;
export const FraudAlert = model('FraudAlert', fraudAlertSchema);
