import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { adminAccount, fundedWallet, installWallet } from './support/wallet.ts';
import { citizenSignIn, randomCnic, staffSignIn } from './support/flows.ts';

test('a citizen cannot open the staff console', async ({ page }) => {
  await installWallet(page, await fundedWallet());
  await citizenSignIn(page, { fullName: 'Curious Citizen', cnic: randomCnic() });
  await page.goto('/console/inspections');
  await expect(page).toHaveURL(/\/dashboard$/);
  const response = await page.request.get('/api/applications');
  expect(response.status()).toBe(403);
});

test('the wallet gate names the account to switch to before any transaction', async ({ page }) => {
  // The admin is signed in, but MetaMask is on some other account.
  const wallet = await installWallet(page, await fundedWallet());
  await staffSignIn(page);
  await page.goto('/console/settings');
  const gate = page.getByText(/Your AutoNova account uses wallet 0x90f8…c9c1, but MetaMask is on/);
  await expect(gate).toBeVisible();
  await expect(gate).toContainText(wallet.account.address.slice(0, 6));
  // On-chain actions stay disabled until the right wallet is selected…
  await expect(page.getByRole('button', { name: 'Save fees' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Pause AutoNova' })).toBeDisabled();
  // …and become available as soon as the user switches to it.
  await wallet.use(adminAccount());
  await expect(page.getByRole('button', { name: 'Save fees' })).toBeEnabled();
});

test('signed-in pages pass accessibility checks', async ({ page }) => {
  await installWallet(page, await fundedWallet());
  await citizenSignIn(page, { fullName: 'Axe Citizen', cnic: randomCnic() });
  for (const path of ['/dashboard', '/vehicles/new', '/vehicles', '/transfers', '/history', '/notifications']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(results.violations.map((v) => `${path}: ${v.id} — ${v.help}: ${v.nodes.map((n) => `${n.target.join(' ')} (${n.any[0]?.message ?? ''})`).join('; ')}`)).toEqual([]);
  }
});

test('staff console pages pass accessibility checks', async ({ page }) => {
  await staffSignIn(page);
  for (const path of ['/console', '/console/inspections', '/console/transfers', '/console/vehicles', '/console/transactions', '/console/tax', '/console/fraud', '/console/settings', '/console/users', '/console/catalog']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(results.violations.map((v) => `${path}: ${v.id} — ${v.help}: ${v.nodes.map((n) => `${n.target.join(' ')} (${n.any[0]?.message ?? ''})`).join('; ')}`)).toEqual([]);
  }
});
