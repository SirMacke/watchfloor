// Checks how the Cash flow page marks partial months (D-0027), by mouse at 1440 px and by touch at 390 px:
// the outlined spending columns, the key, the note under the chart, and the month's detail with the share of
// accounts covered and the names of the others. On touch the detail is docked (D-0028) and follows a drag.
// Synthetic demo data only.
//
// The demo seed has complete statements for every month of the window, so the check needs a THROWAWAY copy of
// it in which two cash accounts lose their latest statements. Never run `thin` on a database you want to keep.
//   WATCHFLOOR_PGLITE_DIR=<new dir> pnpm --filter @watchfloor/db seed:demo
//   node test/cashflow-partial-check.mjs thin <that dir>
//   AUTH_MODE=dev WATCHFLOOR_DEMO=1 WATCHFLOOR_PGLITE_DIR=<that dir> pnpm --filter @watchfloor/web dev --port 3447
//   BASE_URL=http://127.0.0.1:3447 node test/cashflow-partial-check.mjs
// OUT (a folder) also saves a screenshot of each state. Exits 1 when a check fails.
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const [mode, arg] = process.argv.slice(2)
const out = process.env.OUT
const base = process.env.BASE_URL ?? 'http://127.0.0.1:3447'
/** Months of the thinned window, counted from the left of the chart. */
const COMPLETE = 0, ONE_MISSING = 5, TWO_MISSING = 10, PARTIAL_MONTHS = 7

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
  process.exit(0)
}
if (mode) {
  console.error('Usage: node test/cashflow-partial-check.mjs [thin <pglite dir>]')
  process.exit(2)
}

if (out) await mkdir(out, { recursive: true })
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
const failures = []
const check = (name, ok, note = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : note); if (!ok) failures.push(name) }

for (const [width, height] of [[1440, 900], [390, 844]]) {
  const phone = width < 500, at = `@${width}`
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', timezoneId: 'Europe/Stockholm',
    deviceScaleFactor: 1, hasTouch: phone, isMobile: phone })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.goto(base + '/cashflow', { waitUntil: 'networkidle' })
  await page.locator('.flow-chart rect.hit').first().waitFor()
  await page.evaluate(() => scrollBy(0, document.querySelector('.flow-chart-head').getBoundingClientRect().top - 70))
  await page.waitForTimeout(300)
  const shot = async (name) => { if (out) await page.screenshot({ path: `${out}/cashflow-partial-${name}-${width}.png` }) }

  // The chart, its key and the note.
  const marks = await page.evaluate(() => ({
    partial: document.querySelectorAll('.flow-chart .spend-bar.partial').length,
    columns: document.querySelectorAll('.flow-chart .spend-bar').length,
    key: [...document.querySelectorAll('.series-key span')].map(node => node.textContent.trim()),
    note: [...document.querySelectorAll('.provisional-note')].map(node => node.textContent.replace(/\s+/g, ' ').trim()).find(text => text.includes('partial')) ?? '',
    noteSize: Math.min(...[...document.querySelectorAll('.provisional-note, .series-key span')].map(node => parseFloat(getComputedStyle(node).fontSize))),
    overflow: document.documentElement.scrollWidth - innerWidth,
  }))
  check(`${at}: ${PARTIAL_MONTHS} spending columns are outlined as partial`, marks.partial === PARTIAL_MONTHS, `${marks.partial} of ${marks.columns}`)
  check(`${at}: the key names the outline`, marks.key.includes('Partial'), marks.key.join(', '))
  check(`${at}: the note counts the partial months`, marks.note.startsWith(`Spending is partial in ${PARTIAL_MONTHS} of these months.`), marks.note)
  check(`${at}: key and note are at least 12 px`, marks.noteSize >= 12, marks.noteSize + ' px')
  check(`${at}: no sideways scroll`, marks.overflow <= 0, marks.overflow + ' px')
  await shot('chart')

  // The detail of a month.
  const centre = async (index) => {
    const hit = await page.locator('.flow-chart rect.hit').nth(index).boundingBox()
    return { x: hit.x + hit.width / 2, y: hit.y + hit.height * (phone ? .55 : .3) }
  }
  const pick = async (index) => {
    const { x, y } = await centre(index)
    if (phone) await page.touchscreen.tap(x, y)
    else await page.mouse.move(x, y, { steps: 4 })
    await page.waitForTimeout(250)
    return y
  }
  const tip = () => page.evaluate(() => {
    const node = [...document.querySelectorAll('.flow-chart .tooltip')].find(n => getComputedStyle(n).visibility !== 'hidden')
    if (!node) return null
    const box = node.getBoundingClientRect(), note = node.querySelector('.tooltip-note')
    return {
      top: box.top, bottom: box.bottom, left: box.left, right: box.right, docked: node.classList.contains('is-docked'),
      head: [...node.querySelectorAll('.tooltip-head span')].map(span => span.textContent.trim()),
      rows: [...node.querySelectorAll('dt')].map(dt => dt.textContent.trim()),
      note: note ? note.textContent.replace(/\s+/g, ' ').trim() : null,
      smallest: Math.min(...[...node.querySelectorAll('span, dt, dd, p')].map(part => parseFloat(getComputedStyle(part).fontSize))),
      cut: node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1,
    }
  })
  const inside = shown => shown.top >= 0 && shown.bottom <= height && shown.left >= 0 && shown.right <= width

  const y = await pick(TWO_MISSING)
  let shown = await tip()
  check(`${at}: a partial month has a detail`, Boolean(shown))
  if (shown) {
    check(`${at}: the detail says the share covered`, shown.head[1] === 'Partial · 2 of 4 accounts', shown.head.join(' | '))
    check(`${at}: the spending row is called partial`, shown.rows.includes('Partial spending') && !shown.rows.includes('Spending'), shown.rows.join(', '))
    check(`${at}: the detail names the accounts without a statement`,
      shown.note === 'No complete statement: Demo Bank · EUR buffer, Demo Bank · Travel account', String(shown.note))
    check(`${at}: the detail is inside the screen, nothing cut`, inside(shown) && !shown.cut, JSON.stringify(shown))
    check(`${at}: the detail is at least 12 px`, shown.smallest >= 12, shown.smallest + ' px')
    check(`${at}: the detail is ${phone ? 'docked' : 'floating'}`, shown.docked === phone)
    if (phone) check(`${at}: the docked detail leaves the tapped column free`, shown.bottom <= y - 20 || shown.top >= y + 20,
      `detail ${Math.round(shown.top)}–${Math.round(shown.bottom)}, finger at ${Math.round(y)}`)
  }
  await shot('detail')

  if (phone) {
    // A sideways drag walks to a month with one account missing; the docked detail follows without moving.
    const client = await context.newCDPSession(page)
    const touch = (type, x, yy) => client.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: yy }] })
    const from = await centre(TWO_MISSING), to = await centre(ONE_MISSING)
    // The detail is one line shorter there: the edge it is docked at is the one that must not move.
    const edge = tip => tip && (tip.top < height - tip.bottom ? tip.top : tip.bottom), before = edge(shown)
    await touch('touchStart', from.x, from.y)
    for (let step = 1; step <= 10; step++) { await touch('touchMove', from.x + (to.x - from.x) * step / 10, from.y + (step % 2)); await page.waitForTimeout(40) }
    await touch('touchEnd')
    await page.waitForTimeout(200)
    shown = await tip()
    check(`${at}: a drag walks to another partial month`, shown?.head[1] === 'Partial · 3 of 4 accounts' && shown.note === 'No complete statement: Demo Bank · Travel account',
      JSON.stringify(shown?.head) + ' ' + shown?.note)
    check(`${at}: the docked detail stays put during the drag`, Boolean(shown) && shown.docked && Math.abs(edge(shown) - before) < 1 && inside(shown), `${before} → ${edge(shown)}`)
    await shot('detail-dragged')
  }

  await pick(COMPLETE)
  shown = await tip()
  check(`${at}: a complete month has no partial wording`, Boolean(shown) && shown.note === null && !shown.head[1].startsWith('Partial') && shown.rows.includes('Spending'),
    JSON.stringify(shown?.head) + ' ' + shown?.note)
  check(`${at}: no errors`, !errors.length, errors.join(' | ').slice(0, 300))
  await context.close()
}

await browser.close()
console.log(failures.length ? `FAILED (${failures.length}): ${failures.join('; ')}` : 'partial months are marked')
process.exit(failures.length ? 1 : 0)
