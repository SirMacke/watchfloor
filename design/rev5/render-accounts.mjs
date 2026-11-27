import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(process.env.PLAYWRIGHT_PATH ? join(process.env.PLAYWRIGHT_PATH, "x.js") : import.meta.url);
const { chromium } = require("playwright-core");
const output = join(here, "screenshots");
const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };
const narrow = { width: 320, height: 820 };
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true });
const errors = [];

async function visit(file, viewport) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1, reducedMotion: "reduce", hasTouch: viewport.width <= 390 });
  page.on("pageerror", (error) => errors.push(file + ": " + error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(file + ": " + message.text());
  });
  await page.clock.setFixedTime(new Date("2026-11-27T13:36:08Z"));
  await page.goto(pathToFileURL(join(here, file)).href);
  await page.evaluate(() => document.fonts.ready);
  await page.locator(file === "accounts.html" ? ".account-row" : ".broker-column").first().waitFor();
  const { width, height } = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
  }));
  assert(width <= viewport.width, file + " horizontal overflow at " + viewport.width + "px");
  if (viewport === desktop) assert(height <= viewport.height, file + " vertical overflow at 1440×900");
  console.log(file + " at " + viewport.width + "px · height " + height + "px");
  return page;
}

async function checkAccounts(page) {
  const expected = await page.evaluate(() => [LATEST.v.cash, LATEST.v.broker, LATEST.v.company, LATEST.v.p2p, LATEST.v.physical, LATEST.v.crypto, -LATEST.loan]);
  const actual = await page.locator(".register-group").evaluateAll((groups) => groups.map((group) => ({
    total: Number(group.querySelector("[data-total]").dataset.total),
    rows: Array.from(group.querySelectorAll("[data-value]"), (row) => Number(row.dataset.value)),
  })));
  assert.deepEqual(actual.map(({ total }) => total), expected);
  for (const { total, rows } of actual) assert.equal(rows.reduce((sum, value) => sum + value, 0), total);
  assert.equal(await page.locator(".account-row .account-trend").count(), 16);
  assert.equal(await page.locator(".account-row .lamp").count(), 16);
  assert.equal(await page.locator(".account-native").count(), 4);
  assert.equal(await page.locator("#companies a[href='company.html']").count(), 1);
  assert.equal(await page.locator(".nav [aria-current=page]").innerText(), "Accounts");
  assert.deepEqual(new Set(await page.locator(".account-register a").evaluateAll((links) => links.map((link) => link.getAttribute("href").split("#")[0]))),
    new Set(["account-bank.html", "account-broker.html", "company.html", "account-p2p.html", "account-physical.html", "account-crypto.html"]));
}

async function checkBroker(page) {
  assert.equal(await page.locator(".nav [aria-current=true]").innerText(), "Accounts");
  assert.equal(await page.locator(".breadcrumb a").last().getAttribute("href"), "accounts.html#brokerage");
  const positions = await page.locator("#broker-holdings tbody tr").evaluateAll((rows) => rows.map((row) => Number(row.cells[3].textContent.replace(/\s/g, ""))));
  const total = Number((await page.locator("#broker-value").textContent()).replace(/\s/g, ""));
  assert.equal(positions.reduce((sum, amount) => sum + amount, 0), total);
  const inputs = await page.locator("#tax-quarters td").allTextContents();
  const sum = inputs.reduce((acc, field) => acc + Number(field.replace(/\s/g, "")), 0);
  const tax = Number((await page.locator("#tax-estimate").textContent()).replace(/\s/g, ""));
  assert.equal(tax, Math.round((sum / 4 - 300_000) * .0355 * .30));
  assert.equal(await page.locator(".broker-column").count(), 36);
  const plot = page.locator("#broker-history");
  const tooltip = page.getByRole("status");
  await plot.focus();
  await plot.press("End");
  assert.match(await tooltip.innerText(), /November 2026\s+Open\s+1\s728\s600 SEK/);
  await plot.press("ArrowLeft");
  assert.match(await tooltip.innerText(), /October 2026/);
  await plot.press("Escape");
  assert.equal(await tooltip.isVisible(), false);
  await page.getByRole("button", { name: "1Y" }).click();
  assert.equal(await page.locator(".broker-column").count(), 12);
  await plot.locator(".hit").last().hover();
  assert.match(await tooltip.innerText(), /November 2026/);
  await page.getByRole("button", { name: "5Y" }).click();
  assert.equal(await page.locator(".broker-column").count(), 60);
}

try {
  await mkdir(output, { recursive: true });
  for (const [file, name, viewport] of [
    ["accounts.html", "accounts-1440", desktop],
    ["accounts.html", "accounts-390", phone],
    ["account-broker.html", "account-broker-1440", desktop],
  ]) {
    const page = await visit(file, viewport);
    await page.screenshot({ path: join(output, name + ".png"), fullPage: viewport === phone });
    if (file === "accounts.html") {
      await checkAccounts(page);
      if (viewport === desktop) {
        await page.locator("#brokerage a").click();
        assert.match(page.url(), /account-broker\.html$/);
        await page.getByRole("link", { name: "Brokerage", exact: true }).click();
        assert.match(page.url(), /accounts\.html#brokerage$/);
        assert.equal(await page.locator(":target").getAttribute("id"), "brokerage");
        await page.locator("#companies a").click();
        await page.getByRole("link", { name: "Companies", exact: true }).click();
        assert.match(page.url(), /accounts\.html#companies$/);
        assert.equal(await page.locator(":target").getAttribute("id"), "companies");
      }
    } else {
      await checkBroker(page);
    }
    await page.close();
  }
  for (const [file, viewport] of [["accounts.html", narrow], ["account-broker.html", phone], ["account-broker.html", narrow]]) {
    const page = await visit(file, viewport);
    if (file === "account-broker.html") {
      await page.locator("#broker-history .hit").last().tap();
      assert.match(await page.getByRole("status").innerText(), /November 2026/);
    }
    await page.close();
  }
  assert.deepEqual(errors, [], "Browser errors");
  console.log("Account totals, drill-down, chart navigation, holdings and tax verified.");
} finally {
  await browser.close();
}
