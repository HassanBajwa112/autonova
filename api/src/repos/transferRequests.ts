import { sql, fields } from '../db/client.ts';

export type TransferRequestStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled';

/** A buyer's request to take over a vehicle, with the vehicle and both people it concerns. */
export interface TransferRequest {
  id: string;
  tokenId: number;
  status: TransferRequestStatus;
  message: string | null;
  decisionNote: string | null;
  decidedAt: Date | null;
  createdAt: Date;
  buyerId: string;
  buyerWallet: string;
  buyerName: string;
  buyerCnic: string;
  ownerWallet: string;
  ownerName: string | null;
  plate: string;
  make: string;
  model: string;
  modelYear: number;
  chassisNumber: string | null;
}

const SELECT = () => sql`
  select r.id, r.token_id, r.status, r.message, r.decision_note, r.decided_at, r.created_at,
         r.buyer_id, r.buyer_wallet, b.full_name as buyer_name, b.cnic as buyer_cnic,
         r.owner_wallet, o.full_name as owner_name,
         v.plate, v.make, v.model, v.model_year, v.chassis_number
  from transfer_requests r
  join vehicles v on v.token_id = r.token_id
  join users b on b.id = r.buyer_id
  left join users o on o.wallet_address = r.owner_wallet`;

export const createTransferRequest = async (input: { tokenId: number; buyerId: string; buyerWallet: string; ownerWallet: string; message?: string }): Promise<TransferRequest> => {
  const [created] = await sql<{ id: string }[]>`
    insert into transfer_requests ${fields({ ...input, buyerWallet: input.buyerWallet.toLowerCase(), ownerWallet: input.ownerWallet.toLowerCase() })} returning id`;
  return (await findTransferRequest(created!.id))!;
};

export const findTransferRequest = async (id: string): Promise<TransferRequest | undefined> => {
  const [row] = await sql<TransferRequest[]>`${SELECT()} where r.id = ${id}`;
  return row;
};

/** Requests for vehicles this wallet owns: open ones first, then recent decisions. */
export const listIncomingRequests = async (ownerWallet: string): Promise<TransferRequest[]> =>
  sql<TransferRequest[]>`
    ${SELECT()} where r.owner_wallet = ${ownerWallet.toLowerCase()}
    order by (r.status = 'pending') desc, r.created_at desc limit 50`;

/** Requests this person made as a buyer. */
export const listOutgoingRequests = async (buyerId: string): Promise<TransferRequest[]> =>
  sql<TransferRequest[]>`${SELECT()} where r.buyer_id = ${buyerId} order by (r.status = 'pending') desc, r.created_at desc limit 50`;

export const findOpenRequest = async (tokenId: number, buyerId: string): Promise<TransferRequest | undefined> => {
  const [row] = await sql<TransferRequest[]>`${SELECT()} where r.token_id = ${tokenId} and r.buyer_id = ${buyerId} and r.status = 'pending'`;
  return row;
};

export const decideRequest = async (id: string, status: 'rejected' | 'cancelled', note?: string): Promise<boolean> => {
  const result = await sql`
    update transfer_requests set status = ${status}, decision_note = ${note ?? null}, decided_at = now()
    where id = ${id} and status = 'pending'`;
  return result.count > 0;
};

/**
 * The owner's `requestTransfer` was seen on-chain: the matching open request is accepted. Returns the
 * requests that changed, so the buyers can be told.
 */
export const acceptRequestsFor = async (tokenId: number, buyerWallet: string): Promise<{ id: string; buyerId: string }[]> =>
  sql<{ id: string; buyerId: string }[]>`
    update transfer_requests set status = 'accepted', decided_at = now()
    where token_id = ${tokenId} and buyer_wallet = ${buyerWallet.toLowerCase()} and status = 'pending'
    returning id, buyer_id`;

/** Ownership changed hands: anyone else's open request for this vehicle no longer applies. */
export const cancelOpenRequestsFor = async (tokenId: number) => {
  await sql`update transfer_requests set status = 'cancelled', decision_note = 'The vehicle was sold to someone else.', decided_at = now() where token_id = ${tokenId} and status = 'pending'`;
};

export const countIncomingPending = async (ownerWallet: string): Promise<number> => {
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from transfer_requests where owner_wallet = ${ownerWallet.toLowerCase()} and status = 'pending'`;
  return row!.n;
};
