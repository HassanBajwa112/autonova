import { Schema, model } from 'mongoose';

/** Where the chain indexer got to, per contract address, so restarts resume instead of replaying. */
const indexerStateSchema = new Schema(
  {
    _id: { type: String, required: true }, // `${chainId}:${contractAddress}`
    lastBlock: { type: Number, required: true },
  },
  { timestamps: true },
);

export const IndexerState = model('IndexerState', indexerStateSchema);
