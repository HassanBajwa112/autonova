import { Schema, model } from 'mongoose';

/** Single-use wallet sign-in nonces. MongoDB deletes them automatically after 10 minutes. */
const nonceSchema = new Schema({
  address: { type: String, required: true, lowercase: true, index: true },
  nonce: { type: String, required: true, unique: true },
  issuedAt: { type: String, required: true },
  createdAt: { type: Date, default: Date.now, expires: 600 },
});

export const Nonce = model('Nonce', nonceSchema);
