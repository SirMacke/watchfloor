import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(process.env.PLAYWRIGHT_PATH ? join(process.env.PLAYWRIGHT_PATH, "x.js") : import.meta.url);
const { chromium } = require("playwright-core");
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true });
const output = join(here, "screenshots");
const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };
const compact = { width: 320, height: 820 };
const errors = [];
const checksOnly = process.argv.includes("--check-only");

async function open(stem, viewport) {
  const page = await browser.newPage({
    viewport, deviceScaleFactor: 1, reducedMotion: "reduce", hasTouch: viewport !== desktop,
  });
  page.on("pageerror", (error) => errors.push(stem + ": " + error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(stem + ": " + message.text());
  });
  await page.clock.setFixedTime(new Date("2026-11-27T13:36:08Z"));
  await page.goto(pathToFileURL(join(here, stem + ".html")).href);
  await page.evaluate(() => document.fonts.ready);
  await page.locator(".account-plot .hit").first().waitFor({ state: "attached" });
  return page;
}

async function assertLayout(page, viewport) {
  const geometry = await page.evaluate(() => {
    const root = document.documentElement;
    const primary = document.querySelector(".chart-number").getBoundingClientRect();
    const secondary = document.querySelector(".account-secondary").getBoundingClientRect();
    return {
      horizontal: root.scrollWidth - root.clientWidth,
      vertical: root.scrollHeight - root.clientHeight,
      overlap: primary.right - secondary.left,
      tables: [...document.querySelectorAll(".account-table-wrap")].map((wrap) => wrap.scrollWidth - wrap.clientWidth),
    };
  });
  assert(geometry.horizontal <= 0, "Page overflow: " + JSON.stringify(geometry));
  assert(geometry.overlap <= 0, "Primary and secondary amounts overlap: " + JSON.stringify(geometry));
  assert(geometry.tables.every((overflow) => overflow <= 1), "Table overflow: " + JSON.stringify(geometry));
  if (viewport === desktop) assert(geometry.vertical <= 0, "Desktop exceeds one screen: " + JSON.stringify(geometry));
  assert.equal(await page.locator(".nav [aria-current]").innerText(), "Accounts");
  assert.equal(await page.locator(".dot-field").evaluate((field) => field.style.getPropertyValue("--dot-x1")), "0.00px");
}

async function assertPhysical(page, viewport) {
  assert.equal(await page.locator("#asset-value").innerText(), "81\u00a0500");
  assert.match(await page.locator("#asset-cost").innerText(), /229\s000SEK/);
  assert.equal(await page.locator("#register-rows tr").count(), 5);
  assert.match(await page.locator("#comps-median").innerText(), /Median\s+3\s400/);
  assert.match(await page.locator("#event-list").innerText(), /41\s000\s+\+3\s000 gain/);
  const sum = await page.locator("#register-rows td:last-child").evaluateAll((cells) =>
    cells.reduce((total, cell) => total + Number(cell.lastChild.textContent.replace(/\s/g, "")), 0));
  assert.equal(sum, 81500);
  assert.equal(await page.locator(".account-plot .hit").count(), 60);
  assert.equal(await page.getByRole("link", { name: "RTX 3080 resale comps" }).getAttribute("href"), "#comps");
  const december = page.locator('.hit[data-month="2025-12"]');
  if (viewport === phone) await december.tap();
  else await december.hover();
  await page.getByRole("status").waitFor({ state: "visible" });
  assert.match(await page.getByRole("status").innerText(), /December 2025[\s\S]*Sold\s+41\s000 SEK/);
  await page.getByRole("button", { name: "1Y" }).click();
  assert.equal(await page.locator(".account-plot .hit").count(), 12);
}

async function assertBank(page) {
  assert.equal(await page.locator("#bank-value").innerText(), "485\u00a0100");
  assert.match(await page.locator("#pocket-total").innerText(), /485\s100/);
  assert.deepEqual(await page.locator("#pocket-rows th").allTextContents(), ["SEK", "EUR", "USD"]);
  assert.equal(await page.locator("[data-transfer]").count(), 2);
  assert.equal(await page.locator(".consent time").getAttribute("datetime"), "2026-12-20");
  await page.getByRole("button", { name: "3Y" }).click();
  assert.equal(await page.locator(".account-plot .hit").count(), 36);
}

async function assertKeyboard(page, value) {
  const tip = page.getByRole("status");
  await page.locator("#account-history").focus();
  await page.keyboard.press("End");
  assert.match(await tip.innerText(), /November 2026/);
  assert.match(await tip.innerText(), value);
  await page.keyboard.press("ArrowLeft");
  assert.match(await tip.innerText(), /October 2026/);
  await page.keyboard.press("Escape");
  assert.equal(await tip.isVisible(), false);
}

try {
  await mkdir(output, { recursive: true });
  for (const [stem, viewport, capture] of [
    ["account-physical", desktop, true],
    ["account-bank", desktop, true],
    ["account-physical", phone, true],
    ["account-bank", phone, false],
    ["account-physical", compact, false],
    ["account-bank", compact, false],
  ]) {
    const page = await open(stem, viewport);
    await assertLayout(page, viewport);
    if (capture && !checksOnly) {
      await page.screenshot({
        path: join(output, stem + "-" + viewport.width + ".png"), fullPage: viewport === phone,
      });
    }
    if (capture) {
      if (stem === "account-physical") {
        await assertPhysical(page, viewport);
        await assertKeyboard(page, /81\s500 SEK/);
      } else {
        await assertBank(page);
        await assertKeyboard(page, /485\s100 SEK/);
      }
    }
    await page.close();
    console.log(stem + " · " + viewport.width + "px · passed");
  }
  assert.deepEqual(errors, [], "Browser errors");
} finally {
  await browser.close();
}
