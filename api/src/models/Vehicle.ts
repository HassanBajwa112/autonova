import { Schema, model, Types, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { VEHICLE_CLASSES, VEHICLE_STATUSES } from '@taxtron/shared';

/**
 * Read model of an on-chain vehicle certificate. Written only by the chain indexer, so it always
 * mirrors the contract: nothing a browser sends can mark a vehicle as registered or paid.
 */
const vehicleSchema = new Schema(
  {
    tokenId: { type: Number, required: true, unique: true },
    inspectionId: { type: String, required: true, lowercase: true },
    application: { type: Types.ObjectId, ref: 'Application' },
    plate: { type: String, required: true, unique: true },
    ownerWallet: { type: String, required: true, lowercase: true, index: true },
    make: { type: String, required: true },
    model: { type: String, required: true },
    modelYear: { type: Number, required: true },
    engineCC: { type: Number, required: true },
    vehicleClass: { type: String, enum: VEHICLE_CLASSES, required: true },
    /** ER diagram: Vehicle.isVerified. True once an inspector approved it on-chain. */
    isVerified: { type: Boolean, default: true },
    /** ER diagram: Vehicle.ownerName. Private (off-chain), shown only to the owner and staff. */
    ownerName: { type: String },
    color: { type: String },
    fuelType: { type: String },
    /** Set by an admin when a suspended vehicle's off-chain record is retired. The chain record stays. */
    archived: { type: Boolean, default: false, index: true },
    status: { type: String, enum: VEHICLE_STATUSES, default: 'Active' },
    statusReason: { type: String },
    registeredYear: { type: Number, required: true },
    registeredAt: { type: Date, required: true },
    registrationTxHash: { type: String, required: true },
    registrationFeeWei: { type: String, required: true },
    metadataUri: { type: String },
    taxPayments: [
      {
        _id: false,
        year: { type: Number, required: true },
        amountPkr: { type: Number, required: true },
        amountWei: { type: String, required: true },
        payer: { type: String, lowercase: true },
        txHash: { type: String, required: true },
        paidAt: { type: Date, required: true },
      },
    ],
    history: [
      {
        _id: false,
        kind: {
          type: String,
          enum: ['registered', 'tax_paid', 'transferred', 'status_changed', 'metadata_set'],
          required: true,
        },
        from: { type: String, lowercase: true },
        to: { type: String, lowercase: true },
        detail: { type: String },
        txHash: { type: String, required: true },
        blockNumber: { type: Number, required: true },
        at: { type: Date, required: true },
      },
    ],
  },
  { timestamps: true },
);

export type VehicleFields = InferSchemaType<typeof vehicleSchema>;
export type VehicleDoc = HydratedDocument<VehicleFields>;
export const Vehicle = model('Vehicle', vehicleSchema);
