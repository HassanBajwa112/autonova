import { sql } from '../db/client.ts';

export interface OwnershipPeriod {
  id: string;
  tokenId: number;
  plate: string;
  ownerWallet: string;
  ownerName: string | null;
  startDate: Date;
  endDate: Date | null;
}

/** Open a period of ownership. A replay of the same start transaction changes nothing. */
export const openOwnership = async (input: { tokenId: number; plate: string; ownerWallet: string; ownerId?: string; ownerName?: string; startDate: Date; startTxHash: string }) => {
  await sql`
    insert into ownership_history ${sql({ ...input, ownerWallet: input.ownerWallet.toLowerCase() }, 'tokenId', 'plate', 'ownerWallet', 'ownerId', 'ownerName', 'startDate', 'startTxHash')}
    on conflict (token_id, start_tx_hash) do nothing`;
};

/** Close the current period of this owner. */
export const closeOwnership = async (tokenId: number, ownerWallet: string, endDate: Date, endTxHash: string) => {
  await sql`
    update ownership_history set end_date = ${endDate}, end_tx_hash = ${endTxHash}
    where token_id = ${tokenId} and owner_wallet = ${ownerWallet.toLowerCase()} and end_date is null`;
};

export const listOwnership = async (tokenId: number): Promise<OwnershipPeriod[]> =>
  sql<OwnershipPeriod[]>`
    select id, token_id, plate, owner_wallet, owner_name, start_date, end_date from ownership_history
    where token_id = ${tokenId} order by start_date desc`;
