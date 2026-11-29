import { sql } from '../db/client.ts';

/** Next value of an atomic named sequence (application numbers, plate series). */
export const nextSequence = async (name: string): Promise<number> => {
  const [row] = await sql<{ value: number }[]>`
    insert into counters (id, value) values (${name}, 1)
    on conflict (id) do update set value = counters.value + 1
    returning value`;
  return row!.value;
};
