import { Schema, model } from 'mongoose';
import { logger } from '../logger.ts';
import { Application } from '../models/Application.ts';
import { Appointment } from '../models/Appointment.ts';
import { IndexerState } from '../models/IndexerState.ts';
import { Transfer } from '../models/Transfer.ts';
import { Vehicle } from '../models/Vehicle.ts';

const chainMetaSchema = new Schema({ _id: { type: String, required: true }, fingerprint: { type: String, required: true } }, { timestamps: true });
export const ChainMeta = model('ChainMeta', chainMetaSchema);

/**
 * Make sure the database describes the chain it is connected to.
 *
 * A local chain can be wiped and the contract redeployed at the *same* address (deployments are
 * deterministic). Without this check the indexer would resume from an old block number and the
 * database would keep vehicles that no longer exist. The fingerprint includes the genesis block
 * hash, which is different for every fresh chain.
 *
 * Returns true when chain-derived data was cleared.
 */
export const reconcileChain = async (fingerprint: string): Promise<boolean> => {
  const meta = await ChainMeta.findById('current').lean();
  if (meta && meta.fingerprint === fingerprint) return false;

  let cleared = false;
  if (meta) {
    logger.warn({ previous: meta.fingerprint, current: fingerprint }, 'The chain was reset: clearing records that came from the old chain');
    await Promise.all([
      Vehicle.deleteMany({}),
      Transfer.deleteMany({}),
      IndexerState.deleteMany({}),
      // Applications and bookings refer to approvals on the old chain; citizens re-apply.
      Application.deleteMany({}),
      Appointment.deleteMany({}),
    ]);
    cleared = true;
  }
  await ChainMeta.updateOne({ _id: 'current' }, { fingerprint }, { upsert: true });
  return cleared;
};
