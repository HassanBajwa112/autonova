import type { UserRole } from '@taxtron/shared';
import { sql, likePattern, fields } from '../db/client.ts';

export interface User {
  id: string;
  fullName: string;
  fatherName: string | null;
  cnic: string;
  email: string;
  phone: string | null;
  walletAddress: string;
  role: UserRole;
  isVerified: boolean;
  isActive: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Everything except the password hash, which is only ever read by the login route. */
const COLUMNS = ['id', 'fullName', 'fatherName', 'cnic', 'email', 'phone', 'walletAddress', 'role', 'isVerified', 'isActive', 'lastLoginAt', 'createdAt', 'updatedAt'];

const COLUMNS_WITH_HASH = COLUMNS.concat('passwordHash');

export interface NewUser {
  fullName: string;
  fatherName?: string;
  cnic: string;
  email: string;
  phone?: string;
  walletAddress: string;
  role?: UserRole;
  passwordHash?: string;
}

export const createUser = async (input: NewUser): Promise<User> => {
  const [row] = await sql<User[]>`
    insert into users ${sql({ role: 'citizen', ...input }, 'fullName', 'fatherName', 'cnic', 'email', 'phone', 'walletAddress', 'role', 'passwordHash')}
    returning ${sql(COLUMNS)}`;
  return row!;
};

export const findUserById = async (id: string): Promise<User | undefined> => {
  const [row] = await sql<User[]>`select ${sql(COLUMNS)} from users where id = ${id}`;
  return row;
};

export const findUserByWallet = async (walletAddress: string): Promise<User | undefined> => {
  const [row] = await sql<User[]>`select ${sql(COLUMNS)} from users where wallet_address = ${walletAddress.toLowerCase()}`;
  return row;
};

/** Login only: includes the stored hash so the caller can verify the password. */
export const findUserForLogin = async (email: string): Promise<(User & { passwordHash: string | null }) | undefined> => {
  const [row] = await sql<(User & { passwordHash: string | null })[]>`
    select ${sql(COLUMNS_WITH_HASH)} from users where email = ${email.toLowerCase()}`;
  return row;
};

export const findActiveCitizenByCnic = async (cnic: string): Promise<User | undefined> => {
  const [row] = await sql<User[]>`select ${sql(COLUMNS)} from users where cnic = ${cnic} and role = 'citizen' and is_active`;
  return row;
};

/** Is any of these identifiers already taken? Returns the first clash, if any. */
export const findUserClash = async (keys: { walletAddress?: string; cnic?: string; email?: string }): Promise<Pick<User, 'walletAddress' | 'cnic' | 'email'> | undefined> => {
  const [row] = await sql<Pick<User, 'walletAddress' | 'cnic' | 'email'>[]>`
    select wallet_address, cnic, email from users
    where wallet_address = ${keys.walletAddress ?? null} or cnic = ${keys.cnic ?? null} or email = ${keys.email ?? null}
    limit 1`;
  return row;
};

export const recordLogin = async (id: string) => {
  await sql`update users set last_login_at = now() where id = ${id}`;
};

export const updateUserFlags = async (id: string, patch: { isActive?: boolean; isVerified?: boolean }): Promise<User | undefined> => {
  const keys = Object.keys(patch).filter((key) => patch[key as keyof typeof patch] !== undefined);
  if (!keys.length) return findUserById(id);
  const [row] = await sql<User[]>`update users set ${fields(patch, ...keys)} where id = ${id} returning ${sql(COLUMNS)}`;
  return row;
};

export const listUsers = async (opts: { role?: string; q?: string; limit?: number }): Promise<User[]> => {
  const pattern = opts.q ? likePattern(opts.q) : undefined;
  return sql<User[]>`
    select ${sql(COLUMNS)} from users
    where true
      ${opts.role ? sql`and role = ${opts.role}` : sql``}
      ${pattern ? sql`and (full_name ilike ${pattern} or email ilike ${pattern} or cnic ilike ${pattern} or wallet_address ilike ${pattern})` : sql``}
    order by created_at desc
    limit ${opts.limit ?? 200}`;
};

export const usersByWallets = async (wallets: string[]): Promise<Pick<User, 'id' | 'walletAddress' | 'fullName' | 'role' | 'createdAt'>[]> => {
  if (!wallets.length) return [];
  return sql`select id, wallet_address, full_name, role, created_at from users where wallet_address = any(${wallets.map((w) => w.toLowerCase())})`;
};

/** The inspector has checked this person's CNIC in person (ER diagram: User.isVerified). */
export const markWalletVerified = async (walletAddress: string) => {
  await sql`update users set is_verified = true where wallet_address = ${walletAddress.toLowerCase()}`;
};

export const activeAdminIds = async (): Promise<string[]> =>
  (await sql<{ id: string }[]>`select id from users where role = 'admin' and is_active`).map((row) => row.id);

export const countCitizens = async (): Promise<number> => {
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from users where role = 'citizen'`;
  return row!.n;
};

/** Seed script: create or refresh a staff account by email. */
export const upsertStaff = async (staff: { fullName: string; email: string; cnic: string; walletAddress: string; role: UserRole; passwordHash: string }) => {
  await sql`
    insert into users ${sql({ ...staff, isActive: true }, 'fullName', 'email', 'cnic', 'walletAddress', 'role', 'passwordHash', 'isActive')}
    on conflict (email) do update set
      full_name = excluded.full_name, cnic = excluded.cnic, wallet_address = excluded.wallet_address,
      role = excluded.role, password_hash = excluded.password_hash, is_active = true`;
};

/** The shape returned to the user about themselves. Never includes the password hash. */
export const toSelf = (user: User) => ({
  id: user.id,
  fullName: user.fullName,
  fatherName: user.fatherName ?? null,
  cnic: user.cnic,
  email: user.email,
  phone: user.phone ?? null,
  walletAddress: user.walletAddress,
  role: user.role,
  isVerified: user.isVerified,
  createdAt: user.createdAt,
});
