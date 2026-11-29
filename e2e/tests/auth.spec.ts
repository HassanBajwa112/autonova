import { expect, test } from '@playwright/test';
import { fundedWallet, installWallet } from './support/wallet.ts';
import { E2E_PASSWORD, loginWithPassword, randomCnic, registerCitizen, signOut, staffSignIn } from './support/flows.ts';

/** SRS use cases 4.6.1 (User Login) and 4.6.2 (User Registration). */
test.describe('SRS login and registration', () => {
  test('registers with valid details, is logged in, then logs in again with email and password', async ({ page }) => {
    await installWallet(page, await fundedWallet());
    const cnic = randomCnic();
    await registerCitizen(page, { fullName: 'Login Tester', cnic });
    await expect(page.getByRole('heading', { name: 'Hello, Login' })).toBeVisible();
    await signOut(page);

    await loginWithPassword(page, `${cnic.replace(/-/g, '')}@example.com`, E2E_PASSWORD);
    await expect(page).toHaveURL(/\/dashboard$/); // redirected to the dashboard
    await expect(page.getByRole('heading', { name: 'Hello, Login' })).toBeVisible();
  });

  test('shows "Incorrect email or password." for a wrong password and an unknown email', async ({ page }) => {
    await loginWithPassword(page, 'nobody@example.com', 'WrongPass1');
    await expect(page.getByRole('alert')).toHaveText('Incorrect email or password.');
    await expect(page).toHaveURL(/\/sign-in$/);
  });

  test('registration shows validation errors for invalid data, including a bad email format and a weak password', async ({ page }) => {
    await installWallet(page, await fundedWallet());
    await page.goto('/register');
    await page.getByRole('button', { name: 'Connect wallet' }).click();
    await page.getByLabel('Full name').fill('A');
    await page.getByLabel('Email').fill('not-an-email');
    await page.getByLabel('Password').fill('weak');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText('Enter a valid email address.')).toBeVisible();
    await expect(page.getByText('At least 8 characters, with a letter and a number.').last()).toBeVisible();
    await expect(page).toHaveURL(/\/register$/);
  });

  test('an admin logs in with email and password and lands on the console', async ({ page }) => {
    await staffSignIn(page);
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  });

  test('a logged-in user is sent away from the login page (pre-condition: not already logged in)', async ({ page }) => {
    await staffSignIn(page);
    await page.goto('/sign-in');
    await expect(page).toHaveURL(/\/console$/);
  });
});
