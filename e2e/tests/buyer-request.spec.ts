import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { adminAccount, fundedWallet, installWallet } from './support/wallet.ts';
import { citizenSignIn, randomCnic, randomSerial, signOut, staffSignIn } from './support/flows.ts';

const noViolations = async (page: Page) => {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} element(s) - ${v.help}`)).toEqual([]);
};

/**
 * The buyer-initiated way to transfer: the seller agreed a deal by phone and gave the buyer the chassis
 * number. The buyer finds the vehicle by it and asks; the owner accepts (signing the transfer start);
 * an officer approves; the buyer pays and completes. Also checks the chassis number is shown.
 */
test('a buyer finds a vehicle by chassis number and the owner accepts the request', async ({ page }) => {
  const seller = await fundedWallet();
  const buyer = await fundedWallet();
  const wallet = await installWallet(page, seller);
  const sellerCnic = randomCnic();
  const buyerCnic = randomCnic();
  const chassis = randomSerial('E2E');
  let applicationUrl = '';
  let plate = '';

  await test.step('buyer creates an account', async () => {
    await wallet.use(buyer);
    await citizenSignIn(page, { fullName: 'Hamza Buyer', cnic: buyerCnic });
    await signOut(page);
  });

  await test.step('seller signs up with their wallet', async () => {
    await wallet.use(seller);
    await citizenSignIn(page, { fullName: 'Sana Seller', cnic: sellerCnic });
    await expect(page.getByRole('heading', { name: 'Hello, Sana' })).toBeVisible();
  });

  await test.step('seller applies to register a vehicle and books an inspection', async () => {
    await page.goto('/vehicles/new');
    await page.getByLabel('Chassis number').fill(chassis);
    await page.getByRole('button', { name: 'Look up' }).click();
    await expect(page.getByText('Not in the catalog')).toBeVisible();
    await page.getByLabel('Make').fill('Toyota');
    await page.getByLabel('Model', { exact: true }).fill('Yaris');
    await page.getByLabel('Model year').fill('2022');
    await page.getByLabel('Engine size (cc)').fill('1300');
    await page.getByLabel('Engine number').fill(randomSerial('ENG'));
    await page.getByLabel('Colour').fill('Silver');
    await page.getByRole('button', { name: 'Continue' }).click();

    // The soonest dates fill up when the suite runs repeatedly against one database, so take the first date with a free slot.
    const dates = page.getByRole('group', { name: 'Date' }).getByRole('button');
    const freeSlot = page.getByRole('group', { name: /^Time on/ }).getByRole('button', { disabled: false });
    await dates.first().waitFor();
    for (let i = 0; i < (await dates.count()); i++) {
      await dates.nth(i).click();
      await page.getByRole('group', { name: /^Time on/ }).getByRole('button').first().waitFor();
      if ((await freeSlot.count()) > 0) break;
    }
    await freeSlot.first().click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Submit application' }).click();

    await expect(page).toHaveURL(/\/applications\/APP-\d{4}-\d{5}$/);
    await expect(page.getByText('Awaiting inspection')).toBeVisible();
    applicationUrl = page.url();
  });

  await test.step('inspector approves on-chain with their staff wallet', async () => {
    await signOut(page);
    await wallet.use(adminAccount());
    await staffSignIn(page);
    await page.goto(applicationUrl.replace('/applications/', '/console/inspections/'));
    await page.getByLabel('Inspection notes').fill('E2E: vehicle matches documents.');
    await page.getByRole('button', { name: 'Approve and sign' }).click();
    await expect(page.getByText('Approved on the blockchain')).toBeVisible();
    plate = (await page.locator('main').getByText(/^[A-Z]{2,4}-\d{1,4}$/).first().textContent())!.trim();
    expect(plate).toMatch(/^[A-Z]{2,4}-\d{1,4}$/);
  });

  await test.step('seller pays the registration fee and receives the certificate', async () => {
    await signOut(page);
    await wallet.use(seller);
    await citizenSignIn(page);
    await expect(page.getByText(/Pay the registration fee for Toyota Yaris/)).toBeVisible();
    await page.goto(new URL(applicationUrl).pathname);
    await expect(page.getByText('PKR 5,000').first()).toBeVisible();
    await page.getByRole('button', { name: 'Pay registration fee' }).click();
    await expect(page.getByText('Registration complete').first()).toBeVisible();
    await page.getByRole('link', { name: /View (your )?vehicle/ }).first().click();
    await expect(page).toHaveURL(/\/vehicles\/\d+$/);
  });

  await test.step('the chassis number is shown on the vehicle card and its info page', async () => {
    await page.goto('/vehicles');
    await expect(page.getByText(chassis)).toBeVisible();
    await page.getByText(plate).first().click();
    await expect(page).toHaveURL(/\/vehicles\/\d+$/);
    await expect(page.getByText(chassis).first()).toBeVisible();
  });

  await test.step('the seller clears the vehicle tax, which a transfer requires', async () => {
    await page.getByRole('button', { name: /^Pay 20\d\d$/ }).first().click();
    await expect(page.getByText('All tax is paid')).toBeVisible();
  });

  await test.step('the buyer searches the chassis number and asks the owner to transfer it', async () => {
    await signOut(page);
    await wallet.use(buyer);
    await citizenSignIn(page);
    await page.goto('/transfers/find');
    await page.getByLabel('Chassis number').fill(` ${chassis.toLowerCase()} `);
    await page.getByRole('button', { name: 'Find vehicle' }).click();
    await expect(page.getByText('Toyota Yaris').first()).toBeVisible();
    await expect(page.getByText('Sana S.')).toBeVisible(); // masked owner
    await expect(page.locator('main')).not.toContainText('Sana Seller');
    await noViolations(page);
    await page.getByLabel(/Message to the owner/).fill('We agreed by phone.');
    await page.getByRole('button', { name: 'Request transfer to me' }).click();
    await expect(page.getByText('Request sent').first()).toBeVisible();
    await page.goto('/transfers');
    await expect(page.getByText('Waiting for owner')).toBeVisible();
  });

  await test.step('the owner sees who is asking and accepts, which starts the transfer on-chain', async () => {
    await signOut(page);
    await wallet.use(seller);
    await citizenSignIn(page);
    await page.goto('/notifications');
    await expect(page.getByText(`Hamza Buyer wants ${plate} transferred to them`)).toBeVisible();
    await page.goto('/transfers');
    const request = page.getByRole('listitem').filter({ hasText: 'Hamza Buyer wants this vehicle' });
    await expect(request).toContainText('We agreed by phone.');
    await expect(request).toContainText(/CNIC \d{5}-\*+-\d/); // masked
    await noViolations(page);
    await request.getByRole('button', { name: 'Accept and start transfer' }).click();
    await expect(page.getByText(`Transfer of ${plate} started`)).toBeVisible();
  });

  await test.step('an officer approves the transfer', async () => {
    await signOut(page);
    await wallet.use(adminAccount());
    await staffSignIn(page);
    await page.goto('/console/transfers');
    const row = page.getByRole('listitem').filter({ hasText: plate });
    await row.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText(`Transfer of ${plate} approved`)).toBeVisible();
  });

  await test.step('the buyer sees the request accepted, pays the fee and becomes the owner', async () => {
    await signOut(page);
    await wallet.use(buyer);
    await citizenSignIn(page);
    await page.goto('/transfers');
    await expect(page.getByText('Accepted').first()).toBeVisible();
    const row = page.getByRole('listitem').filter({ hasText: plate }).filter({ has: page.getByRole('button', { name: 'Complete transfer' }) });
    await row.getByRole('button', { name: 'Complete transfer' }).click();
    await row.getByRole('button', { name: 'Pay fee and complete transfer' }).click();
    await expect(page.getByText(`${plate} is now yours`)).toBeVisible();
    await page.goto('/vehicles');
    await expect(page.getByText(plate)).toBeVisible();
    await expect(page.getByText(chassis)).toBeVisible();
  });
});
