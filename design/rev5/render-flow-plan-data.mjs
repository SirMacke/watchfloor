import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(process.env.PLAYWRIGHT_PATH ? join(process.env.PLAYWRIGHT_PATH, "loader.cjs") : import.meta.url);
const { chromium } = require("playwright-core");
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true });
const errors = [];
const checksOnly = process.argv.includes("--check-only");

async function checkFlow(page) {
  const selector = page.getByRole("combobox", { name: "Spending tag" });
  assert.equal(await page.locator("#rate").textContent(), "50.9%");
  assert.match(await page.locator("#tag-sum").textContent(), /42\s100 SEK/);
  assert.equal(await page.locator("[data-tagged-cost]").count(), 3);
  assert.equal(await page.locator(".category-row").count(), 6);
  await selector.selectOption("holiday");
  assert.match(await page.locator("#tag-sum").textContent(), /32\s900 SEK/);
  assert.match(await page.locator("#chart-window").textContent(), /Oct 2025/);
  await page.locator("#flow-chart").focus();
  await page.keyboard.press("Home");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  assert.match(await page.getByRole("status").innerText(), /February 2025[\s\S]*Incomplete/);
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("status").isVisible(), false);
  await selector.selectOption("");
  assert.equal(await page.locator("[data-tagged-cost]").count(), 0);
}
async function checkPlan(page) {
  const baseline = page.locator("#base-fi");
  const initial = await baseline.textContent();
  const initialWorth = await page.locator("#endpoints dd").first().textContent();
  assert.notEqual(initial, await page.locator("#case-fi").textContent());
  assert.equal(await page.locator("#input-income").inputValue(), "51083");
  assert.equal(await page.locator("#input-spending").inputValue(), "25058");
  await page.getByRole("button", { name: "Nominal" }).click();
  assert.equal(await baseline.textContent(), initial);
  assert.notEqual(await page.locator("#endpoints dd").first().textContent(), initialWorth);
  await page.locator("#input-income").fill("90000");
  assert.notEqual(await baseline.textContent(), initial);
  await page.getByRole("button", { name: "Reset" }).click();
  assert.equal(await baseline.textContent(), initial);
  await page.locator("#plan-chart").focus();
  await page.keyboard.press("End");
  assert.match(await page.getByRole("status").innerText(), /Dec 2040[\s\S]*Downside[\s\S]*Upside/);
}
async function checkData(page) {
  assert.equal(await page.locator("#sources tr").count(), 10);
  assert.equal(await page.locator(".reconcile").count(), 16);
  assert.match(await page.locator("#close-count").textContent(), /9 \/ 16/);
  await page.getByLabel("Coverage year").selectOption("2022");
  assert.equal(await page.locator("td .unknown").count(), 2);
  assert(await page.locator("td .backfill").count() > 0);
  await page.getByLabel("Coverage year").selectOption("2026");
  assert.equal(await page.locator("td .incomplete").count(), 1);
  await page.getByRole("button", { name: "Review · Company books" }).click();
  assert.match(await page.locator("dialog").innerText(), /Demo Konsult AB/);
  await page.keyboard.press("Escape");
  for (const [name, action] of [["Demo Bank", "Simulate login"], ["Demo P2P", "Import demo statement"]]) {
    await page.locator("#sources tr").filter({ has: page.getByRole("rowheader", { name: new RegExp(name) }) }).getByRole("button").click();
    await page.getByRole("button", { name: action }).click();
  }
  for (const input of await page.locator(".reconcile").all()) await input.check();
  await page.getByRole("button", { name: "Close month" }).click();
  assert.equal(await page.locator("#month-state").textContent(), "Closed");
  assert.equal(await page.locator(".reconcile").count(), 0);
}

try {
  for (const [stem, label, width] of [["cashflow","Cash flow",1440],["planning","Planning",1440],["data","Data",1440],["cashflow","Cash flow",390]]) {
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 }, reducedMotion: "reduce", hasTouch: width === 390, deviceScaleFactor: 1 });
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await page.clock.setFixedTime(new Date("2026-11-27T13:36:08Z"));
    await page.goto(pathToFileURL(join(here, stem + ".html")).href);
    await page.evaluate(() => document.fonts.ready);
    await page.locator(stem === "data" ? ".reconcile" : ".plot svg .hit").first().waitFor({ state: "attached" });
    assert.equal(await page.locator(".nav [aria-current]").textContent(), label);
    const size = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
    assert.equal(size[0], width);
    if (width === 1440) assert(size[1] <= 900, stem + " exceeds desktop height: " + size[1]);
    if (!checksOnly) await page.screenshot({ path: join(here, "screenshots", stem + "-" + width + ".png"), fullPage: width === 390 });
    if (stem === "cashflow") await checkFlow(page);
    else if (stem === "planning") await checkPlan(page);
    else await checkData(page);
    console.log(stem + " " + size.join("×") + " · passed");
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
