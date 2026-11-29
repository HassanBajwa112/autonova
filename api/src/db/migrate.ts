import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import type { Sql } from 'postgres';

export const MIGRATIONS_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '../../db/migrations');

/**
 * Apply every SQL file in `db/migrations` that has not run yet, in name order, each in its own
 * transaction. Returns the names that were applied. The same files are applied to Supabase.
 */
export const migrate = async (sql: Sql, dir = MIGRATIONS_DIR): Promise<string[]> => {
  await sql.unsafe(`
    create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now());
    alter table schema_migrations enable row level security;
  `);
  const done = new Set((await sql<{ name: string }[]>`select name from schema_migrations`).map((row) => row.name));
  const files = readdirSync(dir).filter((file) => file.endsWith('.sql')).sort();
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const text = readFileSync(join(dir, file), 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`insert into schema_migrations (name) values (${file})`;
    });
    applied.push(file);
  }
  return applied;
};

/** Local development only: create the database named in `url` if it does not exist yet. */
export const ensureLocalDatabase = async (url: string) => {
  const parsed = new URL(url);
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname)) return;
  const name = decodeURIComponent(parsed.pathname.slice(1));
  if (!/^[a-zA-Z0-9_]+$/.test(name)) throw new Error(`Unsafe database name: ${name}`);
  parsed.pathname = '/postgres';
  const admin = postgres(parsed.toString(), { max: 1, onnotice: () => {} });
  try {
    const [row] = await admin`select 1 as present from pg_database where datname = ${name}`;
    if (!row) await admin.unsafe(`create database "${name}"`);
  } finally {
    await admin.end({ timeout: 5 });
  }
};
