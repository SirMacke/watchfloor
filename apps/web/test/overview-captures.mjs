// Captures the Overview and Accounts states an owner review looks at: each history range, the chart
// tooltip, the phone layout and the zero-balance rows. Works on the synthetic demo seed only.
// Usage: start the app in dev mode on the demo seed (AUTH_MODE=dev pnpm dev), then
//   BASE_URL=http://127.0.0.1:3000 node test/overview-captures.mjs
// OUT overrides the output folder (default test/screenshots/, gitignored), PREFIX the file prefix,
// QUERY adds a query string to the Overview URL (for example to capture a layout variant).
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const base = process.env.BASE_URL ?? 'http://127.0.0.1:3000'
const out = process.env.OUT ?? fileURLToPath(new URL('./screenshots/', import.meta.url))
const prefix = process.env.PREFIX ?? 'overview-'
const query = process.env.QUERY ?? ''
await mkdir(out, { recursive: true })

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
const failures = []

for (const [width, height] of [[1440, 900], [390, 844]]) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', timezoneId: 'Europe/Stockholm',
    deviceScaleFactor: 1, hasTouch: width < 500, isMobile: width < 500 })
  const page = await context.newPage()
  const shot = async (name, fullPage = width < 500) => {
    await page.waitForTimeout(350)
    await page.screenshot({ path: `${out}${prefix}${name}-${width}.png`, fullPage })
  }
  const go = async (path) => { await page.goto(base + path, { waitUntil: 'networkidle' }); await page.waitForTimeout(400) }
  const step = async (name, fn) => {
    try {
      const note = await fn()
      console.log('ok  ', name, width, note === undefined ? '' : JSON.stringify(note))
    } catch (error) {
      failures.push(`${name}-${width}`)
      console.log('FAIL', name, width, String(error).slice(0, 300))
    }
  }
  const overview = (extra = '') => '/?' + [query, extra].filter(Boolean).join('&')
  const ranges = async () => page.locator('.ranges button').allInnerTexts()

  await step('overview', async () => { await go(overview()); await shot('default'); return { ranges: await ranges(), plot: await page.locator('.wealth-plot').boundingBox() } })
  for (const label of await ranges()) {
    await step('range-' + label, async () => {
      await go(overview())
      await page.locator('.ranges button', { hasText: new RegExp(`^${label}$`) }).click()
      await shot('range-' + label.toLowerCase())
      return { bars: await page.locator('.wealth-plot .hit:not(.tag-flag)').count() }
    })
  }
  await step('tooltip', async () => {
    await go(overview())
    const hits = page.locator('.wealth-plot .hit:not(.tag-flag)')
    const target = hits.nth(Math.floor(await hits.count() * .55))
    if (width < 500) await target.tap({ force: true })
    else { const box = await target.boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height * .45) }
    await shot('tooltip', false)
    return (await page.locator('.wealth-plot .tooltip').innerText()).replace(/\s+/g, ' ').slice(0, 260)
  })
  await step('tag', async () => {
    await go(overview())
    const select = page.locator('.tag-control select')
    if (!await select.count()) return 'no tag control'
    await select.selectOption({ index: 1 })
    await shot('tag')
    return await page.locator('.chart-key').innerText()
  })
  await step('accounts', async () => {
    await go('/accounts')
    await shot('accounts', true)
    const toggles = page.locator('.zero-toggle')
    const count = await toggles.count()
    if (count) { await toggles.first().click(); await shot('accounts-zero-open', true) }
    return { zeroToggles: count, rows: await page.locator('.account-row').count() }
  })
  await context.close()
}
await browser.close()
if (failures.length) { console.error('Failed:', failures.join(', ')); process.exit(1) }
