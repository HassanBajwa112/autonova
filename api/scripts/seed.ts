/**
 * Seeds staff accounts and the vehicle catalog. Safe to run repeatedly (it upserts).
 *   npm run api:seed
 *
 * Staff wallets are the public development accounts the local chain starts with, so they only
 * make sense on a local chain:
 *   admin      account 0  0x90F8…c9C1  (admin + inspector on-chain)
 *   inspector  account 4  0xd03e…b117  (inspector on-chain)
 * Their password is SEED_STAFF_PASSWORD from api/.env.
 */
import { readFileSync } from 'node:fs';
import { classForBodyType, normalizeSerial, type FuelType } from '@taxtron/shared';
import { connectDb, disconnectDb } from '../src/db/client.ts';
import { ensureLocalDatabase, migrate } from '../src/db/migrate.ts';
import { upsertCatalogVehicles } from '../src/repos/catalog.ts';
import { upsertStaff } from '../src/repos/users.ts';
import { hashPassword } from '../src/lib/password.ts';

const STAFF = [
  {
    fullName: 'AutoNova Administrator',
    email: 'admin@taxtron.local',
    cnic: '00000-0000000-1',
    walletAddress: '0x90f8bf6a479f320ead074411a4b0e7944ea8c9c1',
    role: 'admin' as const,
  },
  {
    fullName: 'Ayesha Inspector',
    email: 'inspector@taxtron.local',
    cnic: '00000-0000000-2',
    walletAddress: '0xd03ea8624c8c5987235048901fb614fdca89b117',
    role: 'inspector' as const,
  },
];

interface CatalogSeed {
  chassisNumber: string;
  engineNumber: string;
  make: string;
  model: string;
  variant?: string;
  modelYear: number;
  engineCC: number;
  fuelType: FuelType;
  color?: string;
  bodyType: string;
}

const main = async () => {
  const password = process.env.SEED_STAFF_PASSWORD;
  if (!password || password.length < 12) {
    throw new Error('Set SEED_STAFF_PASSWORD (12+ characters) in api/.env before seeding.');
  }
  const url = process.env.DATABASE_URL ?? 'postgres://127.0.0.1:5432/autonova_dev';
  await ensureLocalDatabase(url);
  const sql = connectDb(url, { max: 2 });
  await migrate(sql); // make sure the tables exist before seeding

  const passwordHash = await hashPassword(password);
  for (const staff of STAFF) {
    await upsertStaff({ ...staff, passwordHash });
    console.log(`  staff   ${staff.role.padEnd(9)} ${staff.email}`);
  }

  const rows = JSON.parse(readFileSync(new URL('./catalog-seed.json', import.meta.url), 'utf8')) as CatalogSeed[];
  const result = await upsertCatalogVehicles(
    rows.map((row) => ({
      ...row,
      chassisNumber: normalizeSerial(row.chassisNumber),
      engineNumber: normalizeSerial(row.engineNumber),
      vehicleClass: classForBodyType(row.bodyType),
    })),
  );
  console.log(`  catalog ${rows.length} vehicles (${result.inserted} new, ${result.updated} updated)`);
  await disconnectDb();
};

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await disconnectDb();
  process.exit(1);
});
