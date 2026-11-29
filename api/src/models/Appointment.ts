import { Schema, model, Types } from 'mongoose';

/**
 * A booked inspection slot. Free slots are computed, not stored, so there is nothing to clean up.
 * The unique index makes double-booking impossible even under concurrent requests.
 */
const appointmentSchema = new Schema(
  {
    date: { type: String, required: true }, // YYYY-MM-DD, Pakistan time
    time: { type: String, required: true }, // HH:MM
    /** ER diagram: Appointment.status. */
    status: { type: String, enum: ['booked', 'completed', 'cancelled'], default: 'booked' },
    bookedBy: { type: Types.ObjectId, ref: 'User', required: true },
    application: { type: Types.ObjectId, ref: 'Application' },
  },
  { timestamps: true },
);
appointmentSchema.index({ date: 1, time: 1 }, { unique: true });

export const Appointment = model('Appointment', appointmentSchema);
