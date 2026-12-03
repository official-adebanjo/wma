import { $, $$, browser, driver, expect } from '@wdio/globals';
import type { ChainablePromiseElement } from 'webdriverio';
import Decimal from 'decimal.js';
import { parseNaira } from '../../shared/calc/money';
import { LIVE_IDS, liveSelector } from './live-ids';

/**
 * Selector strategy.
 *
 * Every element is addressed by a stable test ID (React Native `testID` / Flutter `Key` /
 * native accessibilityIdentifier). The IDs used in screen objects form the contract the
 * mobile developers implement — see docs/SELECTOR-CONTRACT.md. Convention:
 *     <module>.<screen>.<element>          e.g. rwin.booking.deposit.input
 *
 * `byId` resolves to accessibility id (`~id`) which works on both iOS and Android when the
 * app maps testID → accessibilityIdentifier / content-desc. If the Android build maps testID
 * to resource-id instead, set MOBILE_ID_STRATEGY=resource-id.
 */
export function byId(testId: string): ChainablePromiseElement {
  if (driver.isAndroid && LIVE_IDS[testId]) return $(liveSelector(LIVE_IDS[testId]));
  if (driver.isAndroid && process.env.MOBILE_ID_STRATEGY === 'resource-id') {
    return $(`android=new UiSelector().resourceIdMatches(".*${testId.replace(/\./g, '\\\\.')}$")`);
  }
  return $(`~${testId}`);
}

/** Every element matching a test ID (rows in a list). */
export function allById(testId: string) {
  if (driver.isAndroid && LIVE_IDS[testId]) return $$(liveSelector(LIVE_IDS[testId]));
  if (driver.isAndroid && process.env.MOBILE_ID_STRATEGY === 'resource-id') {
    return $$(`android=new UiSelector().resourceIdMatches(".*${testId.replace(/\./g, '\\\\.')}$")`);
  }
  return $$(`~${testId}`);
}

/** Visible-text lookup for copy assertions (copy is "EXAMPLE COPY (NOT FINAL)" — prefer partial matches). */
export function byText(text: string): ChainablePromiseElement {
  return driver.isAndroid
    ? $(`android=new UiSelector().textContains("${text.replace(/"/g, '\\"')}")`)
    : $(`-ios predicate string:label CONTAINS "${text.replace(/"/g, '\\"')}" OR value CONTAINS "${text.replace(/"/g, '\\"')}"`);
}

export abstract class BaseScreen {
  /** Root element whose presence proves the screen is shown. */
  protected abstract readonly root: string;

  async waitForShown(timeout = 20_000): Promise<this> {
    await byId(this.root).waitForDisplayed({ timeout });
    return this;
  }

  async isShown(): Promise<boolean> {
    return byId(this.root).isDisplayed().catch(() => false);
  }

  protected el(id: string) {
    return byId(id);
  }

  protected async tap(id: string): Promise<void> {
    const e = byId(id);
    await e.waitForDisplayed();
    // RN views carrying the testID are often not `clickable` themselves (the touchable is a
    // parent/child), and UiAutomator element clicks on them are dropped — tap the centre instead.
    if (driver.isAndroid && (await e.getAttribute('clickable')) !== 'true') {
      const { x, y, width, height } = await driver.getElementRect(await e.elementId);
      await driver.execute('mobile: clickGesture', { x: Math.round(x + width / 2), y: Math.round(y + height / 2) });
      return;
    }
    await e.click();
  }

  protected async type(id: string, value: string | number): Promise<void> {
    const e = byId(id);
    await e.waitForDisplayed();
    await e.clearValue();
    await e.setValue(String(value));
    await hideKeyboard();
  }

  protected async text(id: string): Promise<string> {
    const e = byId(id);
    await e.waitForDisplayed();
    return (await e.getText()).trim();
  }

  protected async amount(id: string): Promise<Decimal> {
    return parseNaira(await this.text(id));
  }

  protected async isEnabled(id: string): Promise<boolean> {
    const e = byId(id);
    await e.waitForDisplayed();
    return e.isEnabled();
  }

  protected async isChecked(id: string): Promise<boolean> {
    const e = byId(id);
    const attr = driver.isAndroid ? await e.getAttribute('checked') : await e.getAttribute('value');
    return attr === 'true' || attr === '1';
  }

  protected async exists(id: string, timeout = 3_000): Promise<boolean> {
    return byId(id).waitForDisplayed({ timeout }).then(() => true).catch(() => false);
  }

  async scrollTo(id: string, maxSwipes = 8): Promise<void> {
    // Down the page first, then back up: an earlier step may have left the page scrolled past it.
    for (const swipe of [swipeUp, swipeDown]) {
      for (let i = 0; i < maxSwipes; i++) {
        if (await byId(id).isDisplayed().catch(() => false)) return;
        await swipe();
      }
    }
    throw new Error(`Element ${id} not found after ${maxSwipes} swipes each way`);
  }

  async goBack(): Promise<void> {
    await this.tap('common.header.back');
  }
}

export async function hideKeyboard(): Promise<void> {
  if (await driver.isKeyboardShown().catch(() => false)) {
    await driver.hideKeyboard().catch(() => undefined);
  }
}

export async function swipeUp(): Promise<void> {
  const { width, height } = await driver.getWindowSize();
  await driver
    .action('pointer', { parameters: { pointerType: 'touch' } })
    .move({ x: Math.round(width / 2), y: Math.round(height * 0.75) })
    .down()
    .pause(100)
    .move({ duration: 400, x: Math.round(width / 2), y: Math.round(height * 0.3) })
    .up()
    .perform();
}

/** Scrolls back towards the top of the page. */
export async function swipeDown(): Promise<void> {
  const { width, height } = await driver.getWindowSize();
  await driver
    .action('pointer', { parameters: { pointerType: 'touch' } })
    .move({ x: Math.round(width / 2), y: Math.round(height * 0.3) })
    .down()
    .pause(100)
    .move({ duration: 400, x: Math.round(width / 2), y: Math.round(height * 0.75) })
    .up()
    .perform();
}

type TextBox = { text: string; l: number; t: number; r: number; b: number };

function decodeXml(s: string): string {
  return s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/**
 * Text that does not fit its card (a long plan name pushing an amount or rate badge off the card,
 * found 3 Dec 2026). UiAutomator reports bounds clipped at the card/screen edge, so the overflow
 * itself is invisible in the bounds; two signs of it are checked instead:
 *  - a value in a "label … value" row ends further right than the value right above/below it in
 *    the same card (values in a card share one right edge);
 *  - a short one-line text is squeezed into far less width than its characters need
 *    (normal text measures ≥ 0.29 px per character per px of line height; clipped text < 0.22).
 */
export function layoutSpillsIn(xml: string, screenWidth: number): string[] {
  const boxes: TextBox[] = [];
  for (const m of xml.matchAll(/<android\.widget\.TextView\b([^>]*?)\/?>/g)) {
    const attr = (n: string) => m[1].match(new RegExp(` ${n}="([^"]*)"`))?.[1] ?? '';
    const b = attr('bounds').match(/\d+/g)?.map(Number);
    const text = decodeXml(attr('text')).trim();
    if (text && b && b[2] > b[0] && b[3] > b[1]) boxes.push({ text, l: b[0], t: b[1], r: b[2], b: b[3] });
  }
  const out: string[] = [];
  const show = (x: TextBox) => `"${x.text.slice(0, 50)}"`;
  // Rows: exactly two texts side by side — a label on the left, a value on the right (tab bars have more).
  const sameRow = (x: TextBox, v: TextBox) => Math.min(x.b, v.b) - Math.max(x.t, v.t) > 0;
  const values = boxes.filter((v) => {
    const row = boxes.filter((x) => x !== v && sameRow(x, v));
    return v.r > screenWidth * 0.6 && row.length === 1 && row[0].r <= v.l + 2 && row[0].l < screenWidth / 2;
  });
  for (const v of values) {
    const near = values.filter((o) => o !== v && Math.abs((o.t + o.b) / 2 - (v.t + v.b) / 2) < 160);
    const edge = near.length ? Math.min(...near.map((o) => o.r)) : v.r;
    if (v.r > edge + 6) out.push(`${show(v)} ends at ${v.r}px; the value next to it ends at ${edge}px`);
  }
  // Wrapped (multi-line) text is laid out correctly by definition; only one-line text can be squeezed.
  const heights = boxes.map((x) => x.b - x.t).sort((a, b) => a - b);
  const lineHeight = heights[Math.floor(heights.length / 2)] ?? 0;
  for (const x of boxes) {
    const chars = [...x.text].length;
    const ratio = (x.r - x.l) / (chars * (x.b - x.t));
    const oneLine = x.b - x.t <= lineHeight * 1.6;
    if (chars >= 4 && oneLine && x.r - x.l < screenWidth / 2 && ratio < 0.22 && !out.some((s) => s.startsWith(show(x)))) {
      out.push(`${show(x)} is squeezed into ${x.r - x.l}px (cut off)`);
    }
  }
  return out;
}

/** Texts on the current screen that spill out of their card — see layoutSpillsIn. */
export async function layoutSpills(): Promise<string[]> {
  const { width } = await driver.getWindowSize();
  return layoutSpillsIn(await driver.getPageSource(), width);
}

/** Reusable assertion for "two-clause" inline errors used throughout the specs. */
export async function expectInlineError(fieldTestId: string, contains: string | RegExp): Promise<void> {
  const err = byId(`${fieldTestId}.error`);
  await err.waitForDisplayed();
  if (typeof contains === 'string') await expect(err).toHaveText(expect.stringContaining(contains));
  else await expect(err).toHaveText(contains);
}

export { browser, driver, expect };
