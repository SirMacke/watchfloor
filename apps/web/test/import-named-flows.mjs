// Drives the named-format import wizard (Avanza, Wise, SaveLend, eToro, re-import, archive re-parse) in a headless
// browser and captures it. Usage: start the app on an EMPTY database in dev mode, e.g.
//   AUTH_MODE=dev WATCHFLOOR_DEMO=0 WATCHFLOOR_PGLITE_DIR=<empty dir> WATCHFLOOR_ARCHIVE_DIR=<empty dir> pnpm --filter @watchfloor/web dev --port 3418
// then `BASE_URL=http://127.0.0.1:3418 node test/import-named-flows.mjs`. Output: test/screenshots/entry-named-*.png.
// Uses only the importers' synthetic fixtures and invented names.
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const base = process.env.BASE_URL ?? 'http://127.0.0.1:3418'
const out = fileURLToPath(new URL('./screenshots/', import.meta.url))
const fixtures = fileURLToPath(new URL('../../../packages/importers/test/named/fixtures/', import.meta.url))
await mkdir(out, { recursive: true })

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
// EXTRA_HEADERS (JSON) lets the script drive a production build behind a synthetic Access assertion instead of dev mode.
const extraHTTPHeaders = process.env.EXTRA_HEADERS ? JSON.parse(process.env.EXTRA_HEADERS) : {}
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', timezoneId: 'Europe/Stockholm', extraHTTPHeaders })
// ORIGIN_OVERRIDE: the production gate admits only https origins, so the runner rewrites Origin on API calls.
const origin = process.env.ORIGIN_OVERRIDE ?? base
if (process.env.ORIGIN_OVERRIDE) {
  await context.route('**/api/**', async route => {
    const response = await route.fetch({ headers: { ...route.request().headers(), ...extraHTTPHeaders, origin } })
    await route.fulfill({ response })
  })
}
const page = await context.newPage()
const problems = []
page.on('console', m => { if (m.type() === 'error') problems.push(m.text()) })
page.on('pageerror', e => problems.push(String(e)))
const failures = []
const shot = async (name, fullPage = true) => { await page.waitForTimeout(250); await page.screenshot({ path: `${out}entry-named-${name}-1440.png`, fullPage }); console.log('shot', name) }
async function expectText(text, name) {
  try { await page.getByText(text, { exact: false }).first().waitFor({ timeout: 10000 }); console.log('ok  ', name) }
  catch { failures.push(name); console.log('FAIL', name, '— missing', JSON.stringify(text)) }
}
const go = async path => { await page.goto(base + path, { waitUntil: 'networkidle' }); await page.waitForTimeout(300) }
const api = async (method, url, data) => {
  const r = await page.request.fetch(base + url, { method, data, headers: { origin, 'content-type': 'application/json' } })
  if (!r.ok()) throw new Error(`${method} ${url} → ${r.status()} ${await r.text()}`)
  return r.json()
}

// Accounts through the API (the account dialog is covered by entry-flows.mjs).
await go('/entry/import')
const holder = (await api('POST', '/api/entities', { name: 'Demo Person', kind: 'person' })).id
const account = async (name, extra) => (await api('POST', '/api/accounts', { name, type: 'current', holderId: holder, institutionName: 'Example',
  reportingClass: 'cash', liquidityTier: 'immediate', freshnessDays: 45, openedOn: '2024-12-01', mode: 'total', currencies: ['SEK'], ...extra })).id
await account('Avanza ISK', { institutionName: 'Avanza', reportingClass: 'broker', mode: 'components', type: 'isk' })
await account('Avanza KF', { institutionName: 'Avanza', reportingClass: 'broker', mode: 'components', type: 'endowment_insurance' })
await account('Avanza Sparkonto', { institutionName: 'Avanza', type: 'savings' })
await account('Wise', { institutionName: 'Wise', mode: 'components', type: 'multi_currency', currencies: ['EUR', 'SEK', 'USD'] })
const primary = await account('SaveLend Primary', { institutionName: 'SaveLend', reportingClass: 'p2p', type: 'p2p_loan_book', liquidityTier: 'months' })
await account('SaveLend Second', { institutionName: 'SaveLend', reportingClass: 'p2p', type: 'p2p_loan_book', liquidityTier: 'months' })
await account('eToro', { institutionName: 'eToro', reportingClass: 'broker', type: 'brokerage', currencies: ['USD'], liquidityTier: 'days' })
await api('POST', `/api/accounts/${primary}/values`, { month: '2025-01', balance: '5000.8226', note: 'Synthetic statement' })
await account('Skandia main', { institutionName: 'Skandia' })
await account('Skandia savings', { institutionName: 'Skandia', type: 'savings' })

async function importFiles(files, mapping, name, { reconstruction } = {}) {
  await go('/entry/import')
  if (name === 'avanza') await shot('file', false)
  await page.locator('.drop input[type=file]').setInputFiles(files.map(f => fixtures + f))
  await page.getByRole('table', { name: 'Source accounts' }).waitFor({ timeout: 15000 }).catch(async (error) => {
    await page.screenshot({ path: `${out}debug-${name}.png`, fullPage: true })
    console.log('page errors:', problems, 'note:', await page.locator('.note').allInnerTexts())
    throw error
  })
  for (const [label, accountName] of Object.entries(mapping)) await page.getByLabel(`Account for ${label}`).selectOption({ label: accountName })
  await shot(`${name}-map`)
  await page.getByRole('button', { name: 'Preview' }).click()
  await page.getByRole('table', { name: 'Accounts' }).waitFor({ timeout: 15000 })
  if (reconstruction) await expectText(reconstruction, `${name} reconstruction`)
  await shot(`${name}-preview`)
  await page.getByRole('button', { name: 'Approve' }).click()
  await expectText('the original file is kept encrypted', `${name} committed`)
  await shot(`${name}-done`, false)
}

await importFiles(['avanza-transactions.csv'], { 'Account 1111111': 'Avanza ISK', 'Account 2222222': 'Avanza KF', 'Account 3333333': 'Avanza Sparkonto' }, 'avanza')
await importFiles(['wise-EUR.csv', 'wise-SEK.csv', 'wise-USD.csv'], { 'Wise EUR': 'Wise', 'Wise SEK': 'Wise' }, 'wise')
await importFiles(['savelend-primary.csv', 'savelend-andra-depa.csv'], { 'Portfolio primary': 'SaveLend Primary', 'Portfolio andra-depa': 'SaveLend Second' },
  'savelend', { reconstruction: '2025-02' })
await importFiles(['etoro-account-statement.xlsx'], { 'eToro etoro': 'eToro' }, 'etoro')
// PDF bank statements: two accounts in one import, the transfer between them paired.
await importFiles(['skandia-statement.pdf', 'skandia-sparkonto.pdf'],
  { 'Skandia 9150-000.000-1': 'Skandia main', 'Skandia 9150-000.000-2': 'Skandia savings' }, 'skandia-pdf')

// Re-import: the mapping is remembered and every row is a duplicate.
await go('/entry/import')
await page.locator('.drop input[type=file]').setInputFiles(fixtures + 'avanza-transactions.csv')
await expectText('as last time', 'mapping remembered')
await shot('reimport-map')
await page.getByRole('button', { name: 'Preview' }).click()
await expectText('Imported before', 'reimport flagged')
await shot('reimport-preview')

// Archive: re-parse the first import from its encrypted original.
await go('/entry/import')
await page.getByRole('table', { name: 'Archived imports' }).waitFor({ timeout: 10000 })
await shot('archive', false)
await page.getByRole('button', { name: 'Read again' }).last().click()
await expectText('Read again from the saved original', 'archive re-parse')
await shot('reparse-preview')

await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(300)
await page.screenshot({ path: `${out}entry-named-reparse-preview-390.png`, fullPage: true })

await browser.close()
if (problems.length) console.log('console errors:', problems)
console.log(failures.length ? `FAILED: ${failures.join(', ')}` : 'all checks passed')
process.exit(failures.length || problems.length ? 1 : 0)
