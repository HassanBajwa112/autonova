import { afterAll, beforeAll, beforeEach } from 'vitest';
import postgres from 'postgres';
import { connectDb, disconnectDb, sql } from '../src/db/client.ts';
import { ensureLocalDatabase, migrate } from '../src/db/migrate.ts';

// Tests use a throwaway database on a local PostgreSQL server (named after this process), never
// the dev or production database. CI points TEST_DATABASE_URL at its Postgres service.
const base = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://127.0.0.1:5432/autonova_test');
const name = `${base.pathname.slice(1) || 'autonova_test'}_${process.pid}`;
base.pathname = `/${name}`;
const url = base.toString();

beforeAll(async () => {
  await ensureLocalDatabase(url);
  await migrate(connectDb(url, { max: 4 }));
});

beforeEach(async () => {
  const tables = await sql<{ tablename: string }[]>`
    select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations'`;
  await sql.unsafe(`truncate table ${tables.map((t) => `"${t.tablename}"`).join(', ')} restart identity cascade`);
});

afterAll(async () => {
  await disconnectDb();
  const admin = postgres(new URL('/postgres', url).toString(), { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`drop database if exists "${name}" with (force)`);
  } finally {
    await admin.end({ timeout: 5 });
  }
});
