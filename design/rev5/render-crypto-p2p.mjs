import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(process.env.PLAYWRIGHT_PATH ? join(process.env.PLAYWRIGHT_PATH, "x.js") : import.meta.url);
const { chromium } = require("playwright-core");
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
const out = join(here, "screenshots");
const errors = [];
const number = (s) => Number(s.replaceAll(/[^0-9.−-]/g, "").replace("−", "-"));
const texts = (locator) => locator.allTextContents();

async function verifyCrypto(page) {
  const rows = page.locator("#holdings tr:not(.sub-row)");
  assert.equal(await rows.count(), 2);
  let total = 0, gain = 0;
  for (const row of await rows.all()) {
    const [units, price, value, share, cost, unrealised] = await texts(row.locator("td"));
    total += number(value);
    gain += number(unrealised);
    assert.equal(Math.round(number(units) * number(price)), number(value));
    assert.equal(Math.round(number(units) * (number(price) - number(cost))), number(unrealised));
    assert.equal(Math.round(number(value) / 1033300 * 100), number(share));
  }
  assert.equal(total, 1033300);
  assert.equal(gain, number(await page.locator("#gain").innerText()));
  const custody = (await texts(page.locator("#locations .entry-price > span"))).map(number);
  assert.deepEqual(custody, [309990, 578648, 144662]);
  for (const button of await rows.getByRole("button").all()) {
    await button.click();
    assert.equal(await page.locator("#holdings .sub-row:visible").count(), 2);
    await button.click();
  }
  for (const [label, count] of [["1Y", 12], ["5Y", 60], ["3Y", 36]]) {
    await page.getByRole("button", { name: label, exact: true }).click();
    assert.equal(await page.locator("#monthly .hit").count(), count);
  }
}

async function verifyP2P(page) {
  const values = [];
  for (const row of await page.locator("#balances tr").all()) {
    const [sek, eur, reported] = (await texts(row.locator("td"))).map(number);
    assert.equal(Math.round(sek + eur * 10.964), reported);
    values.push(reported);
  }
  const [cash, principal, impairment, book] = values;
  assert.equal(cash + principal + impairment, book);
  assert.equal(book, 91300);
  assert.equal(number(await page.locator("#liquid").innerText()), cash);
  const [performing, late, inDefault] = (await texts(page.locator("#statuses dd"))).map(number);
  assert.equal(performing + late + inDefault, principal);
  assert.equal(late + inDefault, number(await page.locator("#overdue").innerText()));
  assert.equal((await texts(page.locator("#maturity dd span"))).reduce((a, v) => a + number(v), 0), performing);
  const [writtenOff, recovered, outstandingLoss] = (await texts(page.locator("#recovery .amount"))).map(number);
  assert.equal(writtenOff - recovered, outstandingLoss);
}

try {
  await mkdir(out, { recursive: true });
  for (const [type, width, capture] of [["crypto", 1440, true], ["p2p", 1440, true], ["p2p", 390, true], ["crypto", 390, false]]) {
    const desktop = width === 1440;
    const page = await browser.newPage({ viewport: { width, height: desktop ? 900 : 844 },
      reducedMotion: "reduce", hasTouch: !desktop, deviceScaleFactor: 1 });
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    await page.clock.setFixedTime(new Date("2026-11-27T13:36:08Z"));
    const stem = "account-" + type;
    await page.goto(pathToFileURL(join(here, stem + ".html")).href);
    await page.evaluate(() => document.fonts.ready);
    await page.locator("#monthly .hit").first().waitFor({ state: "attached" });
    assert.equal(await page.locator(".nav [aria-current]").innerText(), "Accounts");
    assert.equal(await page.locator(".breadcrumb a").last().getAttribute("href"), "accounts.html#" + type);
    assert.equal(await page.locator(".dot-field").count(), 1);
    assert.equal(number(await page.locator("#value").innerText()), await page.evaluate((key) => LATEST.v[key], type));
    const layout = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }));
    assert.equal(layout.width, width, stem + " page width");
    if (desktop) assert(layout.height <= 900, stem + " desktop height: " + layout.height);
    if (capture) await page.screenshot({ path: join(out, stem + "-" + width + ".png"), fullPage: !desktop });
    if (type === "crypto") await verifyCrypto(page);
    else await verifyP2P(page);
    const plot = page.locator("#monthly");
    await plot.focus();
    await page.keyboard.press("End");
    assert.match(await page.getByRole("status").innerText(), /November 2026/);
    await page.keyboard.press("ArrowLeft");
    assert.match(await page.getByRole("status").innerText(), /October 2026/);
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("status").isVisible(), false);
    if (!desktop) {
      await plot.locator(".hit").last().tap();
      assert.match(await page.getByRole("status").innerText(), /November 2026/);
    }
    console.log(stem + " at " + width + "px: verified");
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
