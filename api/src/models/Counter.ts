import { Schema, model } from 'mongoose';

/** Atomic sequences (application numbers, plate series). */
const counterSchema = new Schema({
  _id: { type: String, required: true },
  value: { type: Number, required: true, default: 0 },
});

export const Counter = model('Counter', counterSchema);

export const nextSequence = async (name: string): Promise<number> => {
  const doc = await Counter.findOneAndUpdate(
    { _id: name },
    { $inc: { value: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();
  return doc.value;
};
