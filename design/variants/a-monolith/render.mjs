// Renders the Monolith screenshots with headless Chromium (same approach as design/render.mjs).
// Usage: node design/variants/a-monolith/build.mjs && node design/variants/a-monolith/render.mjs [name-regex]
// Needs playwright-core: point PLAYWRIGHT_PATH at a folder that has it in node_modules
// (and CHROME_PATH at a Chrome/Chromium binary if Playwright's own browser is not installed).
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(process.env.PLAYWRIGHT_PATH ? join(process.env.PLAYWRIGHT_PATH, "x.js") : import.meta.url);
const { chromium } = require("playwright-core");
const DESK = { width: 1440, height: 900 }, PHONE = { width: 390, height: 844 };
// [output, page, hash, viewport, fullPage]
const SHOTS = [
  ["overview-1440", "overview", "", DESK],
  ["overview-390", "overview", "", PHONE],
  ["company-1440", "company", "", DESK, true],
  ["overview-hover-1440", "overview", "focus=2027-05", DESK],     // extra: the column tooltip
  ["overview-details-1440", "overview", "details", DESK],         // extra: where allocation, attention and movers went
];
const CHECKS = [                                                   // layout checks, written to CHECK_DIR when it is set
  ["overview-1y", "overview", "range=12,focus=2026-07", DESK],
  ["overview-3y", "overview", "range=36", DESK],
  ["overview-1024", "overview", "", { width: 1024, height: 768 }],
  ["overview-1920", "overview", "", { width: 1920, height: 1080 }],
  ["overview-390-full", "overview", "", PHONE, true],
  ["overview-390-details", "overview", "details", PHONE],
  ["company-pl-open", "company", "book=pl,open=ext,bridge=life", DESK, true],
  ["company-bs-open", "company", "open=cash,open=equity", DESK, true],
  ["company-390", "company", "", PHONE, true],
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
  await p.goto(pathToFileURL(join(here, `${page}.html`)).href + (hash ? "#" + hash : ""));
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(400);
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await p.screenshot({ path: join(check ? checkDir : join(here, "screenshots"), out + ".png"), fullPage: !!full });
  console.log(out + ".png" + (overflow > 0 ? `  H-OVERFLOW ${overflow}px` : "") + (errors.length ? "  ERRORS: " + errors.join(" | ") : ""));
  await ctx.close();
}
await browser.close();
