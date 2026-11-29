import type { FuelType, VehicleClass } from '@taxtron/shared';
import { sql, likePattern, fields } from '../db/client.ts';

export interface CatalogVehicle {
  chassisNumber: string;
  engineNumber: string;
  make: string;
  model: string;
  variant: string | null;
  modelYear: number;
  engineCC: number;
  fuelType: FuelType;
  color: string | null;
  bodyType: string | null;
  basePrice: number | null;
  taxRate: number | null;
  vehicleClass: VehicleClass;
}

interface Row extends Omit<CatalogVehicle, 'engineCC'> {
  engineCc: number;
}
const toCatalog = ({ engineCc, ...rest }: Row): CatalogVehicle => ({ ...rest, engineCC: engineCc });

export type CatalogInput = {
  chassisNumber: string;
  engineNumber: string;
  make: string;
  model: string;
  variant?: string;
  modelYear: number;
  engineCC: number;
  fuelType?: FuelType;
  color?: string;
  bodyType?: string;
  basePrice?: number;
  taxRate?: number;
  vehicleClass: VehicleClass;
};

const COLUMNS = ['chassisNumber', 'engineNumber', 'make', 'model', 'variant', 'modelYear', 'engineCc', 'fuelType', 'color', 'bodyType', 'basePrice', 'taxRate', 'vehicleClass'];
const toRow = (input: Partial<CatalogInput>) => {
  const { engineCC, ...rest } = input;
  return { ...rest, ...(engineCC !== undefined ? { engineCc: engineCC } : {}) };
};

export const findCatalogVehicle = async (chassisNumber: string): Promise<CatalogVehicle | undefined> => {
  const [row] = await sql<Row[]>`select ${sql(COLUMNS)} from catalog_vehicles where chassis_number = ${chassisNumber}`;
  return row && toCatalog(row);
};

export const catalogVehicleExists = async (chassisNumber: string): Promise<boolean> =>
  Boolean(await findCatalogVehicle(chassisNumber));

export const searchCatalog = async (opts: { q?: string; limit: number; skip: number }) => {
  const pattern = opts.q ? likePattern(opts.q) : undefined;
  const where = pattern ? sql`where chassis_number ilike ${pattern} or make ilike ${pattern} or model ilike ${pattern}` : sql``;
  const [rows, [count]] = await Promise.all([
    sql<Row[]>`select ${sql(COLUMNS)} from catalog_vehicles ${where} order by make, model limit ${opts.limit} offset ${opts.skip}`,
    sql<{ n: number }[]>`select count(*)::int as n from catalog_vehicles ${where}`,
  ]);
  return { vehicles: rows.map(toCatalog), total: count!.n };
};

export const createCatalogVehicle = async (input: CatalogInput): Promise<CatalogVehicle> => {
  const row = toRow({ fuelType: 'Petrol', ...input });
  const [created] = await sql<Row[]>`insert into catalog_vehicles ${fields(row)} returning ${sql(COLUMNS)}`;
  return toCatalog(created!);
};

export const updateCatalogVehicle = async (chassisNumber: string, patch: Partial<Omit<CatalogInput, 'chassisNumber'>>): Promise<CatalogVehicle | undefined> => {
  const row = toRow(patch);
  const keys = Object.keys(row).filter((key) => (row as Record<string, unknown>)[key] !== undefined);
  if (!keys.length) return findCatalogVehicle(chassisNumber);
  const [updated] = await sql<Row[]>`update catalog_vehicles set ${fields(row, ...keys)} where chassis_number = ${chassisNumber} returning ${sql(COLUMNS)}`;
  return updated && toCatalog(updated);
};

export const deleteCatalogVehicle = async (chassisNumber: string): Promise<boolean> => {
  const result = await sql`delete from catalog_vehicles where chassis_number = ${chassisNumber}`;
  return result.count > 0;
};

/** Insert or refresh many records at once. Returns how many were new and how many were updated. */
export const upsertCatalogVehicles = async (rows: CatalogInput[]): Promise<{ inserted: number; updated: number }> => {
  let inserted = 0;
  let updated = 0;
  await sql.begin(async (tx) => {
    for (const input of rows) {
      const row = toRow({ fuelType: 'Petrol', ...input });
      const keys = Object.keys(row);
      const [result] = await tx<{ inserted: boolean }[]>`
        insert into catalog_vehicles ${fields(row, ...keys)}
        on conflict (chassis_number) do update set ${fields(row, ...keys.filter((k) => k !== 'chassisNumber'))}
        returning (xmax = 0) as inserted`;
      if (result!.inserted) inserted += 1;
      else updated += 1;
    }
  });
  return { inserted, updated };
};
