// Captures the Cash flow chart with partial months (D-0027) at 1440 and 390 px, and builds the BEFORE/AFTER
// sheet in design/app-screenshots/cashflow-partial/. Synthetic demo data only.
//
// The demo seed has complete statements for every month of the window, so the captures need a THROWAWAY copy of
// it in which two cash accounts lose their latest statements. Never run `thin` on a database you want to keep.
//   WATCHFLOOR_PGLITE_DIR=<new dir> pnpm --filter @watchfloor/db seed:demo
//   node test/cashflow-partial-captures.mjs thin <that dir>
//   AUTH_MODE=dev WATCHFLOOR_DEMO=1 WATCHFLOOR_PGLITE_DIR=<that dir> pnpm --filter @watchfloor/web dev --port 3447
//   BASE_URL=http://127.0.0.1:3447 node test/cashflow-partial-captures.mjs capture after
//   node test/cashflow-partial-captures.mjs compose
// `capture before` is the same on the code to compare with. OUT overrides the folder.
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const [mode, arg] = process.argv.slice(2)
const out = process.env.OUT ?? fileURLToPath(new URL('../../../design/app-screenshots/cashflow-partial/', import.meta.url))
const base = process.env.BASE_URL ?? 'http://127.0.0.1:3447'
/** The month the tooltip opens on, counted from the left of the chart: the last but one has two accounts missing. */
const MONTH = 10
const SIZES = [[1440, 900], [390, 844]]

if (mode === 'thin') {
  if (!arg) throw new Error('thin needs the PGlite directory of a throwaway demo copy')
  const resolve = createRequire(new URL('../../../packages/db/package.json', import.meta.url)).resolve
  const load = name => import(pathToFileURL(resolve(name)).href)
  const { PGlite } = await load('@electric-sql/pglite')
  const { btree_gist } = await load('@electric-sql/pglite/contrib/btree_gist')
  const db = new PGlite(arg, { extensions: { btree_gist } })
  for (const [id, to] of [['cov_travel_1', '2026-03-31'], ['cov_fx_buffer_1', '2026-07-31']]) {
    const done = await db.query('update coverage_interval set to_date = $1 where id = $2', [to, id])
    if (done.affectedRows !== 1) throw new Error(`no coverage row ${id}: is this the demo seed?`)
    console.log(`${id} now ends ${to}`)
  }
  await db.close()
} else if (mode === 'capture') {
  if (!['before', 'after'].includes(arg)) throw new Error('capture before|after')
  await mkdir(out, { recursive: true })
  const browser = await chromium.launch()
  for (const [width, height] of SIZES) {
    const phone = width < 500
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', timezoneId: 'Europe/Stockholm',
      deviceScaleFactor: 1, hasTouch: phone, isMobile: phone })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    await page.goto(base + '/cashflow', { waitUntil: 'networkidle' })
    await page.waitForTimeout(500)
    // Bring the chart to the top of the viewport, then cut out everything from its heading to its caption.
    await page.evaluate(() => scrollBy(0, document.querySelector('.flow-chart-head').getBoundingClientRect().top - 70))
    await page.waitForTimeout(200)
    const shot = async (name) => {
      await page.waitForTimeout(350)
      const box = await page.evaluate(() => {
        const rects = ['.flow-chart-head', '.flow-chart', '.flow-report .chart-caption', '.flow-chart .tooltip']
          .map(selector => document.querySelector(selector)?.getBoundingClientRect()).filter(Boolean)
        const section = document.querySelector('.flow-report').getBoundingClientRect()
        const top = Math.min(...rects.map(r => r.top)), bottom = Math.max(...rects.map(r => r.bottom))
        return { x: Math.max(0, section.left), y: Math.max(0, top - 12), width: Math.min(innerWidth, section.right) - Math.max(0, section.left), height: bottom - top + 20 }
      })
      await page.screenshot({ path: `${out}${arg}-${name}-${width}.png`, clip: box })
    }
    if (phone) await shot('chart')
    const hit = await page.locator('.flow-chart rect.hit').nth(MONTH).boundingBox()
    const x = hit.x + hit.width / 2, y = hit.y + hit.height * (phone ? .55 : .3)
    if (phone) await page.touchscreen.tap(x, y)
    else await page.mouse.move(x, y, { steps: 4 })
    await page.locator('.flow-chart .tooltip').waitFor()
    await shot('tooltip')
    console.log(errors.length ? 'FAIL' : 'ok  ', arg, width, (await page.locator('.flow-chart .tooltip').innerText()).replace(/\s+/g, ' '), errors.join(' | '))
    if (errors.length) process.exitCode = 1
    await context.close()
  }
  await browser.close()
} else if (mode === 'compose') {
  const image = async name => 'data:image/png;base64,' + (await readFile(out + name)).toString('base64')
  const panel = async (file, caption) => `<figure><figcaption>${caption}</figcaption><img src="${await image(file)}"></figure>`
  const html = `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; padding: 24px; width: max-content; background: #0b0b0b; color: #f3f3f3; font: 600 20px system-ui, sans-serif; }
    .row { display: flex; gap: 24px; align-items: flex-start; margin-bottom: 24px; } .row:last-child { margin-bottom: 0; }
    figure { margin: 0; } figcaption { margin-bottom: 8px; letter-spacing: .04em; } img { display: block; border: 1px solid #3a3a3a; }
    small { margin-left: 10px; color: #a1a1a1; font-weight: 400; font-size: 16px; }
  </style>
  <div class="row">${await panel('before-tooltip-1440.png', 'BEFORE <small>desktop 1440 · pointer on September, a partial month</small>')}</div>
  <div class="row">${await panel('after-tooltip-1440.png', 'AFTER <small>desktop 1440 · same month</small>')}</div>
  <div class="row">${await panel('before-chart-390.png', 'BEFORE <small>phone 390</small>')}${await panel('after-chart-390.png', 'AFTER <small>phone 390</small>')}${
    await panel('after-tooltip-390.png', 'AFTER <small>phone 390 · tapped September</small>')}</div>`
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, deviceScaleFactor: 1 })
  await page.setContent(html, { waitUntil: 'load' })
  await page.locator('body').screenshot({ path: out + 'cashflow-partial-before-after.png' })
  await browser.close()
  console.log('wrote', out + 'cashflow-partial-before-after.png')
} else {
  console.error('Usage: node test/cashflow-partial-captures.mjs thin <pglite dir> | capture before|after | compose')
  process.exit(2)
}
