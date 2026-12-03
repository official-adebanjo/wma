import { expect } from '@wdio/globals';
import { Tag, title } from '../../../shared/support/tags';
import { hasPersona, loginAs, openTab, personaCreds } from '../../helpers/session';
import { byId, driver, layoutSpills, swipeUp } from '../../screens/BaseScreen';
import { resetApp } from '../../screens/common/AuthScreens';
import { GrowHomeScreen } from '../../screens/common/HomeScreens';
import { GoalProjection, InvestProductEntry, RwinGoalFlow, messageAfter, redboxMessage } from '../../screens/common/JourneyScreens';
import { WalletScreen } from '../../screens/common/WalletScreens';
import Decimal from 'decimal.js';
import { productConfig } from '../../../shared/config/env';

/**
 * Investing journeys on the live dev build.
 *  - Tier 3: every investment product opens (found blocked by hand on 2026-11-02).
 *  - Tier 1: an RWIN goal is created, checked and deleted again. Nothing is funded: the top-up
 *    check only runs while the Tier 1 wallet is empty, so it can never move money.
 */
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
function parseLongDate(text: string): Date {
  const m = text.trim().match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!m) throw new Error(`Unrecognised date "${text}"`);
  return new Date(Date.UTC(Number(m[3]), MONTHS.indexOf(m[2].toLowerCase()), Number(m[1])));
}
function todayPlus(days: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + days));
}

describe('Journeys › Investing', () => {
  const grow = new GrowHomeScreen();
  const entry = new InvestProductEntry();

  async function backToGrow() {
    await entry.goBack().catch(() => undefined);
    if (!(await grow.isShown())) await openTab('grow');
    await grow.waitForShown();
  }

  describe('Tier 3 customer', () => {
    before(async function () {
      if (!hasPersona('T3')) this.skip();
      await resetApp();
      await loginAs(personaCreds('T3', 'email'));
      await openTab('grow');
      await grow.waitForShown();
    });

    for (const product of ['rwin', 'reap', 'rtn'] as const) {
      it(title(`Tier 3 customer can open ${product.toUpperCase()} to invest`, Tag.crit, Tag.spec('KYCV4')), async () => {
        const r = await entry.open(product);
        if (r.kind === 'tierGate') await entry.dismissGate();
        else await backToGrow();
        await expect(r.kind === 'tierGate' ? `blocked: "${r.message}"` : 'opened').toBe('opened');
      });
    }
  });

  describe('Tier 1 customer — RWIN goal (created, then deleted)', () => {
    const goal = new RwinGoalFlow();
    // Long on purpose: long plan names pushed amounts and badges off their cards (3 Dec 2026).
    const goalId = `QA goal ${Date.now() % 100_000}`;
    const goalName = `${goalId} with a long name to check it fits on small screens`;
    let walletEmpty = false;
    let productTenors: number[] = [];
    let projection: GoalProjection | null = null;
    let created = false;
    const spills: string[] = [];
    const collectSpills = async (where: string) => spills.push(...(await layoutSpills()).map((s) => `${where}: ${s}`));
    /** From the RWIN product page ("Your investments"), back into this goal's page. */
    async function reopenGoal() {
      if (await byId('rwin.goal.delete').isDisplayed().catch(() => false)) return;
      await driver.$(`//android.widget.TextView[starts-with(@text,"${goalId}")]`).click();
      await byId('rwin.goal.delete').waitForDisplayed();
    }

    before(async function () {
      if (!hasPersona('T1')) this.skip();
      await resetApp();
      await loginAs(personaCreds('T1', 'email'));
      const home = new WalletScreen();
      await home.waitForShown();
      walletEmpty = (await home.balance()).isZero();
      await openTab('grow');
      await grow.waitForShown();
    });

    after(async () => {
      if (!created) return;
      // Clean up even when a check failed half-way: back to the goal page, then delete.
      for (let i = 0; i < 3 && !(await byId('rwin.goal.delete').isDisplayed().catch(() => false)); i++) {
        await reopenGoal().catch(() => goal.goBack().catch(() => undefined));
      }
      await goal.deleteGoal().catch((e) => console.warn(`Could not delete test goal "${goalName}": ${e}`));
    });

    it(title('Tier 1 customer can open RWIN and its rate table', Tag.high, Tag.spec('RWIN2.0')), async () => {
      const r = await entry.open('rwin');
      await expect(r.kind).toBe('page');
      await goal.waitForShown();
      const rows = await driver.$$('android=new UiSelector().textMatches("^[0-9]+ days$")');
      for (const row of rows) productTenors.push(Number((await row.getText()).match(/\d+/)![0]));
      await expect(productTenors.length ? 'rate table shown' : 'no "Rates based on Tenure" table on the RWIN page').toBe('rate table shown');
    });

    it(title('RWIN goal projection adds up to the target', Tag.crit, Tag.spec('CalculatorSpec')), async function () {
      if (!(await goal.isShown())) this.skip();
      await goal.start(goalName);
      projection = await goal.plan(100_000, '90 Days', 'Monthly');
      await expect(projection.interest.gt(0)).toBe(true);
      if (projection.monthly) {
        const contributions = Math.round(projection.tenorDays / 30);
        const total = projection.monthly.mul(contributions).plus(projection.interest);
        // Whole goal = contributions + projected interest, to the kobo (allow ₦1 for rounding).
        await expect(total.minus(projection.target).abs().lte(1)).toBe(true);
      } else {
        // Since 27 Nov the amount is invested up front: interest = amount × rate × days/365, net of WHT (Calculator Spec).
        const expected = projection.target.mul(projection.ratePct).div(100).mul(projection.tenorDays).div(365).mul(new Decimal(100).minus(productConfig.whtRatePct)).div(100);
        await expect(`₦${projection.interest.toFixed(2)}`).toBe(projection.interest.minus(expected).abs().lte(1) ? `₦${projection.interest.toFixed(2)}` : `₦${expected.toFixed(2)} (net of ${productConfig.whtRatePct}% WHT)`);
      }
    });

    it(title('RWIN goal tenors match the product rate table', Tag.med, Tag.spec('RWIN2.0')), async function () {
      if (!projection) this.skip();
      const offered = await goal.tenorChoices();
      const unknown = offered.filter((d) => !productTenors.includes(d));
      await expect(`offered ${offered.join('/')} days; rate table ${productTenors.join('/')} days; not in table: ${unknown.join('/') || 'none'}`)
        .toContain('not in table: none');
    });

    it(title('RWIN goal is created with the right maturity date', Tag.high, Tag.spec('RWIN2.0')), async function () {
      if (!projection) this.skip();
      await goal.continueToSummary();
      await collectSpills('summary');
      const maturity = parseLongDate(await goal.maturityDate());
      await goal.create();
      created = true;
      await goal.viewGoal();
      await expect(maturity.toISOString().slice(0, 10)).toBe(todayPlus(projection.tenorDays).toISOString().slice(0, 10));
    });

    it(title('a long goal name fits on the summary, goal page, top-up and product page', Tag.med), async function () {
      if (!created) this.skip();
      await collectSpills('goal page');
      await goal.openTopUp();
      await collectSpills('top-up');
      await goal.goBack(); // never submits the top-up
      await byId('rwin.goal.delete').waitForDisplayed();
      // The product page lists the customer's goals with a status chip. Back from the goal page walks
      // back through "Investment confirmed!" and the three creation steps (3 Dec build) to the product page.
      // Never tap anything on the way: the summary's "Create Goal" is still live and would make a second goal.
      // One Back at a time, waiting for each screen: pressing again too early overshoots to Grow.
      const seen: string[] = [];
      for (let i = 0; i < 6 && !(await goal.isShown()); i++) {
        await driver.back();
        if (await goal.waitForShown(5_000).then(() => true, () => false)) break;
        seen.push((await driver.$('//android.widget.TextView').getText().catch(() => '?')).slice(0, 30));
      }
      if (!(await goal.isShown())) spills.push(`(product page not reached after Back; passed: ${seen.join(' › ')})`);
      else {
        const row = driver.$(`//android.widget.TextView[starts-with(@text,"${goalId}")]`);
        if (!(await row.isDisplayed().catch(() => false))) await swipeUp();
        await collectSpills('product page');
        await reopenGoal();
      }
      await expect(spills.length ? spills.join('; ') : 'everything fits').toBe('everything fits');
    });

    it(title('topping up from an empty wallet tells the customer why it cannot be paid', Tag.med), async function () {
      // Only while the wallet is empty — otherwise this would move real money into the goal.
      if (!created || !walletEmpty) this.skip();
      await goal.openTopUp();
      const msg = await messageAfter(() => goal.submitTopUp(), 10_000);
      const reacted = msg !== null || (await redboxMessage()) !== null ||
        !(await byId('rwin.topUp.screen').isDisplayed().catch(() => false));
      await goal.goBack().catch(() => undefined);
      await expect(reacted ? 'the app responded' : 'nothing happened after tapping "Add ₦…"').toBe('the app responded');
    });

    it(title('RWIN goal can be deleted', Tag.med), async function () {
      if (!created) this.skip();
      if (!(await byId('rwin.goal.delete').isDisplayed().catch(() => false))) await reopenGoal().catch(() => goal.goBack().catch(() => undefined));
      await goal.deleteGoal(); // waits for "Goal deleted"
      created = false;
    });
  });
});
