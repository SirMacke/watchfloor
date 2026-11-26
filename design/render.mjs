// Renders the mockups to design/screenshots/*.png with headless Chromium.
// Usage: node design/build.mjs && node design/render.mjs [name-regex]
// Needs playwright-core. Point PLAYWRIGHT_PATH at a folder that has it in node_modules
// (and CHROME_PATH at a Chrome/Chromium binary if Playwright's own browser is not installed).
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(process.env.PLAYWRIGHT_PATH ? join(process.env.PLAYWRIGHT_PATH, "x.js") : import.meta.url);
const { chromium } = require("playwright-core");
const DESK = { width: 1440, height: 900 }, TV = { width: 1920, height: 1080 }, PHONE = { width: 390, height: 844 };
// [output, page, hash, viewport, fullPage]
const SHOTS = [
  ["overview", "overview", "", DESK],
  ["overview-hover", "overview", "focus=2027-05", DESK],
  ["overview-more", "overview", "more,sources", DESK, true],
  ["overview-light", "overview", "light", DESK],
  ["overview-privacy", "overview", "privacy", DESK],
  ["wall", "overview", "wall", TV],
  ["phone", "overview", "", PHONE],
  ["account", "account", "", DESK, true],
  ["company", "company", "", DESK, true],
  ["cashflow", "cashflow", "", DESK, true],
  ["planning", "planning", "", DESK, true],
];
// layout checks, written to CHECK_DIR when it is set and never committed
const CHECKS = [
  ["overview-states", "overview", "range=12,focus=2026-07", DESK],
  ["overview-noproj", "overview", "noproj,noflags", DESK],
  ["overview-3y-total", "overview", "range=36,total", DESK],
  ["overview-table", "overview", "table", DESK],
  ["overview-tablet", "overview", "", { width: 1024, height: 900 }, true],
  ["overview-phone-full", "overview", "more", PHONE, true],
  ["wall-light", "overview", "wall,light", TV],
  ["account-light", "account", "light", DESK, true],
  ["account-privacy", "account", "privacy,range=12", DESK, true],
  ["company-life", "company", "bridge=life,privacy", DESK, true],
  ["cashflow-div", "cashflow", "div,range=36,light", DESK, true],
  ["planning-nominal", "planning", "nominal,light", DESK, true],
  ["company-phone", "company", "", PHONE, true],
  ["cashflow-phone", "cashflow", "", PHONE, true],
  ["planning-phone", "planning", "", PHONE, true],
  ["account-phone", "account", "", PHONE, true],
];
const checkDir = process.env.CHECK_DIR;
if (checkDir) for (const c of CHECKS) SHOTS.push([...c.slice(0, 4), c[4], true]);
const only = process.argv[2];
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
for (const [out, page, hash, vp, full, check] of SHOTS) {
  if (only && !new RegExp(only).test(out)) continue;
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, reducedMotion: "reduce" });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await p.goto(pathToFileURL(join(here, `mockup-${page}.html`)).href + (hash ? "#" + hash : ""));
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(350);
  if (check) await p.addStyleTag({ content: ".mnav{position:static!important}" });   // keep the tab bar out of the page flow in long captures
  await p.screenshot({ path: join(check ? checkDir : join(here, "screenshots"), out + ".png"), fullPage: !!full });
  console.log(out + ".png" + (errors.length ? "  ERRORS: " + errors.join(" | ") : ""));
  await ctx.close();
}
await browser.close();
