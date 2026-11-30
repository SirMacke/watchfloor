// Checks what a phone or a tablet needs from the pages, on the synthetic demo seed:
//   - every control is at least 44 px in its smaller dimension under a coarse pointer, and no field has text
//     under 16 px (an iPhone zooms the page when such a field gets focus);
//   - no page scrolls sideways, and nothing in the top bar or the head of the History chart overlaps, at
//     widths from 320 to 1440 px;
//   - a tap on a chart docks the month's detail away from the finger, a sideways drag walks the months and
//     an up-and-down drag still scrolls the page;
//   - the Overview drill-down works by touch;
//   - the menu stays reachable on a long page, and the background starts still on a touch screen.
// Usage: start the demo (`pnpm demo`), then
//   BASE_URL=http://127.0.0.1:3000 node test/touch-check.mjs
// OUT (a folder) also saves a screenshot of each page at each touch width. Exits 1 when a check fails.
import { mkdir } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const base = process.env.BASE_URL ?? 'http://127.0.0.1:3000'
const out = process.env.OUT
if (out) await mkdir(out, { recursive: true })
const TAP = 44

const PAGES = [
  ['overview', '/'], ['overview-class', '/?class=brokerage'], ['accounts', '/accounts'], ['class-cash', '/assets/cash'],
  ['class-crypto', '/assets/crypto'], ['account-broker', '/accounts/demo-broker-isk'], ['account-bank', '/accounts/demo-bank-spending'],
  ['account-broker-total', '/accounts/social-trading-usd-portfolio'], ['account-savings', '/accounts/demo-bank-savings'],
  ['account-p2p', '/accounts/demo-p2p-loan-book'], ['account-p2p-value', '/accounts/demo-crowd-business-loans'], ['account-crypto', '/accounts/cold-wallet-btc'],
  ['account-company', '/accounts/demo-konsult-ab'], ['account-physical', '/accounts/mining-rigs-3'], ['cashflow', '/cashflow'],
  ['planning', '/planning'], ['data', '/data'], ['entry-accounts', '/entry/accounts'], ['entry-account-new', '/entry/accounts?new'],
  ['entry-value', '/entry/value'], ['entry-import', '/entry/import'], ['entry-close', '/entry/close'], ['entry-tags', '/entry/tags'],
  ['help-import', '/help/import'],
]
/** Widths between the designed breakpoints as well as the usual devices. */
const WIDTHS = [320, 344, 360, 390, 430, 521, 560, 600, 640, 661, 721, 768, 820, 850, 861, 900, 1024, 1440]
const SWEPT = PAGES.filter(([name]) => ['overview', 'overview-class', 'accounts', 'account-broker', 'cashflow', 'data', 'entry-value'].includes(name))

/** Runs in the page: controls too small for a finger, fields that make an iPhone zoom, and sideways overflow. */
function measure(tap) {
  const visible = (el) => {
    const box = el.getBoundingClientRect(), style = getComputedStyle(el)
    return box.width > 0 && box.height > 0 && style.visibility !== 'hidden'
  }
  const name = el => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : '')
  const small = []
  for (const el of document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=menuitem]')) {
    if (!visible(el)) continue
    // A tick box or a file field inside a label is hit through the label.
    const label = el.matches('input[type=checkbox], input[type=radio], input[type=file]') ? el.closest('label') : null
    const box = (label ?? el).getBoundingClientRect()
    // A link inside a sentence keeps the height of its line.
    const inText = el.tagName === 'A' && getComputedStyle(el).display === 'inline' && Boolean(el.closest('p, li, td, dd, small'))
      && el.parentElement.textContent.trim().length > el.textContent.trim().length + 8
    if (!inText && Math.min(box.width, box.height) < tap - .5) {
      small.push(`${name(el.parentElement)} > ${name(el)} ${Math.round(box.width)}x${Math.round(box.height)} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)}"`)
    }
  }
  const zooming = [...document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=file]), select, textarea')]
    .filter(el => visible(el) && parseFloat(getComputedStyle(el).fontSize) < 16)
    .map(el => `${name(el)} ${getComputedStyle(el).fontSize}`)
  return { small: [...new Set(small)], zooming: [...new Set(zooming)], overflow: document.documentElement.scrollWidth - innerWidth }
}
/** Runs in the page: parts of the top bar and of the History head that are drawn on top of each other. */
function collisions() {
  const visible = (el) => { const box = el.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden' }
  const groups = [
    [...document.querySelectorAll('.topbar .brand, .topbar .nav a, .topbar .demo, .topbar .quick-button, .topbar .backdrop-toggle, .topbar .clock')],
    [...document.querySelectorAll('.chart-head h2, .chart-head .back-all, .chart-head .isolated-value, .chart-head .isolated-link, .chart-head .key-toggle, .chart-head .tag-control, .chart-head .ranges button')],
  ]
  const found = []
  for (const group of groups) {
    const parts = group.filter(visible)
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i].getBoundingClientRect(), b = parts[j].getBoundingClientRect()
      const x = Math.min(a.right, b.right) - Math.max(a.left, b.left), y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (x > 1 && y > 1) found.push(`${parts[i].className || parts[i].textContent.trim()} × ${parts[j].className || parts[j].textContent.trim()} by ${Math.round(x)}px`)
    }
  }
  const cut = [...document.querySelectorAll('.change-table td, .change-table th, .topbar .nav a, .chart-head .ranges button')].filter(visible)
    .filter((el) => { const box = el.getBoundingClientRect(), tile = (el.closest('.tile') ?? document.documentElement).getBoundingClientRect(); return box.right > tile.right + 1 || box.left < tile.left - 1 })
    .map(el => 'cut off: ' + el.textContent.trim().slice(0, 20))
  return [...new Set([...found, ...cut])]
}

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
const failures = []
const check = (name, ok, note = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : note); if (!ok) failures.push(name) }
const touchContext = (width, height, more = {}) => browser.newContext({
  viewport: { width, height }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, timezoneId: 'Europe/Stockholm', ...more,
})
const settle = async (page, path) => { await page.goto(base + path, { waitUntil: 'networkidle' }); await page.waitForTimeout(350) }

// 1. Sizes: every control and every field, on a phone and on a tablet.
for (const [width, height] of [[390, 844], [820, 1180]]) {
  const context = await touchContext(width, height)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  let controls = 0
  for (const [name, path] of PAGES) {
    errors.length = 0
    await settle(page, path)
    if (name === 'entry-account-new') await page.locator('#acc-name').waitFor({ timeout: 5000 })
    const facts = await page.evaluate(measure, TAP)
    controls += await page.locator('a[href]:visible, button:visible, input:visible, select:visible').count()
    check(`${name} @${width}: controls of ${TAP} px`, !facts.small.length, facts.small.slice(0, 8).join(' | '))
    check(`${name} @${width}: fields of 16 px`, !facts.zooming.length, facts.zooming.join(' | '))
    check(`${name} @${width}: no sideways scroll`, facts.overflow <= 0, facts.overflow + ' px')
    check(`${name} @${width}: no errors`, !errors.length, errors.join(' | ').slice(0, 300))
    if (out) await page.screenshot({ path: `${out}/touch-${name}-${width}.png` })
  }
  // The menus that open.
  await settle(page, '/accounts')
  await page.getByRole('button', { name: 'Add', exact: true }).tap()
  await page.waitForTimeout(150)
  const menu = await page.evaluate(measure, TAP)
  check(`add menu @${width}: controls of ${TAP} px`, !menu.small.length, menu.small.join(' | '))
  console.log(`     ${controls} controls measured at ${width} px`)
  await context.close()
}

// 2. Widths: no sideways scroll and nothing overlapping, between the breakpoints too, with the motion switch shown.
{
  const context = await touchContext(390, 900)
  const page = await context.newPage()
  for (const [name, path] of SWEPT) {
    await settle(page, path)
    const bad = []
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      await page.waitForTimeout(120)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      const hits = await page.evaluate(collisions)
      if (overflow > 0 || hits.length) bad.push(`${width}: ${overflow > 0 ? 'scrolls ' + overflow + ' px ' : ''}${hits.slice(0, 3).join(' | ')}`)
    }
    check(`${name}: fits at ${WIDTHS[0]}–${WIDTHS.at(-1)} px`, !bad.length, bad.join(' ; ').slice(0, 500))
  }
  await context.close()
}

// 3. Charts by touch.
{
  const context = await touchContext(390, 844)
  const page = await context.newPage()
  const client = await context.newCDPSession(page)
  const touch = (type, x, y) => client.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  const tip = () => page.evaluate(() => {
    const node = [...document.querySelectorAll('.tooltip')].find(n => getComputedStyle(n).visibility !== 'hidden')
    if (!node) return null
    const box = node.getBoundingClientRect()
    return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, docked: node.classList.contains('is-docked'), title: node.querySelector('.tooltip-head span')?.textContent ?? '' }
  })
  for (const [name, path, selector] of [['overview', '/', '.wealth-plot'], ['account-broker', '/accounts/demo-broker-isk', '.broker-history .plot'],
    ['cashflow', '/cashflow', '.flow-chart'], ['planning', '/planning', '.plan-chart'], ['company bridge', '/accounts/demo-konsult-ab', '.plot >> nth=0'],
    ['company result', '/accounts/demo-konsult-ab', '.plot >> nth=1']]) {
    await settle(page, path)
    const plot = page.locator(selector).first()
    await plot.scrollIntoViewIfNeeded()
    await page.waitForTimeout(150)
    const box = await plot.boundingBox()
    const x = box.x + box.width * .55, y = box.y + box.height * .6
    await page.touchscreen.tap(x, y)
    await page.waitForTimeout(200)
    const shown = await tip()
    check(`${name}: a tap shows the detail`, Boolean(shown))
    if (!shown) continue
    check(`${name}: the detail is docked, inside the screen`, shown.docked && shown.top >= 0 && shown.bottom <= 844 && shown.left >= 0 && shown.right <= 390, JSON.stringify(shown))
    check(`${name}: the detail leaves the tapped column free`, shown.bottom <= y - 20 || shown.top >= y + 20, `detail ${Math.round(shown.top)}–${Math.round(shown.bottom)}, finger at ${Math.round(y)}`)
    if (out) await page.screenshot({ path: `${out}/touch-detail-${name.replace(' ', '-')}.png` })

    // A sideways drag walks the marks; the detail stays where it is docked.
    const titles = new Set()
    await touch('touchStart', box.x + box.width * .3, y)
    for (let step = 1; step <= 12; step++) {
      await touch('touchMove', box.x + box.width * (.3 + .05 * step), y + (step % 2))
      await page.waitForTimeout(40)
      const now = await tip()
      if (now) titles.add(now.title + '@' + Math.round(now.top))
    }
    await touch('touchEnd')
    check(`${name}: a sideways drag walks the marks`, new Set([...titles].map(t => t.split('@')[0])).size >= 3, [...titles].join(', '))
    check(`${name}: the detail does not move during the drag`, new Set([...titles].map(t => t.split('@')[1])).size === 1, [...titles].join(', '))
    check(`${name}: the detail stays after the drag`, Boolean(await tip()))
    // A tap outside the plot dismisses it.
    await page.touchscreen.tap(8, Math.max(4, box.y - 30))
    await page.waitForTimeout(150)
    check(`${name}: a tap outside dismisses the detail`, !(await tip()))
  }

  // An up-and-down drag that starts on a chart scrolls the page and takes the detail away.
  await settle(page, '/')
  const plot = await page.locator('.wealth-plot').boundingBox()
  await page.touchscreen.tap(plot.x + plot.width * .5, plot.y + plot.height * .5)
  await page.waitForTimeout(150)
  await touch('touchStart', plot.x + plot.width * .5, plot.y + plot.height * .8)
  for (let step = 1; step <= 10; step++) { await touch('touchMove', plot.x + plot.width * .5, plot.y + plot.height * .8 - step * 22); await page.waitForTimeout(30) }
  await touch('touchEnd')
  await page.waitForTimeout(400)
  check('overview: an up-and-down drag on the chart scrolls the page', await page.evaluate(() => scrollY) > 100, 'scrollY ' + await page.evaluate(() => scrollY))
  check('overview: scrolling takes the detail away', !(await tip()))

  // Drill-down by touch: two taps on a class in the chart, one on the allocation; the change table is read only.
  await settle(page, '/')
  const segment = await page.locator('.wealth-plot .class-segment[data-class="broker"]').evaluateAll((nodes) => {
    const box = nodes[Math.floor(nodes.length * .5)].getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  await page.touchscreen.tap(segment.x, segment.y)
  await page.waitForTimeout(200)
  check('drill-down: the first tap says how', (await page.locator('.wealth-plot .tooltip-hint').innerText().catch(() => '')) === 'Tap again to show only Brokerage')
  await page.touchscreen.tap(segment.x, segment.y)
  const isolated = await page.waitForFunction(() => new URL(location.href).searchParams.get('class') === 'brokerage', null, { timeout: 4000 }).then(() => true, () => false)
  check('drill-down: the second tap shows the class alone', isolated)
  check('drill-down: the head fits', !(await page.evaluate(collisions)).length, (await page.evaluate(collisions)).join(' | '))
  check('drill-down: the change table marks the class', (await page.locator('.change-table tr.is-focus th').innerText().catch(() => '')).trim() === 'Brokerage')
  check('drill-down: the change table has no buttons on touch', await page.locator('.change-table button').count() === 0)
  await page.locator('.back-all').tap()
  check('drill-down: the button goes back', await page.waitForFunction(() => !new URL(location.href).searchParams.has('class'), null, { timeout: 4000 }).then(() => true, () => false))
  await page.locator('.allocation-legend .class-pick', { hasText: 'Crypto' }).tap()
  check('drill-down: an allocation entry shows its class', await page.waitForFunction(() => new URL(location.href).searchParams.get('class') === 'crypto', null, { timeout: 4000 }).then(() => true, () => false))

  // The menu stays at the top of a long page; the row with the brand scrolls away.
  await settle(page, '/data')
  await page.evaluate(() => scrollTo(0, 900))
  await page.waitForTimeout(200)
  const bar = await page.evaluate(() => {
    const nav = document.querySelector('.topbar .nav').getBoundingClientRect(), brand = document.querySelector('.topbar .brand').getBoundingClientRect()
    return { navTop: Math.round(nav.top), navBottom: Math.round(nav.bottom), brandBottom: Math.round(brand.bottom) }
  })
  check('the menu stays on a long page', bar.navTop >= 0 && bar.navBottom <= 60 && bar.brandBottom <= 0, JSON.stringify(bar))

  // The background starts still on a touch screen and keeps no layers; the switch turns it on.
  await settle(page, '/accounts')
  const moving = () => page.evaluate(() => [...document.querySelectorAll('.dot-cloud, .dot-cloud i')].filter(node => getComputedStyle(node).animationName !== 'none' || getComputedStyle(node).willChange !== 'auto').length)
  check('the background starts still on touch', await moving() === 0, await moving() + ' parts animated or promoted')
  check('the switch says it is off', await page.getByRole('button', { name: 'Background motion' }).getAttribute('aria-pressed') === 'false')
  await page.getByRole('button', { name: 'Background motion' }).tap()
  await page.waitForTimeout(200)
  check('the switch lets it move', await moving() === 6, await moving() + ' parts')
  await context.close()

  // Reduced motion: no animation and no promoted layer, on any screen.
  const calm = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const quiet = await calm.newPage()
  await settle(quiet, '/accounts')
  check('reduced motion keeps no layers', await quiet.evaluate(() => [...document.querySelectorAll('.dot-cloud, .dot-cloud i')].every(node => getComputedStyle(node).animationName === 'none' && getComputedStyle(node).willChange === 'auto')))
  await calm.close()
}

await browser.close()
console.log(failures.length ? `FAILED (${failures.length}): ${failures.join('; ')}` : 'touch behaves')
process.exit(failures.length ? 1 : 0)
