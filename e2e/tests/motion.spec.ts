import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/** Animations are decoration: they must appear when allowed, vanish when the user asks for less motion, and never block use. */
test.describe('with motion allowed', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('shows the splash once, then the animated background and a click ripple', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('status', { name: 'Loading AutoNova' })).toBeVisible();
    await expect(page.getByRole('status', { name: 'Loading AutoNova' })).toBeHidden({ timeout: 5000 });
    await expect(page.locator('.orb')).toHaveCount(3);

    await page.mouse.click(300, 300);
    await expect(page.locator('.click-ring')).toHaveCount(1);

    // The splash does not return on the next page of the same visit.
    await page.goto('/pricing');
    await expect(page.getByRole('status', { name: 'Loading AutoNova' })).toHaveCount(0);
  });

  test('stays accessible with animation running', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('status', { name: 'Loading AutoNova' })).toBeHidden({ timeout: 5000 });
    await page.waitForTimeout(800); // let the entrance animations settle so contrast is measured on final colours
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

test.describe('with reduced motion requested', () => {
  test.use({ reducedMotion: 'reduce' });

  test('skips the splash and click ripples', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('status', { name: 'Loading AutoNova' })).toHaveCount(0);
    await page.mouse.click(300, 300);
    await expect(page.locator('.click-ring')).toHaveCount(0);
    const drift = await page.locator('.photo-drift').first().evaluate((el) => getComputedStyle(el).animationIterationCount);
    expect(drift).toBe('1');
  });
});
