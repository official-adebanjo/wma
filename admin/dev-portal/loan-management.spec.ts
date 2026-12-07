import { test, expect } from '@playwright/test';
import { ROUTES, btn, closeModal, open, pageSize, pickFilter } from './support';

/** Loan Management — since the 30 Nov redesign: "Filter" panel (Status), "Book loan" modal, repayments drawer. */
test.describe('Dev portal › Loan Management', () => {
  test('applications: status filter options apply @smoke', async ({ page }) => {
    for (const s of ['Active', 'Approved', 'Pending', 'Overdue', 'Repaid', 'Declined', 'Rejected by customer']) {
      await open(page, ROUTES.loanApplications);
      await pickFilter(page, 'Status', s);
      await expect(page.getByRole('table').or(page.getByText(/no (loan )?applications/i)).first()).toBeVisible();
    }
    await pageSize(page).selectOption('50 per page');
  });

  // 30 Nov redesign: the Refresh button is gone; search narrows the list.
  test('applications: search narrows the list @smoke', async ({ page }) => {
    await open(page, ROUTES.loanApplications);
    // Search for whoever is on the first row (customer names stay out of this public repo).
    const firstCustomer = page.getByRole('row').nth(1).getByRole('link').first();
    await expect(firstCustomer).toBeVisible();
    const word = (await firstCustomer.innerText()).trim().split(/\s+/).filter((w) => w.length > 2 && !/^#|\d/.test(w)).pop() ?? '';
    await page.getByRole('textbox', { name: 'Search', exact: true }).fill(word);
    await page.keyboard.press('Enter');
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    await expect(page.getByRole('heading', { name: 'Loan applications' })).toBeVisible();
    await expect(page.getByRole('link', { name: new RegExp(word, 'i') }).first()).toBeVisible();
  });

  test('Book loan on behalf: product list, quote fields, cancel without booking @smoke', async ({ page }) => {
    await open(page, ROUTES.loanApplications);
    await btn(page, 'Book loan').click(); // renamed from "Book loan on behalf" (30 Nov)
    await expect(page.getByRole('heading', { name: 'Book a loan on behalf' })).toBeVisible();
    // The Tier 3 persona, from .env (customer details stay out of this public repo).
    const email = process.env.CUSTOMER_T3_EMAIL ?? '';
    const name = process.env.CUSTOMER_T3_NAME ?? '';
    test.skip(!email || !name, 'CUSTOMER_T3_EMAIL / CUSTOMER_T3_NAME not set in .env');
    await page.getByRole('textbox', { name: 'Customer', exact: true }).fill(email.split('@')[0]);
    await page.getByRole('button').filter({ hasText: new RegExp(name, 'i') }).first().click();
    const product = page.getByRole('combobox', { name: 'Loan product' });
    expect(await product.locator('option').count()).toBeGreaterThan(1);
    await product.selectOption({ index: 1 });
    await page.getByRole('textbox', { name: /^Amount/ }).fill('500000');
    await page.getByLabel(/^Duration/).fill('6');
    await expect(page.getByLabel(/^Interest rate/)).toBeVisible();
    await expect(page.getByLabel(/^Penalty interest rate/)).toBeVisible();
    // Deliberately not clicking "Book loan" — a re-run must never book a real loan.
    await btn(page, 'Cancel').click();
    await expect(page.getByRole('heading', { name: 'Book a loan on behalf' })).toBeHidden();
  });

  test('Loan repayments: open repayment history drawers @smoke', async ({ page }) => {
    await open(page, ROUTES.loanRepayments);
    const open1 = btn(page, 'Repayments');
    test.skip((await open1.count()) === 0, 'No loans with repayments');
    for (const i of [0, 1]) {
      if (i >= (await open1.count())) break;
      await open1.nth(i).click();
      await expect(page.getByRole('heading', { name: /^Repayments — .*Loan #\d+$/ })).toBeVisible();
      await closeModal(page);
    }
  });

  test('Payroll reconciliation page loads @smoke', async ({ page }) => {
    await open(page, ROUTES.payroll);
    await expect(page.getByRole('heading').nth(1)).toBeVisible();
  });
});
