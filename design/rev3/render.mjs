import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(process.env.PLAYWRIGHT_PATH ? join(process.env.PLAYWRIGHT_PATH, "x.js") : import.meta.url);
const { chromium } = require("playwright-core");
const desk = { width: 1440, height: 900 }, tv = { width: 1920, height: 1080 }, phone = { width: 390, height: 844 };
const shots = [
  ["overview-1440", "overview.html", desk],
  ["overview-tag-1440", "overview.html", desk, { tag: true }],
  ["wall-1920", "overview.html?wall", tv],
  ["company-1440", "company.html", desk],
  ["phone-390", "overview.html", phone, { fullPage: true }],
];
const output = join(here, "screenshots");
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true });
const errors = [];
const checksOnly = process.argv.includes("--check-only");
const pageFor = async (file, viewport) => {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1, reducedMotion: "reduce", hasTouch: viewport === phone });
  page.on("pageerror", (error) => errors.push(file + ": " + error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(file + ": " + message.text());
  });
  await page.clock.setFixedTime(new Date("2026-11-27T13:36:08Z"));
  await page.goto(new URL(file, pathToFileURL(here + "/")).href);
  await page.evaluate(() => document.fonts.ready);
  await page.locator(".plot > svg > :first-child").first().waitFor({ state: "attached" });
  return page;
};

async function assertViewport(page, fitsHeight) {
  const geometry = await page.evaluate(() => {
    const root = document.documentElement;
    return [root.scrollWidth - root.clientWidth, root.scrollHeight - root.clientHeight,
      ...Array.from(document.querySelectorAll(".metric")).map((tile) =>
        Math.ceil(tile.querySelector(".number").getBoundingClientRect().right - tile.getBoundingClientRect().right)
      ),
      ...Array.from(document.querySelectorAll(".class-segment")).map((bar) => bar.getBBox().width),
    ];
  });
  assert(geometry[0] <= 0, "Horizontal overflow: " + geometry[0]);
  if (fitsHeight) assert(geometry[1] <= 0, "Vertical overflow: " + geometry[1]);
  if (page.url().includes("overview")) {
    assert(geometry.slice(2, 6).every((value) => value <= 0), "A metric number exceeds its tile");
    assert(geometry.slice(6).every((width) => width <= 24.01), "A chart column exceeds 24px");
  }
}

async function assertContrast(page) {
  const failures = await page.evaluate(() => {
    const numberColor = (value) => value.match(/[0-9.]+/g).map(Number);
    const luminance = (value) => numberColor(value).slice(0, 3).map((channel) => {
      const c = channel / 255;
      return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
    }).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
    const opaque = (value) => {
      const parts = numberColor(value);
      return parts.length === 3 || parts.at(-1) === 1;
    };
    const results = [];
    for (const element of document.querySelectorAll("body *")) {
      const text = element.matches("select") ? element.selectedOptions[0].textContent :
        Array.from(element.childNodes).find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim())?.textContent;
      if (!text || !element.getClientRects().length || element.matches("title, option")) continue;
      const style = getComputedStyle(element);
      if (style.visibility === "hidden") continue;
      const isSVG = element instanceof SVGElement;
      const light = luminance(isSVG ? style.fill : style.color);
      let background = element;
      while (background && !opaque(getComputedStyle(background).backgroundColor)) background = background.parentElement;
      const dark = luminance(getComputedStyle(background).backgroundColor);
      const ratio = (Math.max(light, dark) + .05) / (Math.min(light, dark) + .05);
      if (ratio < 4.5) results.push(text.trim() + " " + ratio.toFixed(2));
    }
    return results;
  });
  assert.deepEqual(failures, [], "Text contrast below 4.5:1");
}

async function testTags(page) {
  const pick = page.getByRole("combobox", { name: "Spending tag" });
  const capDate = (month) => page.locator('.tag-cap[data-month="' + month + '"]');
  assert.equal(await page.locator(".tag-cap").count(), 0);
  await pick.selectOption("motorcycle");
  assert.equal(await capDate("2026-04").count(), 0);
  for (const [month, cost] of [
    ["2026-05", "23800"], ["2026-06", "36200"], ["2026-09", "42100"],
    ["2027-04", "42100"], ["2027-05", "152100"], ["2028-11", "152100"],
  ]) assert.equal(await capDate(month).getAttribute("data-cost"), cost);
  const hit = page.locator('.hit[data-month="2026-05"]');
  await hit.hover({ position: { x: 3, y: 41 } });
  const tooltip = page.getByRole("status");
  assert.match(await tooltip.innerText(), /Tag total\s+152\s100 SEK/);
  assert.match(await tooltip.innerText(), /Includes planned\s+110\s000 SEK/);
  assert.match(await tooltip.innerText(), /Without spend\s+4\s638\s700 SEK/);
  await page.locator(".tag-flag").hover();
  assert.match(await tooltip.innerText(), /Tag total\s+152\s100 SEK/);
  assert.doesNotMatch(await tooltip.innerText(), /Student loan/);
  const [scale, capHeight, gap] = await page.evaluate(() => {
    const zero = Number(document.querySelector(".wealth-plot .zero-line").getAttribute("y1"));
    const firstGuide = Number(document.querySelector(".wealth-plot .grid-line").getAttribute("y1"));
    const cap = document.querySelector('.tag-cap[data-month="2026-05"]').getBBox();
    const stack = document.querySelector('.class-segment[data-month="2026-05"][data-class="crypto"]').getBBox();
    return [(zero - firstGuide) / 2e6, cap.height, stack.y - cap.y - cap.height];
  });
  assert(Math.abs(capHeight - scale * 23800) < .02, "Cap height must track the purchase amount");
  assert(Math.abs(gap - 2) < .01, "Cap must have a 2px gap");
  await assertContrast(page);
  await page.locator("#wealth-plot").focus();
  await page.keyboard.press("ArrowRight");
  assert.match(await tooltip.innerText(), /June 2026/);
  await page.keyboard.press("Escape");
  assert.equal(await tooltip.isVisible(), false);
  assert.match(page.url(), /tag=motorcycle/);
  await pick.selectOption("");
  assert.equal(await page.locator(".tag-cap").count(), 0);
  await page.getByRole("button", { name: "1Y" }).click();
  await pick.selectOption("holiday");
  assert.equal(await page.getByRole("button", { name: "3Y" }).getAttribute("aria-pressed"), "true");
  assert.equal(await capDate("2025-03").count(), 0);
  assert.equal(await capDate("2025-04").getAttribute("data-cost"), "8400");
  assert.equal(await capDate("2025-07").getAttribute("data-cost"), "23100");
  assert.equal(await capDate("2026-11").getAttribute("data-cost"), "32900");
  await page.reload();
  assert.equal(await pick.inputValue(), "holiday");
}

try {
  await mkdir(output, { recursive: true });
  for (const [name, file, viewport, options = {}] of shots) {
    const page = await pageFor(file, viewport);
    if (options.tag) {
      await page.getByRole("combobox", { name: "Spending tag" }).selectOption("motorcycle");
    }
    await assertViewport(page, viewport !== phone);
    await assertContrast(page);
    if (!checksOnly) await page.screenshot({ path: join(output, name + ".png"), fullPage: !!options.fullPage });
    console.log(name + " · layout and contrast pass");
    if (name === "overview-1440") await testTags(page);
    if (name === "wall-1920") {
      assert.equal(await page.locator("a:visible, button:visible, select:visible, [tabindex]:visible").count(), 0);
      assert.equal(await page.locator(".hit").count(), 0);
      assert.match(await page.locator(".clock").innerText(), /14:36:08/);
      assert.match(await page.locator(".updated").innerText(), /14:32 CET/);
    }
    if (name === "company-1440") {
      await page.getByRole("button", { name: "Cash & bank" }).click();
      assert.equal(await page.getByRole("rowheader", { name: "Operating account" }).count(), 1);
      await page.getByRole("button", { name: "Profit & loss" }).click();
      assert.equal(await page.getByRole("rowheader", { name: "Net result" }).count(), 1);
      await page.getByRole("button", { name: "Lifetime" }).click();
      assert.match(await page.locator("#bridge svg").getAttribute("aria-label"), /Capital/);
      await assertContrast(page);
    }
    if (name === "phone-390") {
      await page.getByRole("combobox", { name: "Spending tag" }).selectOption("motorcycle");
      await page.locator(".tag-flag").tap();
      assert.match(await page.getByRole("status").innerText(), /Tag total\s+152\s100 SEK/);
      await page.locator(".hero-number").tap();
      assert.equal(await page.getByRole("status").isVisible(), false);
      await assertViewport(page, false);
    }
    await page.close();
  }
  const wideDesk = await pageFor("overview.html", tv);
  await assertViewport(wideDesk, true);
  await wideDesk.getByRole("button", { name: "Wall mode" }).click();
  await wideDesk.waitForURL(/\?wall$/);
  await wideDesk.keyboard.press("w");
  await wideDesk.waitForURL(/overview\.html$/);
  await wideDesk.close();
  const tablet = await pageFor("overview.html", { width: 1024, height: 900 });
  await assertViewport(tablet, true);
  await tablet.close();
  const companyPhone = await pageFor("company.html", phone);
  await assertViewport(companyPhone, false);
  await companyPhone.close();
  assert.deepEqual(errors, [], "Browser errors");
  console.log("Tag steps, hover, keyboard, persistence, company drill-down, wall entry and 1920px desk verified.");
} finally {
  await browser.close();
}
