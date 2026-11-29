import { expect, test } from '@playwright/test';
import { adminAccount, fundedWallet, installWallet } from './support/wallet.ts';
import { citizenSignIn, randomCnic, randomSerial, signOut, staffSignIn } from './support/flows.ts';

/**
 * The whole AutoNova promise, in one story, with real signatures and transactions:
 * a citizen registers, an inspector approves on-chain, the citizen pays the fee and the tax,
 * sells the car to a second citizen with an officer's approval, and the public can verify it.
 */
test('register, approve, pay, tax, transfer, verify', async ({ page }) => {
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

  await test.step("seller pays this year's tax", async () => {
    await page.getByRole('button', { name: /^Pay 20\d\d$/ }).first().click();
    await expect(page.getByText('All tax is paid')).toBeVisible();
  });

  await test.step('seller verifies the vehicle data against the blockchain and sees history and notifications', async () => {
    await page.getByRole('button', { name: 'Verify now' }).click();
    await expect(page.getByText('Everything matches the blockchain')).toBeVisible();
    await page.goto('/history');
    await expect(page.getByText('Tax paid').first()).toBeVisible();
    await expect(page.getByText('Vehicle registered').first()).toBeVisible();
    await page.goto('/notifications');
    await expect(page.getByText(`${plate} is registered`)).toBeVisible();
    await page.goBack();
    await page.goBack();
    await page.goto(new URL(applicationUrl).pathname);
    await page.getByRole('link', { name: /View (your )?vehicle/ }).first().click();
  });

  await test.step('seller requests a transfer to the buyer', async () => {
    await page.getByRole('button', { name: 'Transfer ownership' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel("Buyer's CNIC").fill(buyerCnic);
    await dialog.getByRole('button', { name: 'Find buyer' }).click();
    await expect(dialog.getByText('Hamza B.')).toBeVisible(); // only a masked name is shown
    await dialog.getByRole('button', { name: 'Request transfer' }).click();
    await expect(dialog.getByText('Transfer requested')).toBeVisible();
  });

  await test.step('an administrator approves the transfer on-chain', async () => {
    await signOut(page);
    await wallet.use(adminAccount());
    await staffSignIn(page);
    await page.goto('/console/transfers');
    const row = page.getByRole('listitem').filter({ hasText: plate });
    await row.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText(`Transfer of ${plate} approved`)).toBeVisible();
  });

  await test.step('admin monitors the transactions, tax records and compliance report', async () => {
    await page.goto('/console/transactions');
    await expect(page.getByText(plate).first()).toBeVisible();
    await page.goto('/console/tax');
    await expect(page.getByText('Payment records')).toBeVisible();
    await expect(page.getByText(plate).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download report (CSV)' })).toBeVisible();
    await page.goto('/console/fraud');
    await expect(page.getByRole('heading', { name: 'Fraud alerts' })).toBeVisible();
  });

  await test.step('buyer pays the transfer fee and becomes the owner', async () => {
    await signOut(page);
    await wallet.use(buyer);
    await citizenSignIn(page);
    await page.goto('/transfers');
    const row = page.getByRole('listitem').filter({ hasText: plate });
    await row.getByRole('button', { name: 'Complete transfer' }).click();
    await row.getByRole('button', { name: 'Pay fee and complete transfer' }).click();
    await expect(page.getByText(`${plate} is now yours`)).toBeVisible();
    await page.goto('/vehicles');
    await expect(page.getByText(plate)).toBeVisible();
  });

  await test.step('anyone can verify the plate, without seeing personal data', async () => {
    await signOut(page);
    await page.goto(`/verify/${plate}`);
    await expect(page.getByText('Verified AutoNova registration')).toBeVisible();
    await expect(page.getByText('Toyota Yaris')).toBeVisible();
    await expect(page.getByText('Paid', { exact: true })).toBeVisible();
    await expect(page.locator('main')).not.toContainText(buyerCnic);
    await expect(page.locator('main')).not.toContainText('Hamza');
  });
});
