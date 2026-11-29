import type { VehicleClass, VehicleStatus } from '@taxtron/shared';
import { sql, likePattern, fields } from '../db/client.ts';

export interface TaxPayment {
  year: number;
  amountPkr: number;
  amountWei: string;
  payer: string | null;
  txHash: string;
  paidAt: Date;
}

export type HistoryKind = 'registered' | 'tax_paid' | 'transferred' | 'status_changed' | 'metadata_set';

export interface HistoryEntry {
  kind: HistoryKind;
  from: string | null;
  to: string | null;
  detail: string | null;
  txHash: string;
  blockNumber: number;
  at: Date;
}

/** Read model of an on-chain vehicle certificate. Written only by the chain indexer. */
export interface Vehicle {
  id: string;
  tokenId: number;
  inspectionId: string;
  applicationId: string | null;
  plate: string;
  ownerWallet: string;
  make: string;
  model: string;
  modelYear: number;
  engineCC: number;
  vehicleClass: VehicleClass;
  isVerified: boolean;
  ownerName: string | null;
  /** Private to AutoNova: the contract stores only a hash. Null for vehicles registered without an application. */
  chassisNumber: string | null;
  color: string | null;
  fuelType: string | null;
  archived: boolean;
  status: VehicleStatus;
  statusReason: string | null;
  registeredYear: number;
  registeredAt: Date;
  registrationTxHash: string;
  registrationFeeWei: string;
  metadataUri: string | null;
  createdAt: Date;
  taxPayments: TaxPayment[];
  /** Only loaded when asked for (`withHistory`). */
  history: HistoryEntry[];
}

type Row = Omit<Vehicle, 'engineCC' | 'taxPayments' | 'history'> & {
  engineCc: number;
  taxPayments: (Omit<TaxPayment, 'paidAt'> & { paidAt: string })[];
  history?: (Omit<HistoryEntry, 'at'> & { at: string })[];
};

const toVehicle = ({ engineCc, taxPayments, history, ...rest }: Row): Vehicle => ({
  ...rest,
  engineCC: engineCc,
  taxPayments: taxPayments.map((p) => ({ ...p, paidAt: new Date(p.paidAt) })),
  history: (history ?? []).map((h) => ({ ...h, at: new Date(h.at) })),
});

/** A vehicle with its tax payments (and optionally its history) folded in as JSON. */
const SELECT = (withHistory = false) => sql`
  select v.id, v.token_id, v.inspection_id, v.application_id, v.plate, v.owner_wallet, v.make, v.model, v.model_year, v.engine_cc,
         v.vehicle_class, v.is_verified, v.owner_name, v.chassis_number, v.color, v.fuel_type, v.archived, v.status, v.status_reason,
         v.registered_year, v.registered_at, v.registration_tx_hash, v.registration_fee_wei, v.metadata_uri, v.created_at,
         coalesce((select json_agg(json_build_object('year', p.year, 'amountPkr', p.amount_pkr, 'amountWei', p.amount_wei,
                                                     'payer', p.payer, 'txHash', p.tx_hash, 'paidAt', p.paid_at) order by p.year)
                   from vehicle_tax_payments p where p.vehicle_id = v.id), '[]'::json) as tax_payments
         ${
           withHistory
             ? sql`, coalesce((select json_agg(json_build_object('kind', h.kind, 'from', h.from_wallet, 'to', h.to_wallet, 'detail', h.detail,
                                                                  'txHash', h.tx_hash, 'blockNumber', h.block_number, 'at', h.at) order by h.at, h.id)
                                from vehicle_history h where h.vehicle_id = v.id), '[]'::json) as history`
             : sql``
         }
  from vehicles v`;

export const findVehicle = async (tokenId: number, opts: { withHistory?: boolean } = {}): Promise<Vehicle | undefined> => {
  const [row] = await sql<Row[]>`${SELECT(opts.withHistory)} where v.token_id = ${tokenId}`;
  return row && toVehicle(row);
};

export const findVehicleByPlate = async (plate: string): Promise<Vehicle | undefined> => {
  const [row] = await sql<Row[]>`${SELECT()} where v.plate = ${plate}`;
  return row && toVehicle(row);
};

export const findVehicleByChassis = async (chassisNumber: string): Promise<Vehicle | undefined> => {
  const [row] = await sql<Row[]>`${SELECT()} where v.chassis_number = ${chassisNumber} and not v.archived order by v.registered_at desc limit 1`;
  return row && toVehicle(row);
};

export const vehicleExists = async (tokenId: number): Promise<boolean> => {
  const [row] = await sql<{ present: boolean }[]>`select exists (select 1 from vehicles where token_id = ${tokenId}) as present`;
  return row!.present;
};

export const listVehiclesOwnedBy = async (wallet: string): Promise<Vehicle[]> =>
  (await sql<Row[]>`${SELECT()} where v.owner_wallet = ${wallet.toLowerCase()} and not v.archived order by v.registered_at desc`).map(toVehicle);

export const searchVehicles = async (opts: { platePrefix?: string; limit?: number }): Promise<Vehicle[]> =>
  (
    await sql<Row[]>`
      ${SELECT()} where not v.archived
      ${opts.platePrefix ? sql`and v.plate like ${likePattern(opts.platePrefix, 'prefix')}` : sql``}
      order by v.registered_at desc limit ${opts.limit ?? 200}`
  ).map(toVehicle);

/** Active, non-retired vehicles registered in or before `year`, for compliance reports and reminders. */
export const listActiveVehicles = async (opts: { registeredBy?: number } = {}): Promise<Vehicle[]> =>
  (
    await sql<Row[]>`
      ${SELECT()} where v.status = 'Active' and not v.archived
      ${opts.registeredBy !== undefined ? sql`and v.registered_year <= ${opts.registeredBy}` : sql``}
      order by v.plate`
  ).map(toVehicle);

export const countVehicles = async (): Promise<number> => {
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from vehicles`;
  return row!.n;
};

export const countActiveVehicles = async (): Promise<number> => {
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from vehicles where status = 'Active' and not archived`;
  return row!.n;
};

export interface NewVehicle {
  tokenId: number;
  inspectionId: string;
  applicationId?: string;
  plate: string;
  ownerWallet: string;
  ownerName?: string;
  chassisNumber?: string;
  make: string;
  model: string;
  modelYear: number;
  engineCC: number;
  vehicleClass: VehicleClass;
  color?: string;
  fuelType?: string;
  registeredYear: number;
  registeredAt: Date;
  registrationTxHash: string;
  registrationFeeWei: string;
  blockNumber: number;
}

/**
 * Insert the vehicle and its first history entry in one statement (so both exist or neither does) without
 * a transaction: the hosted database pooler runs one query at a time per connection, and postgres.js
 * transactions cannot run in that mode. Replaying the same registration changes nothing.
 */
export const createVehicle = async (input: NewVehicle) => {
  const { blockNumber, engineCC, ...rest } = input;
  const row = { ...rest, engineCc: engineCC, inspectionId: input.inspectionId.toLowerCase(), ownerWallet: input.ownerWallet.toLowerCase() };
  await sql`
    with created as (
      insert into vehicles ${fields(row)}
      on conflict (token_id) do nothing
      returning id
    )
    insert into vehicle_history (vehicle_id, kind, to_wallet, tx_hash, block_number, at)
    select id, 'registered', ${input.ownerWallet.toLowerCase()}, ${input.registrationTxHash}, ${blockNumber}, ${input.registeredAt}::timestamptz from created`;
};

export type VehiclePatch = Partial<{
  color: string;
  fuelType: string;
  archived: boolean;
  status: VehicleStatus;
  statusReason: string | undefined;
  ownerWallet: string;
  ownerName: string | undefined;
  metadataUri: string;
}>;

/** Change some fields. A key set to `undefined` is cleared. */
export const updateVehicle = async (tokenId: number, patch: VehiclePatch) => {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  await sql`update vehicles set ${fields(patch, ...keys)} where token_id = ${tokenId}`;
};

/** Record a tax payment once per year, so replaying the event is harmless. */
export const addTaxPayment = async (tokenId: number, payment: TaxPayment) => {
  await sql`
    insert into vehicle_tax_payments (vehicle_id, year, amount_pkr, amount_wei, payer, tx_hash, paid_at)
    select id, ${payment.year}, ${payment.amountPkr}, ${payment.amountWei}, ${payment.payer}, ${payment.txHash}, ${payment.paidAt}
    from vehicles where token_id = ${tokenId}
    on conflict (vehicle_id, year) do nothing`;
};

/**
 * Add a history entry once per (transaction, kind), so replays never duplicate it. Returns true
 * when the entry is new, so callers apply the matching vehicle change only once as well.
 */
export const addHistory = async (tokenId: number, entry: { kind: HistoryKind; from?: string; to?: string; detail?: string; txHash: string; blockNumber: number; at: Date }): Promise<boolean> => {
  const rows = await sql`
    insert into vehicle_history (vehicle_id, kind, from_wallet, to_wallet, detail, tx_hash, block_number, at)
    select id, ${entry.kind}, ${entry.from ?? null}, ${entry.to ?? null}, ${entry.detail ?? null}, ${entry.txHash}, ${entry.blockNumber}, ${entry.at}
    from vehicles where token_id = ${tokenId}
    on conflict (vehicle_id, tx_hash, kind) do nothing
    returning vehicle_id`;
  return rows.length > 0;
};

export const deleteAllVehicles = async () => {
  await sql`delete from vehicles`;
};

/** Tax collected for one year: how much and how many payments. */
export const taxCollected = async (year: number): Promise<{ total: number; count: number }> => {
  const [row] = await sql<{ total: number; count: number }[]>`
    select coalesce(sum(amount_pkr), 0)::int as total, count(*)::int as count from vehicle_tax_payments where year = ${year}`;
  return row!;
};

/** Payment records across all vehicles, newest first, with totals for the same filter. */
export const listTaxPayments = async (opts: { year?: number; plateQuery?: string; limit: number; skip: number }) => {
  const filter = sql`
    where true
      ${opts.year !== undefined ? sql`and p.year = ${opts.year}` : sql``}
      ${opts.plateQuery ? sql`and v.plate like ${likePattern(opts.plateQuery.toUpperCase(), 'prefix')}` : sql``}`;
  const [rows, [totals]] = await Promise.all([
    sql<{ tokenId: number; plate: string; ownerName: string | null; vehicleClass: string; year: number; amountPkr: number; payer: string | null; txHash: string; paidAt: Date }[]>`
      select v.token_id, v.plate, v.owner_name, v.vehicle_class, p.year, p.amount_pkr, p.payer, p.tx_hash, p.paid_at
      from vehicle_tax_payments p join vehicles v on v.id = p.vehicle_id
      ${filter} order by p.paid_at desc limit ${opts.limit} offset ${opts.skip}`,
    sql<{ count: number; amountPkr: number }[]>`
      select count(*)::int as count, coalesce(sum(p.amount_pkr), 0)::int as amount_pkr
      from vehicle_tax_payments p join vehicles v on v.id = p.vehicle_id ${filter}`,
  ]);
  return { rows, total: totals!.count, totalPkr: totals!.amountPkr };
};
