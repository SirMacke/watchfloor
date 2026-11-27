import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(process.env.PLAYWRIGHT_PATH ? join(process.env.PLAYWRIGHT_PATH, "x.js") : import.meta.url);
const { chromium } = require("playwright-core");
const desk = { width: 1440, height: 900 }, wide = { width: 1920, height: 1080 }, phone = { width: 390, height: 844 };
const shots = [
  ["overview-1440", "overview.html", desk],
  ["overview-tag-1440", "overview.html", desk, { tag: true }],
  ["overview-1920", "overview.html", wide],
  ["company-1440", "company.html", desk],
  ["phone-390", "overview.html", phone, { fullPage: true }],
];
const output = join(here, "screenshots");
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true });
const errors = [];
const checksOnly = process.argv.includes("--check-only");
const pageFor = async (file, viewport, { motion = false } = {}) => {
  const page = await browser.newPage({
    viewport, deviceScaleFactor: 1, reducedMotion: motion ? "no-preference" : "reduce", hasTouch: viewport === phone,
  });
  page.on("pageerror", (error) => errors.push(file + ": " + error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(file + ": " + message.text());
  });
  const time = new Date("2026-11-27T13:36:08Z");
  if (motion) {
    await page.clock.install({ time: new Date(time.getTime() - 60_000) });
    await page.clock.pauseAt(time);
  } else {
    await page.clock.setFixedTime(time);
  }
  await page.goto(new URL(file, pathToFileURL(here + "/")).href);
  await page.evaluate(() => document.fonts.ready);
  await page.locator(".plot > svg > :first-child").first().waitFor({ state: "attached" });
  return page;
};

async function assertViewport(page, fitsHeight) {
  const geometry = await page.evaluate(() => {
    const root = document.documentElement;
    return {
      widthOverflow: root.scrollWidth - root.clientWidth,
      heightOverflow: root.scrollHeight - root.clientHeight,
      numberOverflow: Array.from(document.querySelectorAll(".metric"), (tile) => {
        const number = tile.querySelector(".number");
        return number.lastElementChild.getBoundingClientRect().right - tile.getBoundingClientRect().right;
      }),
      columnWidths: Array.from(document.querySelectorAll(".class-segment"), (bar) => bar.getBBox().width),
    };
  });
  assert(geometry.widthOverflow <= 0, "Horizontal overflow: " + geometry.widthOverflow);
  if (fitsHeight) assert(geometry.heightOverflow <= 0, "Vertical overflow: " + geometry.heightOverflow);
  assert(geometry.numberOverflow.every((value) => value <= 0), "A metric number exceeds its tile");
  assert(geometry.columnWidths.every((width) => width <= 24.01), "A chart column exceeds 24px");
}

async function assertContrast(page) {
  const results = await page.evaluate(() => {
    const rgb = (value) => value.match(/[0-9.]+/g).map(Number);
    const luminance = (color) => color.slice(0, 3).map((channel) => {
      const c = channel / 255;
      return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
    }).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
    const composite = (foreground, background, alpha = foreground[3] ?? 1) => {
      return background.map((channel, i) => foreground[i] * alpha + channel * (1 - alpha));
    };
    const root = getComputedStyle(document.documentElement);
    const dot = getComputedStyle(document.querySelector(".dot-field"));
    // Assume a solid white dot at the field's peak opacity lies directly under every glyph.
    const brightestDot = composite([255, 255, 255], rgb(root.backgroundColor), Number(dot.opacity));
    const candidates = [];
    for (const element of document.querySelectorAll("body *")) {
      const text = element.matches("select") ? element.selectedOptions[0].textContent :
        Array.from(element.childNodes).find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim())?.textContent;
      if (!text || !element.getClientRects().length || element.matches("title, option")) continue;
      const style = getComputedStyle(element);
      if (style.visibility === "hidden") continue;
      const isSVG = element instanceof SVGElement;
      const light = luminance(rgb(isSVG ? style.fill : style.color));
      const stack = [];
      for (let layer = element; layer !== document.documentElement; layer = layer.parentElement) stack.unshift(layer);
      let background = brightestDot;
      for (const layer of stack) background = composite(rgb(getComputedStyle(layer).backgroundColor), background);
      let dark = luminance(background);
      if (isSVG) {
        // The chart's horizontal labels clear the marks and may sit over these fields.
        for (const field of element.closest(".plot").querySelectorAll(".scenario-band, .forecast-field, .cursor")) {
          dark = Math.max(dark, luminance(composite(rgb(getComputedStyle(field).fill), background)));
        }
      }
      const ratio = (light + .05) / (dark + .05);
      candidates.push({ text: text.trim(), ratio });
    }
    return candidates.sort((a, b) => a.ratio - b.ratio);
  });
  assert(results.length > 0, "No visible text to check");
  assert.deepEqual(results.filter(({ ratio }) => ratio < 4.5), [], "Text contrast below 4.5:1");
  return results[0];
}

async function testOverviewLayout(page, expectedColumns) {
  const boxes = await page.evaluate(() => {
    const rect = (selector) => document.querySelector(selector).getBoundingClientRect().toJSON();
    return {
      board: rect(".board"), tile: rect(".wealth"), plot: rect(".wealth-plot"), rail: rect(".metrics"),
      metrics: Array.from(document.querySelectorAll(".metric"), (metric) => metric.getBoundingClientRect().toJSON()),
      pad: Number.parseFloat(getComputedStyle(document.querySelector(".wealth")).paddingLeft),
    };
  });
  assert.equal(boxes.tile.width, boxes.board.width);
  assert.equal(boxes.rail.width, boxes.board.width);
  assert(boxes.tile.width - boxes.plot.width <= 2 * (boxes.pad + 1));
  assert(boxes.tile.bottom < boxes.rail.top, "KPI rail must follow the full-width chart");
  assert.equal(boxes.metrics.length, 4);
  assert.equal(boxes.metrics.filter((metric) => metric.top === boxes.metrics[0].top).length, expectedColumns);
}

async function testNav(page, current, section = false) {
  const links = page.getByRole("navigation", { name: "Primary" }).getByRole("link");
  assert.deepEqual(await links.allTextContents(), ["Overview", "Accounts", "Cash flow", "Planning", "Data"]);
  assert.deepEqual(await links.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href"))),
    ["overview.html", "accounts.html", "cashflow.html", "planning.html", "data.html"]);
  assert.equal(await page.locator(".nav [aria-current]").textContent(), current);
  assert.equal(await page.locator(".nav [aria-current]").getAttribute("aria-current"), section ? "true" : "page");
}

async function testDrift() {
  const page = await pageFor("overview.html", desk, { motion: true });
  const field = page.locator(".dot-field");
  await page.addStyleTag({ content: "body > :not(.dot-field) { visibility: hidden; }" });
  const positions = () => field.evaluate((node) => {
    const style = getComputedStyle(node);
    return { mask: style.maskPosition, grid: style.backgroundPosition };
  });
  const first = await positions();
  const firstFrame = await page.screenshot({ path: checksOnly ? undefined : join(output, "dots-drift-0s.png") });
  await page.clock.runFor(30_000);
  const second = await positions();
  const secondFrame = await page.screenshot({ path: checksOnly ? undefined : join(output, "dots-drift-30s.png") });
  assert(!firstFrame.equals(secondFrame), "The rendered dot intensity must change");
  assert.notEqual(second.mask, first.mask, "Blob masks should drift over 30 s");
  assert.equal(second.grid, first.grid, "The grid stays fixed");

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.runFor(30_000);
  assert.deepEqual(await positions(), second, "Drift must pause when the page is hidden");
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert.deepEqual(await positions(), second, "Drift must resume at the same phase");
  await page.clock.runFor(1_000);
  assert.notEqual((await positions()).mask, second.mask, "Drift should resume when visible");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.runFor(30_000);
  assert.deepEqual(await positions(), first, "Reduced motion holds masks at their starting positions");
  await page.close();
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
    const lowest = await assertContrast(page);
    if (!checksOnly) await page.screenshot({ path: join(output, name + ".png"), fullPage: !!options.fullPage });
    console.log(name + " · layout pass · minimum contrast " + lowest.ratio.toFixed(2) + ":1 (" + lowest.text + ")");
    if (name === "overview-1440") await testTags(page);
    if (name === "overview-1920") {
      assert.match(await page.locator(".clock").innerText(), /14:36:08/);
      assert.match(await page.locator(".updated").innerText(), /14:32 CET/);
      await testNav(page, "Overview");
      assert.equal(await page.getByRole("combobox", { name: "Spending tag" }).isVisible(), true);
      assert.equal(await page.locator(".hit").count(), 84);
    }
    if (file === "overview.html") await testOverviewLayout(page, viewport === phone ? 2 : 4);
    if (name === "company-1440") {
      await testNav(page, "Accounts", true);
      const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
      assert.deepEqual(await crumbs.getByRole("link").allTextContents(), ["Accounts", "Companies"]);
      assert.equal(await crumbs.locator("[aria-current]").textContent(), "Demo Konsult AB");
      assert.equal(await crumbs.getByRole("link", { name: "Companies" }).getAttribute("href"), "accounts.html#companies");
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
  for (const [file, viewport, fitsHeight] of [
    ["overview.html", { width: 1024, height: 900 }, true],
    ["overview.html", { width: 560, height: 900 }, false],
    ["company.html", wide, true],
    ["overview.html", { width: 320, height: 820 }, false],
    ["company.html", phone, false],
    ["company.html", { width: 320, height: 820 }, false],
    ["company.html", { width: 721, height: 900 }, false],
  ]) {
    const page = await pageFor(file, viewport);
    await assertViewport(page, fitsHeight);
    await page.close();
  }
  await testDrift();
  assert.deepEqual(errors, [], "Browser errors");
  console.log("Chart, KPI rail, navigation, tag steps, hover, keyboard, touch and company drill-down verified.");
  console.log("Dot drift, hidden-tab pause and reduced motion verified.");
} finally {
  await browser.close();
}
