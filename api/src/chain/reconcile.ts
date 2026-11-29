import { logger } from '../logger.ts';
import { deleteAllApplications } from '../repos/applications.ts';
import { deleteAllAppointments } from '../repos/appointments.ts';
import { clearIndexerState, getChainFingerprint, setChainFingerprint } from '../repos/chain.ts';
import { deleteAllTransfers } from '../repos/transfers.ts';
import { deleteAllVehicles } from '../repos/vehicles.ts';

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
  const previous = await getChainFingerprint();
  if (previous === fingerprint) return false;

  let cleared = false;
  if (previous) {
    logger.warn({ previous, current: fingerprint }, 'The chain was reset: clearing records that came from the old chain');
    // Appointments first: they point at applications, which point at nothing the chain still knows.
    await deleteAllAppointments();
    await deleteAllVehicles();
    await deleteAllTransfers();
    await clearIndexerState();
    // Applications and bookings refer to approvals on the old chain; citizens re-apply.
    await deleteAllApplications();
    cleared = true;
  }
  await setChainFingerprint(fingerprint);
  return cleared;
};
