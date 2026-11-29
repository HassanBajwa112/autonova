import { sql } from '../src/db/client.ts';
import { createVehicle, type NewVehicle } from '../src/repos/vehicles.ts';

/** Rows in a table, optionally filtered by simple equality on columns (test assertions only). */
export const countRows = async (table: string, where: Record<string, string | number | boolean> = {}): Promise<number> => {
  const conditions = Object.entries(where).map(([column, value]) => sql`${sql(column)} = ${value}`);
  const filter = conditions.length ? sql`where ${conditions.flatMap((c, i) => (i ? [sql` and `, c] : [c]))}` : sql``;
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from ${sql(table)} ${filter}`;
  return row!.n;
};

/** The first row of a table (optionally ordered), as camelCase fields. */
export const firstRow = async <T extends object = Record<string, unknown>>(table: string, orderBy = 'created_at'): Promise<T | undefined> => {
  const [row] = await sql<T[]>`select * from ${sql(table)} order by ${sql(orderBy)} limit 1`;
  return row;
};

/** Insert a vehicle directly, as if the indexer had seen its registration. */
export const insertVehicle = (vehicle: Omit<NewVehicle, 'blockNumber'> & { blockNumber?: number }) => createVehicle({ blockNumber: 1, ...vehicle });
