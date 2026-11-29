import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const PUBLIC_PAGES = [
  ['home', '/'],
  ['fees & tax', '/pricing'],
  ['verify', '/verify'],
  ['help', '/help'],
  ['log in', '/sign-in'],
  ['register', '/register'],
] as const;

/** WCAG 2.2 A/AA checks with axe-core, in both colour themes. */
for (const theme of ['light', 'dark'] as const) {
  for (const [name, path] of PUBLIC_PAGES) {
    test(`${name} page has no accessibility violations (${theme})`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('taxtron-theme', t), theme);
      await page.goto(path);
      await expect(page.locator('main')).not.toBeEmpty();
      await page.waitForLoadState('networkidle');
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      const summary = results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} element(s) — ${v.help}`);
      expect(summary).toEqual([]);
    });
  }
}

test('fees page reads live prices from the contract and the calculator works', async ({ page }) => {
  await page.goto('/pricing');
  await expect(page.getByText('Registration', { exact: true })).toBeVisible();
  await page.getByLabel('Engine (cc)').fill('1300');
  await page.getByLabel('Model year').fill('2020');
  await expect(page.getByText('less a 20% age discount')).toBeVisible();
});

test('verifying an unknown plate explains what to do', async ({ page }) => {
  await page.goto('/verify');
  await page.getByLabel('Number plate').fill('zzz 9999');
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page).toHaveURL(/\/verify\/ZZZ-9999$/);
  await expect(page.getByRole('heading', { name: /No registration found for ZZZ-9999/ })).toBeVisible();
});

test('signed-out visitors are sent to the right sign-in page', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto('/console');
  await expect(page).toHaveURL(/\/sign-in$/); // staff and citizens log in on the same page (SRS 4.6.1)
});

test('the layout never scrolls sideways', async ({ page }) => {
  for (const [, path] of PUBLIC_PAGES) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});
