import { Schema, model, type InferSchemaType } from 'mongoose';
import { FUEL_TYPES, VEHICLE_CLASSES } from '@taxtron/shared';

/**
 * Manufacturer/import records keyed by chassis number. Citizens use these to auto-fill the
 * registration form; inspectors still verify the physical vehicle.
 */
const catalogVehicleSchema = new Schema(
  {
    chassisNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
    engineNumber: { type: String, required: true, uppercase: true, trim: true },
    make: { type: String, required: true, trim: true },
    model: { type: String, required: true, trim: true },
    variant: { type: String, trim: true },
    modelYear: { type: Number, required: true },
    engineCC: { type: Number, required: true, min: 1 },
    fuelType: { type: String, enum: FUEL_TYPES, default: 'Petrol' },
    color: { type: String, trim: true },
    bodyType: { type: String, trim: true },
    /** ER diagram: VehicleDatabase.basePrice (PKR) and taxRate (%), informational reference data. */
    basePrice: { type: Number, min: 0 },
    taxRate: { type: Number, min: 0, max: 100 },
    vehicleClass: { type: String, enum: VEHICLE_CLASSES, required: true },
  },
  { timestamps: true },
);

export type CatalogVehicleFields = InferSchemaType<typeof catalogVehicleSchema>;
export const CatalogVehicle = model('CatalogVehicle', catalogVehicleSchema);
