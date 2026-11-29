import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { USER_ROLES } from '@taxtron/shared';

const userSchema = new Schema(
  {
    fullName: { type: String, required: true, trim: true, maxlength: 100 },
    fatherName: { type: String, trim: true, maxlength: 100 },
    cnic: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, trim: true },
    /** Lower-case wallet address. Citizens sign in by proving they control it. */
    walletAddress: { type: String, required: true, unique: true, lowercase: true },
    role: { type: String, enum: USER_ROLES, default: 'citizen', required: true },
    /** Staff only: citizens sign in with their wallet and have no password. */
    passwordHash: { type: String, select: false },
    /** ER diagram: User.isVerified. Set once an inspector has checked the person's CNIC in person. */
    isVerified: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date },
  },
  { timestamps: true },
);

export type UserFields = InferSchemaType<typeof userSchema>;
export type UserDoc = HydratedDocument<UserFields>;
export const User = model('User', userSchema);

/** The shape returned to the user about themselves. Never includes the password hash. */
export const toSelf = (user: UserDoc) => ({
  id: user.id as string,
  fullName: user.fullName,
  fatherName: user.fatherName ?? null,
  cnic: user.cnic,
  email: user.email,
  phone: user.phone ?? null,
  walletAddress: user.walletAddress,
  role: user.role,
  isVerified: user.isVerified,
  createdAt: user.createdAt,
});
