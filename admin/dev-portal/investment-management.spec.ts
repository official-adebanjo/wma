import { test, expect, Page } from '@playwright/test';
import { ROUTES, addEvidence, btn, closeModal, open, pageSize, pickFilter } from './support';

/** Investment Management — since the 30 Nov redesign: "Filter" panel (Status, Product), "View" per row, detail page with Admin actions. */
const STATUSES = ['Active', 'Pending funding', 'Under review', 'Unlocked', 'Matured', 'Rolled over', 'Closed', 'Liquidated', 'Cancelled', 'Draft'];

async function openFirstInvestment(page: Page, status?: string) {
  await open(page, ROUTES.investments);
  if (status) {
    await pickFilter(page, 'Status', status);
  }
  const view = btn(page, 'View').first();
  await view.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
  test.skip(!(await view.isVisible().catch(() => false)), `No investments in status ${status}`);
  await view.click();
  await expect(btn(page, 'Back to investments')).toBeVisible();
}

test.describe('Dev portal › Investment Management', () => {
  test('status filter: every status can be applied @smoke', async ({ page }) => {
    for (const s of STATUSES) {
      await open(page, ROUTES.investments);
      await pickFilter(page, 'Status', s);
      await expect(page.getByRole('table').or(page.getByText(/no investments/i)).first()).toBeVisible();
    }
  });

  // 30 Nov redesign: the "Filter by parameter" dropdown became a Product filter; dates moved to "Select Range".
  test('product filter, date range and page size controls work @smoke', async ({ page }) => {
    await open(page, ROUTES.investments);
    await pickFilter(page, 'Product', 'Rosabon Win Big Note (RWIN)');
    await expect(btn(page, 'Select Range')).toBeVisible();
    const next = btn(page, 'Next');
    if (await next.isEnabled().catch(() => false)) {
      await next.click();
      await btn(page, 'Previous').click();
    }
    await pageSize(page).selectOption('50 per page');
  });

  test('search by customer name narrows the list @smoke', async ({ page }) => {
    await open(page, ROUTES.investments);
    // Search for whoever is on the first row: a fixed name breaks when that customer's plans leave the list (7 Dec).
    const firstCustomer = page.getByRole('row').nth(1).getByRole('link').first();
    await expect(firstCustomer).toBeVisible();
    const name = (await firstCustomer.innerText()).trim();
    const word = name.split(/\s+/).filter((w) => w.length > 2).pop() ?? name;
    const rowsBefore = await page.getByRole('row').count();
    await page.getByRole('textbox', { name: 'Search', exact: true }).fill(word);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('link', { name: new RegExp(word, 'i') }).first()).toBeVisible();
    // Every remaining row is for a customer matching the search.
    await expect.poll(async () => {
      const names = await page.getByRole('row').locator('a').allInnerTexts();
      return names.filter((n) => /[A-Za-z]/.test(n) && !/#|INV/.test(n)).every((n) => new RegExp(word, 'i').test(n)) && (await page.getByRole('row').count()) <= rowsBefore;
    }, { timeout: 10_000 }).toBe(true);
  });

  test('plan detail: summary sections, audit trail and admin actions are shown @smoke', async ({ page }) => {
    // Withdraw/top-up only apply to a live plan; the newest plan in the list may be cancelled or closed.
    await openFirstInvestment(page, 'Active');
    // RTN is a one-off lump sum: no top-up. 30 Nov redesign: "Contribution plan", "Exit rules" and
    // "What can happen next" became Payout schedule / Transactions / On-behalf withdrawals and top-ups.
    const lumpSum = await page.getByText(/\(RTN\)|Fixed Investment/).first().isVisible();
    for (const h of ['Summary', 'Customer', 'Admin actions']) await expect(page.getByRole('heading', { name: h, exact: true })).toBeVisible();
    for (const h of [/^Payout schedule/, /^Transactions/, /^On-behalf withdrawals/, /^On-behalf top-ups/, /^Audit trail/]) {
      await expect(page.getByRole('heading', { name: h })).toBeVisible();
    }
    for (const a of ['Withdraw on behalf', ...(lumpSum ? [] : ['Top up on behalf'])]) await expect(btn(page, a)).toBeVisible();
  });

  test('plan detail: audit trail filters and "Open in audit log" deep link @smoke', async ({ page }) => {
    await openFirstInvestment(page);
    await page.getByRole('combobox', { name: 'Module' }).selectOption({ label: 'Investment' });
    await page.getByRole('checkbox', { name: 'Flagged only' }).check();
    await page.getByRole('checkbox', { name: 'Flagged only' }).uncheck();
    await page.getByRole('link', { name: 'Open in audit log' }).click();
    await expect(page).toHaveURL(/#\/reporting\/audit/);
    await expect(page.getByRole('heading', { name: 'Audit log viewer' })).toBeVisible();
  });

  test('closed plan: audit entry "View details" opens and closes @smoke', async ({ page }) => {
    await openFirstInvestment(page, 'Closed');
    const details = btn(page, 'View details').first();
    test.skip(!(await details.isVisible().catch(() => false)), 'No audit entries on this plan');
    await details.click();
    await closeModal(page);
    await btn(page, 'Back to investments').click();
  });

  test('create RWIN on behalf: evidence and reason are mandatory, then booked @creates', async ({ page }) => {
    await open(page, ROUTES.investments);
    await btn(page, 'Create New Investment').click(); // renamed from "Create investment on behalf" (30 Nov)
    await expect(page.getByRole('heading', { name: 'Create investment on behalf' })).toBeVisible();
    // The Tier 3 persona, from .env (customer details stay out of this public repo).
    const email = process.env.CUSTOMER_T3_EMAIL ?? '';
    const name = process.env.CUSTOMER_T3_NAME ?? '';
    test.skip(!email || !name, 'CUSTOMER_T3_EMAIL / CUSTOMER_T3_NAME not set in .env');
    await page.getByRole('textbox', { name: 'Customer', exact: true }).fill(email.split('@')[0]);
    await page.getByRole('button').filter({ hasText: new RegExp(name, 'i') }).first().click();
    // 30 Nov redesign: products are "Target Income - RWIN" etc.; no target amount; the deposit minimum is ₦50,000.
    await page.getByRole('radio', { name: /Target Income - RWIN/ }).check();
    await page.getByRole('textbox', { name: /^Plan name/ }).fill('Adebanjo Test');
    const tenor = page.getByRole('combobox', { name: /^Tenor \(days\)/ });
    await tenor.selectOption({ index: 1 });
    await page.getByRole('textbox', { name: /^Initial deposit/ }).fill('50000');
    await page.getByRole('checkbox', { name: 'Auto-rollover at maturity' }).check();
    await page.getByRole('checkbox', { name: 'Auto-rollover at maturity' }).uncheck();
    // Since 30 Nov the acknowledgement says 30 days, as the RWIN 2.0 spec requires (it said 1 day before).
    await page.getByRole('checkbox', { name: /30-day minimum holding period/ }).check();
    await page.getByRole('radio', { name: /^Customer wallet/ }).check();
    for (const c of [/^Customer accepted the product terms/, /^Flag .*audit trail/]) {
      const box = page.getByRole('checkbox', { name: c });
      if (await box.isVisible().catch(() => false)) await box.check();
    }

    await btn(page, 'Create investment').click();
    await expect(btn(page, 'Create investment')).toBeVisible(); // blocked: no evidence / reason

    await addEvidence(page, 'EMAIL', email);
    await page.getByRole('textbox', { name: 'Reason for acting on behalf' }).fill('The customer has requested it.');
    await btn(page, 'Create investment').click();
    await expect(page.getByRole('link', { name: 'View investment' }).or(page.getByText(/submitted|pending approval|created/i).first())).toBeVisible();
  });

  test('withdraw on behalf (part of balance) raises a request with evidence @creates', async ({ page }) => {
    await openFirstInvestment(page, 'Active');
    await btn(page, 'Withdraw on behalf').click();
    await expect(page.getByRole('heading', { name: /Withdraw on the customer.s behalf/ })).toBeVisible();
    await page.getByRole('radio', { name: /^Part of the balance/ }).check();
    const amount = page.getByRole('textbox', { name: /^Amount/ });
    if (await amount.isVisible().catch(() => false)) await amount.fill('30000');
    await addEvidence(page, 'EMAIL', "We're aware of this, thanks");
    await page.getByRole('textbox', { name: 'Reason for acting on behalf' }).fill('We received the request to test this today.');
    await page.getByRole('checkbox', { name: /^Flag this withdrawal/ }).check();
    await btn(page, 'Raise withdrawal').click();
    await expect(btn(page, 'Raise withdrawal')).toBeHidden();
  });

  test('top up on behalf: evidence required, then raised; proposer withdraws it from the approval queue @creates', async ({ page }) => {
    await openFirstInvestment(page, 'Active');
    await btn(page, 'Top up on behalf').click();
    await page.getByRole('textbox', { name: /^Amount/ }).fill('40000');
    await page.getByRole('textbox', { name: 'Reason for acting on behalf' }).fill('Testing purpose');
    await page.getByRole('checkbox', { name: /^Flag this top-up/ }).check();
    await btn(page, 'Raise top-up').click();
    await expect(btn(page, 'Raise top-up')).toBeVisible(); // blocked without evidence
    await addEvidence(page, 'SUPPORT_TICKET', '1234567890');
    await btn(page, 'Raise top-up').click();
    const done = btn(page, 'Done');
    if (await done.isVisible().catch(() => false)) await done.click();

    // Since the 3 November update the proposer's own requests live under Pending Approvals › Created by me.
    await open(page, ROUTES.pendingApprovals);
    await page.getByRole('tab', { name: 'Created by me' }).click();
    const row = page.locator('tr', { hasText: 'Investment: Top-up' }).filter({ hasText: 'Pending' }).first();
    await row.getByRole('button', { name: 'Withdraw' }).click();
    await expect(page.getByRole('heading', { name: /^Withdraw pending action #\d+/ })).toBeVisible();
    await btn(page, 'Confirm withdrawal').click();
    await expect(page.getByRole('heading', { name: /^Withdraw pending action/ })).toBeHidden();
  });
});
