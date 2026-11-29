/**
 * Create the schema (local database or Supabase).
 *   npm run migrate -w api            uses DATABASE_URL from api/.env
 */
import postgres from 'postgres';
import { ensureLocalDatabase, migrate } from '../src/db/migrate.ts';

const url = process.env.DATABASE_URL ?? 'postgres://127.0.0.1:5432/autonova_dev';
await ensureLocalDatabase(url);
const sql = postgres(url, { max: 1, onnotice: () => {} });
try {
  const applied = await migrate(sql);
  console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
} finally {
  await sql.end({ timeout: 5 });
}
