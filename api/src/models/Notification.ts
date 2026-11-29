import { Schema, model, Types, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { NOTIFICATION_KINDS } from '@taxtron/shared';

/** In-app notifications (tax deadlines, ownership updates, fraud alerts for admins). */
const notificationSchema = new Schema(
  {
    user: { type: Types.ObjectId, ref: 'User', required: true, index: true },
    kind: { type: String, enum: NOTIFICATION_KINDS, required: true },
    title: { type: String, required: true, maxlength: 140 },
    body: { type: String, maxlength: 400 },
    /** App path the notification leads to, e.g. /vehicles/3 */
    link: { type: String },
    read: { type: Boolean, default: false, index: true },
    /** Stops the same notification being created twice (event replays, repeated reminder runs). */
    dedupeKey: { type: String },
  },
  { timestamps: true },
);
notificationSchema.index({ user: 1, dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } });

export type NotificationFields = InferSchemaType<typeof notificationSchema>;
export type NotificationDoc = HydratedDocument<NotificationFields>;
export const Notification = model('Notification', notificationSchema);
