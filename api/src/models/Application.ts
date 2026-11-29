import { Schema, model, Types, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { APPLICATION_STATUSES, FUEL_TYPES, VEHICLE_CLASSES } from '@taxtron/shared';

/**
 * A citizen's request to register a vehicle. It moves:
 *   submitted -> approved   (indexer sees InspectionApproved, signed by the inspector's wallet)
 *   submitted -> rejected   (inspector rejects off-chain, or revokes on-chain)
 *   approved  -> registered (indexer sees VehicleRegistered after the citizen pays)
 * Only the indexer moves an application to `approved` or `registered`.
 */
const applicationSchema = new Schema(
  {
    applicationId: { type: String, required: true, unique: true },
    /** keccak256(applicationId): the ID the contract knows this application by. */
    inspectionId: { type: String, required: true, unique: true, lowercase: true },
    applicant: { type: Types.ObjectId, ref: 'User', required: true, index: true },
    applicantWallet: { type: String, required: true, lowercase: true },
    vehicle: {
      make: { type: String, required: true },
      model: { type: String, required: true },
      variant: { type: String },
      modelYear: { type: Number, required: true },
      engineCC: { type: Number, required: true },
      fuelType: { type: String, enum: FUEL_TYPES, required: true },
      color: { type: String, required: true },
      vehicleClass: { type: String, enum: VEHICLE_CLASSES, required: true },
      chassisNumber: { type: String, required: true, uppercase: true },
      engineNumber: { type: String, required: true, uppercase: true },
    },
    source: { type: String, enum: ['catalog', 'manual'], required: true },
    appointment: {
      date: { type: String, required: true },
      time: { type: String, required: true },
    },
    status: { type: String, enum: APPLICATION_STATUSES, default: 'submitted', index: true },
    /** Plate reserved when an inspector prepares the approval; confirmed on-chain. */
    plate: { type: String, uppercase: true, sparse: true, unique: true },
    /** ER diagram: Inspection.totalFee, the registration fee in PKR when the application was made. */
    totalFeePkr: { type: Number },
    registrationYear: { type: Number },
    inspectorNotes: { type: String, maxlength: 1000 },
    rejectionReason: { type: String, maxlength: 1000 },
    reviewedBy: { type: Types.ObjectId, ref: 'User' },
    approvalTxHash: { type: String },
    approvedAt: { type: Date },
    tokenId: { type: Number },
    registrationTxHash: { type: String },
    registeredAt: { type: Date },
  },
  { timestamps: true },
);
applicationSchema.index({ 'vehicle.chassisNumber': 1 });

export type ApplicationFields = InferSchemaType<typeof applicationSchema>;
export type ApplicationDoc = HydratedDocument<ApplicationFields>;
export const Application = model('Application', applicationSchema);
