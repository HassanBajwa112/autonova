import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

/** Random identifiers so each run creates new people and vehicles. */
export const randomCnic = () => `${String(Math.floor(Math.random() * 9e4) + 1e4)}-${String(Math.floor(Math.random() * 9e6) + 1e6)}-${Math.floor(Math.random() * 10)}`;
export const randomSerial = (prefix: string) => `${prefix}${randomBytes(5).toString('hex').toUpperCase()}`;

/** Staff password: from the environment in CI, otherwise from api/.env. */
export const staffPassword = (): string => {
  if (process.env.SEED_STAFF_PASSWORD) return process.env.SEED_STAFF_PASSWORD;
  const env = readFileSync(new URL('../../../api/.env', import.meta.url), 'utf8');
  const match = env.match(/^SEED_STAFF_PASSWORD=(.+)$/m);
  if (!match) throw new Error('Set SEED_STAFF_PASSWORD (or create api/.env with npm run dev).');
  return match[1]!.trim();
};

export const signOut = async (page: Page) => {
  await page.context().clearCookies();
  await page.goto('/');
};

export const E2E_PASSWORD = 'Passw0rd-e2e';

/** SRS 4.6.2: register with personal details (and a password), after linking a wallet. */
export const registerCitizen = async (page: Page, profile: { fullName: string; cnic: string }) => {
  await page.goto('/register');
  await page.getByRole('button', { name: 'Connect wallet' }).click();
  await page.getByLabel('Full name').fill(profile.fullName);
  await page.getByLabel("Father's name").fill('Test Father');
  await page.getByLabel('CNIC number').fill(profile.cnic.replace(/-/g, ''));
  await page.getByLabel('Email').fill(`${profile.cnic.replace(/-/g, '')}@example.com`);
  await page.getByLabel('Mobile number').fill('+92-300-1234567');
  await page.getByLabel('Password').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
};

/** SRS 4.6.1: log in with email and password. */
export const loginWithPassword = async (page: Page, email: string, password: string) => {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
};

/** Registers the citizen when a profile is given; otherwise logs an existing account in with the wallet. */
export const citizenSignIn = async (page: Page, profile?: { fullName: string; cnic: string }) => {
  if (profile) return registerCitizen(page, profile);
  await page.goto('/sign-in');
  await page.getByRole('button', { name: 'Log in with your wallet instead' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
};

export const staffSignIn = async (page: Page, email = 'admin@taxtron.local') => {
  await loginWithPassword(page, email, staffPassword());
  await expect(page).toHaveURL(/\/console$/);
};
