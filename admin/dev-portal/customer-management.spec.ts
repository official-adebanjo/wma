import { test, expect, Page } from '@playwright/test';
import { ROUTES, btn, destructive, open, pageSize, pickFilter, subNav, REMOVED_LINKS_ON_3_NOV } from './support';

/** Customer Management — current UI: Directory / Review Queues / Auto Grants / Screening / Account Controls sub-links; Customer 360 via "View". */
// The earlier sample customer is no longer in the directory (30 Nov). Customer 360 is opened by ID for the
// Tier 3 test customer, so no customer names appear in test output.
const CUSTOMER_ID = 3083;

async function openCustomer(page: Page, id = CUSTOMER_ID) {
  await open(page, `${ROUTES.customers}/${id}`);
  await expect(page.getByRole('tab', { name: /^Overview/ })).toBeVisible();
}

test.describe('Dev portal › Customer Management', () => {
  test('Customer 360: all eight tabs render @smoke', async ({ page }) => {
    await openCustomer(page);
    // Screening and Support are marked "COMING SOON" (and disabled) since the 3 November update.
    for (const tab of ['Overview', 'Personal info', 'KYC & Documents', 'Products', 'Transactions', 'Screening', 'Support', 'Audit']) {
      const t = page.getByRole('tab', { name: new RegExp(`^${tab}\\s*(coming soon)?$`, 'i') });
      if (await t.isDisabled()) { await expect(t).toContainText(/coming soon/i); continue; }
      await t.click();
      await expect(t).toHaveAttribute('aria-selected', 'true');
    }
    await btn(page, 'Back to directory').click();
    await expect(page.getByRole('heading', { name: 'Customer Directory' })).toBeVisible();
  });

  test('Customer 360: Overview shows at-a-glance profile and dual-controlled account controls @smoke', async ({ page }) => {
    await openCustomer(page);
    await expect(page.getByRole('heading', { name: 'At a glance' })).toBeVisible();
    await expect(page.getByText(/take effect only after a second admin(istrator)? .*approves/)).toBeVisible();
    for (const b of ['Freeze wallet', 'Freeze account', 'Close account']) await expect(btn(page, b)).toBeVisible();
  });

  test('Customer 360: PII is masked; reveal/hide is recorded in the Audit tab @smoke', async ({ page }) => {
    await openCustomer(page);
    await page.getByRole('tab', { name: 'Personal info' }).click();
    const reveal = btn(page, 'Reveal').first();
    test.skip(!(await reveal.isVisible().catch(() => false)), 'No masked fields on this customer in the current UI');
    await reveal.click();
    await btn(page, 'Hide').first().click();
    await page.getByRole('tab', { name: 'Audit' }).click();
    const refresh = btn(page, 'Refresh'); // gone in the 30 Nov redesign
    if (await refresh.isVisible().catch(() => false)) await refresh.click();
    // PRD: personal-info / PII views are written to the audit trail (PII access log).
    await expect(page.getByText(/pii-view|PII/).first()).toBeVisible();
  });

  test('Customer 360: edit full name goes through "Submit for approval" @smoke', async ({ page }) => {
    await openCustomer(page);
    await page.getByRole('tab', { name: 'Personal info' }).click();
    await page.getByText('Full name', { exact: true }).locator('xpath=ancestor::div[.//button[normalize-space()="Edit"]][1]').getByRole('button', { name: 'Edit' }).click();
    // The change goes to a second administrator. Stops short of submitting so the test account is never renamed.
    await expect(page.getByLabel('Full name')).toBeEditable();
    await expect(btn(page, 'Submit for approval')).toBeVisible();
    await btn(page, 'Cancel').last().click();
    await expect(btn(page, 'Submit for approval')).toBeHidden();
  });

  // 30 Nov redesign: Export CSV is gone from the directory; Tier/Status filters and a date range were added.
  test('Directory: tier and status filters, paging @smoke', async ({ page }) => {
    await open(page, ROUTES.customers);
    await expect(page.getByRole('heading', { name: 'Customer Directory' })).toBeVisible();
    await expect(btn(page, 'Export CSV')).toHaveCount(0);
    await pickFilter(page, 'Tier', 'Tier 3');
    await expect(page.locator('tbody').getByText('Tier 3', { exact: true }).first()).toBeVisible();
    await expect(page.locator('tbody').getByText(/^Tier [012]$/)).toHaveCount(0);
    await open(page, ROUTES.customers);
    await pickFilter(page, 'Status', 'Active');
    await pageSize(page).selectOption('20 per page');
    const next = btn(page, 'Next');
    if (await next.isEnabled().catch(() => false)) {
      await next.click();
      await btn(page, 'Previous').click();
    }
  });

  test('Review Queues: document reviews, failed checks and tier-upgrade requests are listed @smoke', async ({ page }) => {
    await open(page, ROUTES.customers);
    await subNav(page, 'Review Queues');
    await expect(page.getByRole('heading', { name: 'Review Queues' })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Document reviews \(\d+\)$/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Failed checks \(\d+\)$/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Tier-upgrade requests \(\d+\)$/ })).toBeVisible();
  });

  test('Review Queues: open a document review and back out without deciding @smoke', async ({ page }) => {
    await open(page, ROUTES.customers);
    await subNav(page, 'Review Queues');
    const review = btn(page, 'Review').first();
    test.skip(!(await review.isVisible().catch(() => false)), 'No document reviews pending');
    await review.click();
    const openDoc = btn(page, 'Open document');
    if (await openDoc.isVisible().catch(() => false)) await openDoc.click();
    await page.getByRole('button', { name: /^(Cancel|Close)$/ }).last().click();
  });

  test('Auto Grants, Screening and Account Controls sub-pages load @smoke', async ({ page }) => {
    await open(page, ROUTES.customers);
    for (const tab of ['Auto Grants', 'Screening', 'Account Controls', 'Directory'].filter((t) => !REMOVED_LINKS_ON_3_NOV.includes(t))) {
      await subNav(page, tab);
      await expect(page.getByRole('heading').nth(1)).toBeVisible();
    }
  });

  test('Screening: escalate a hit @destructive', async ({ page }) => {
    destructive();
    await open(page, ROUTES.customers);
    await subNav(page, 'Screening');
    await btn(page, 'Escalate').first().click();
  });

  test('Customer 360: freeze wallet @destructive', async ({ page }) => {
    destructive();
    await openCustomer(page);
    await btn(page, 'Freeze wallet').click();
  });
});
