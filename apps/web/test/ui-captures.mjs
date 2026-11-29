// Captures the screens and interaction states a UI review looks at, at desktop and phone width.
// Usage: start the app in dev mode on the synthetic demo seed (AUTH_MODE=dev pnpm dev), then
//   BASE_URL=http://127.0.0.1:3000 node test/ui-captures.mjs
// For the first-run screens, start it on an EMPTY database instead and add EMPTY=1:
//   AUTH_MODE=dev WATCHFLOOR_DEMO=0 WATCHFLOOR_PGLITE_DIR=<empty dir> pnpm --filter @watchfloor/web dev --port 3417
//   EMPTY=1 BASE_URL=http://127.0.0.1:3417 node test/ui-captures.mjs
// OUT overrides the output folder (default test/screenshots/, gitignored), PREFIX the file prefix, ONLY (comma
// separated name prefixes) limits the run. Nothing is saved to the database: previews stop before approval and
// the one save is aborted. Uses only the importers' synthetic fixtures.
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const base = process.env.BASE_URL ?? 'http://127.0.0.1:3000'
const out = process.env.OUT ?? fileURLToPath(new URL('./screenshots/', import.meta.url))
const prefix = process.env.PREFIX ?? 'ui-'
const only = process.env.ONLY?.split(',')
const generic = fileURLToPath(new URL('../../../packages/importers/test/fixtures/', import.meta.url))
const named = fileURLToPath(new URL('../../../packages/importers/test/named/fixtures/', import.meta.url))
await mkdir(out, { recursive: true })

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
const failures = []

async function session(width, height, run) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', timezoneId: 'Europe/Stockholm',
    deviceScaleFactor: 1, hasTouch: width < 500, isMobile: width < 500 })
  const page = await context.newPage()
  const shot = async (name, fullPage = true) => {
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${out}${prefix}${name}-${width}.png`, fullPage })
  }
  const go = async (path) => { await page.goto(base + path, { waitUntil: 'networkidle' }); await page.waitForTimeout(350) }
  const step = async (name, fn) => {
    if (only && !only.some(o => name.startsWith(o))) return
    try {
      const note = await fn()
      console.log('ok  ', name, width, note === undefined ? '' : JSON.stringify(note))
    } catch (error) {
      failures.push(`${name}-${width}`)
      console.log('FAIL', name, width, String(error).slice(0, 300))
    }
  }
  /** Width of the page beyond the viewport: 0 means no sideways page scroll. */
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  await run({ page, shot, go, step, overflow, width })
  await context.close()
}

const emptyFlows = async ({ shot, go, step, overflow }) => {
  for (const [name, path] of [['empty-overview', '/'], ['empty-accounts', '/accounts'], ['empty-cashflow', '/cashflow'], ['empty-planning', '/planning'],
    ['empty-data', '/data'], ['empty-entry-accounts', '/entry/accounts'], ['empty-entry-value', '/entry/value'], ['empty-entry-import', '/entry/import']]) {
    await step(name, async () => { await go(path); await shot(name); return { overflow: await overflow() } })
  }
}

const demoFlows = async ({ page, shot, go, step, overflow }) => {
  const drop = files => page.locator('.drop input[type=file]').setInputFiles(files)

  for (const [name, path] of [['data', '/data'], ['entry-import', '/entry/import'], ['entry-close', '/entry/close'], ['entry-value', '/entry/value'],
    ['account-broker', '/accounts/demo-broker-isk'], ['account-kf', '/accounts/demo-broker-kf'], ['account-usd', '/accounts/social-trading-usd-portfolio'],
    ['account-crypto', '/assets/crypto'], ['account-company', '/accounts/demo-konsult-ab']]) {
    await step(name, async () => { await go(path); await shot(name); return { overflow: await overflow() } })
  }

  await step('data-source-dialog', async () => {
    await go('/data')
    await page.getByRole('button', { name: /Update · Demo Bank/ }).click()
    await shot('data-source-dialog', false)
    return (await page.locator('dialog[open]').innerText()).replace(/\s+/g, ' ').slice(0, 200)
  })

  await step('menu-add', async () => {
    await go('/')
    await page.getByRole('button', { name: 'Add' }).click()
    await shot('menu-add', false)
    return await page.locator('#quick-menu a').allInnerTexts()
  })

  await step('account-dialog', async () => {
    await go('/entry/accounts?new')
    await shot('account-dialog', false)
    await page.locator('#acc-class').selectOption('broker')
    await page.locator('dialog[open] summary').click()
    await shot('account-dialog-broker', false)
    return { types: await page.locator('#acc-type option').allInnerTexts(), focus: await page.evaluate(() => document.activeElement?.id) }
  })

  await step('value-holdings', async () => {
    await go('/entry/value')
    const options = await page.locator('#v-account option').allInnerTexts()
    await page.locator('#v-account').selectOption({ label: options.find(o => o.includes('Cold wallet')) })
    await shot('value-holdings')
    const save = await page.getByRole('button', { name: 'Save' }).boundingBox()
    return { overflow: await overflow(), saveRight: Math.round(save.x + save.width), currency: await page.getByLabel('Price currency').first().isVisible() }
  })

  await step('value-saving', async () => {
    await go('/entry/value')
    // Held, then aborted: the busy label is on screen and nothing reaches the database.
    await page.route('**/api/accounts/*/values', async (route) => { await new Promise(r => setTimeout(r, 1500)); await route.abort() })
    const options = await page.locator('#v-account option').allInnerTexts()
    await page.locator('#v-account').selectOption({ label: options.find(o => o.includes('Savings')) })
    await page.locator('#v-balance').fill('1000')
    await page.locator('form button[type=submit]').click()
    await page.waitForTimeout(400)
    await shot('value-saving', false)
    const label = await page.locator('form button[type=submit]').innerText()
    await page.waitForTimeout(1500)
    await page.unroute('**/api/accounts/*/values')
    return label
  })

  await step('import-named-map', async () => {
    await go('/entry/import')
    await drop([named + 'avanza-transactions.csv'])
    await page.getByRole('table', { name: 'Source accounts' }).waitFor({ timeout: 15000 })
    await shot('import-avanza-map')
    const preview = await page.getByRole('button', { name: 'Preview' }).boundingBox()
    return { overflow: await overflow(), previewRight: Math.round(preview.x + preview.width) }
  })

  await step('import-csv', async () => {
    await go('/entry/import')
    await drop([generic + 'bank-swedish.csv'])
    await page.locator('#i-enc').waitFor({ timeout: 15000 })
    await shot('import-csv-map')
    const state = { encoding: await page.locator('#i-enc').inputValue(), account: await page.locator('#i-account').inputValue() }
    await page.locator('#i-account').selectOption({ index: 1 })
    await page.locator('#i-order').selectOption('newest-first')
    await page.getByRole('button', { name: 'Preview' }).click()
    await page.getByRole('button', { name: 'Approve' }).waitFor({ timeout: 15000 })
    await shot('import-csv-preview')
    return { ...state, overflow: await overflow() }
  })

  await step('import-bad-file', async () => {
    await go('/entry/import')
    await drop({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello world\nthis is not a statement\n') })
    await page.locator('.entry-panel .note.error').waitFor({ timeout: 15000 })
    await shot('import-bad-file')
    return { note: await page.locator('.entry-panel .note.error').innerText(), step: await page.locator('.steps [aria-current]').innerText() }
  })

  await step('loading-nav', async () => {
    await go('/')
    await page.route('**/api/accounts**', async (route) => { await new Promise(r => setTimeout(r, 2500)); await route.continue() })
    await page.getByRole('link', { name: 'Accounts', exact: true }).first().click()
    await page.waitForTimeout(900)
    await shot('loading-nav', false)
    const bar = await page.locator('.nuxt-loading-indicator').evaluate(el => ({ width: el.style.width || el.style.transform, opacity: el.style.opacity })).catch(() => null)
    await page.waitForTimeout(2500)
    await page.unroute('**/api/accounts**')
    return bar
  })
}

const flows = process.env.EMPTY ? emptyFlows : demoFlows
await session(1440, 900, flows)
await session(390, 844, flows)
await browser.close()
console.log(failures.length ? `FAILED: ${failures.join(', ')}` : 'all captures taken')
process.exit(failures.length ? 1 : 0)
