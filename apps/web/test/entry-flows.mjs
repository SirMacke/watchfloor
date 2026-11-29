// Drives the entry screens end to end in a headless browser and captures them.
// Usage: start the app on an EMPTY database in dev mode, e.g.
//   AUTH_MODE=dev WATCHFLOOR_DEMO=0 WATCHFLOOR_PGLITE_DIR=<empty dir> pnpm --filter @watchfloor/web dev --port 3417
// then `BASE_URL=http://127.0.0.1:3417 node test/entry-flows.mjs`. Output: test/screenshots/entry-*.png (gitignored).
// Uses only the importers' synthetic fixtures and invented names.
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const base = process.env.BASE_URL ?? 'http://127.0.0.1:3417'
const out = fileURLToPath(new URL('./screenshots/', import.meta.url))
const fixtures = fileURLToPath(new URL('../../../packages/importers/test/fixtures/', import.meta.url))
await mkdir(out, { recursive: true })

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', timezoneId: 'Europe/Stockholm' })
const page = await context.newPage()
const problems = []
page.on('console', m => { if (m.type() === 'error') problems.push(m.text()) })
page.on('pageerror', e => problems.push(String(e)))
const failures = []
const shot = async name => { await page.waitForTimeout(200); await page.screenshot({ path: `${out}entry-${name}-1440.png` }); console.log('shot', name) }
async function expectText(text, name) {
  try { await page.getByText(text, { exact: false }).first().waitFor({ timeout: 8000 }); console.log('ok  ', name) }
  catch { failures.push(name); console.log('FAIL', name, '— missing', JSON.stringify(text)) }
}
const go = async path => { await page.goto(base + path, { waitUntil: 'networkidle' }); await page.waitForTimeout(300) }
const api = (method, url, data) => page.request.fetch(base + url, { method, data, headers: { origin: base, 'content-type': 'application/json' } })

// 0. First run: an empty instance explains the order of the first steps.
await go('/')
await expectText('Getting started', 'first-run guide on the empty overview')
await expectText('Enter a value or import a file', 'first-run guide lists the steps')
await shot('first-run')
await go('/entry/value')
await expectText('Add an account first', 'value entry waits for an account')

// 1. Accounts: first account with a new owner.
await go('/entry/accounts')
await expectText('No accounts yet', 'empty accounts explain themselves')
await shot('accounts-empty')
await page.getByRole('button', { name: 'New' }).click()
await page.locator('#acc-name').fill('Example Bank · Spending')
await page.locator('#acc-holder').selectOption('new')
await page.getByLabel('Owner name').fill('Demo Person')
await page.locator('#acc-inst').fill('Example Bank')
await page.locator('#acc-open').fill('2024-01-01')
await shot('account-dialog')
await page.getByRole('button', { name: 'Save' }).click()
await expectText('Saved', 'account created')
// A wallet in components mode and a company account, through the same dialog.
for (const [name, cls, inst] of [['Example Wallet', 'crypto', 'Self custody'], ['Övningsbolaget Fiktiv AB', 'company', 'Company books']]) {
  await page.getByRole('button', { name: 'New' }).click()
  await page.locator('#acc-name').fill(name)
  await page.locator('#acc-class').selectOption(cls)
  await page.locator('#acc-inst').fill(inst)
  await page.locator('#acc-open').fill('2024-11-01')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.waitForTimeout(500)
}
await expectText('3 accounts', 'three accounts listed')
await shot('accounts')

// 2. Manual values: total balance, re-submission, correction; holdings for the wallet.
await go('/entry/value')
await page.locator('#v-month').fill('2026-10')
await page.locator('#v-balance').fill('12500')
await page.locator('#v-note').fill('Synthetic statement')
await page.getByRole('button', { name: 'Save' }).click()
await expectText('Saved', 'value saved')
await shot('value')
await page.getByRole('button', { name: 'Save' }).click()
await expectText('No change', 'same value is a no-op')
await page.locator('#v-balance').fill('12600')
await page.getByRole('button', { name: 'Save' }).click()
await expectText('Corrected', 'changed value is a correction')
await page.locator('#v-account').selectOption({ label: 'Example Wallet' })
await page.locator('#v-month').fill('2026-10')
await page.getByLabel('Symbol').fill('TBTC')
await page.getByLabel('Quantity').fill('0.25')
await page.getByLabel('Price', { exact: true }).fill('400000')
await page.getByRole('button', { name: 'Save' }).click()
await expectText('Saved', 'holdings saved')
await shot('value-holdings')

// 3. Import: Swedish bank CSV (map → preview → approve → re-import), then SIE4.
await go('/entry/import')
for (const name of ['Avanza', 'Montrose', 'eToro', 'SaveLend', 'Kameo', 'FundingPartner', 'Wise', 'Revolut', 'PayPal']) {
  if (!(await page.locator('.drop-formats').innerText()).includes(name)) failures.push(`format list names ${name}`)
}
await shot('import-file')
// A file that is not a statement stops at the first step with a plain message.
await page.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello world\nthis is not a statement\n') })
await expectText('Not a statement we can read', 'unreadable file is refused at step 1')
await page.locator('input[type=file]').setInputFiles(fixtures + 'bank-swedish.csv')
await page.locator('#i-enc').waitFor()
// The Windows-1252 encoding is detected, and no account is chosen for the owner.
if (await page.locator('#i-enc').inputValue() !== 'cp1252') failures.push('encoding detected'); else console.log('ok   encoding detected')
if (await page.locator('#i-account').inputValue() !== '') failures.push('no account preselected'); else console.log('ok   no account preselected')
await page.locator('#i-account').selectOption({ label: 'Example Bank · Spending' })
await page.locator('#i-order').selectOption('newest-first')
await shot('import-map')
await page.getByRole('button', { name: 'Preview' }).click()
await expectText('Approve', 'csv preview')
await shot('import-preview')
await page.getByRole('button', { name: 'Approve' }).click()
await expectText('Imported', 'csv committed')
await shot('import-done')
await page.getByRole('button', { name: 'Next file' }).click()
await page.locator('input[type=file]').setInputFiles(fixtures + 'bank-swedish.csv')
await page.locator('#i-enc').waitFor()
await page.locator('#i-account').selectOption({ label: 'Example Bank · Spending' })
await page.locator('#i-order').selectOption('newest-first')
await page.getByRole('button', { name: 'Preview' }).click()
await expectText('Imported before', 're-import flagged')
await shot('import-reimport')
await page.getByRole('button', { name: 'Approve' }).click()
await expectText('No change', 're-import is a no-op')
await page.getByRole('button', { name: 'Next file' }).click()
await page.locator('input[type=file]').setInputFiles(fixtures + 'ovningsbolaget-fiktiv-ab.se')
await page.locator('#i-sie-account').waitFor()
await page.locator('#i-sie-account').selectOption({ label: 'Övningsbolaget Fiktiv AB' })
await page.locator('#i-cond').check()
await page.getByRole('button', { name: 'Preview' }).click()
await expectText('Övningsbolaget Fiktiv AB · new', 'sie preview')
await shot('import-sie-preview')
await page.getByRole('button', { name: 'Approve' }).click()
await expectText('Imported', 'sie committed')

// 4. Close the last finished month from Data (the real close route), make sure October is closed, correct it after
//    a late value, show the history.
await go('/data')
const requests = []
page.on('request', r => { if (r.method() === 'POST') requests.push(new URL(r.url()).pathname) })
await page.getByRole('button', { name: /^Close [A-Z][a-z]+ \d{4}( anyway)?$/ }).click()
await expectText('is closed', 'month closed from Data')
if (!requests.includes('/api/closes')) failures.push('Data close posts to /api/closes'); else console.log('ok   Data close posts to /api/closes')
await shot('data-closed')
await page.reload({ waitUntil: 'networkidle' })
if (await page.locator('.coverage-mark.closed').count() === 0) failures.push('close survives a reload'); else console.log('ok   close survives a reload')
await go('/entry/close')
await page.locator('#c-month').fill('2026-10')
const closeButton = page.getByRole('button', { name: 'Close month', exact: true })
if (await closeButton.count()) {
  await closeButton.click()
  await expectText('is closed', 'month closed')
}
const accounts = await (await page.request.get(base + '/api/entry/context')).json()
const spending = accounts.accounts.find(a => a.name === 'Example Bank · Spending')
const late = await api('POST', `/api/accounts/${spending.id}/values`, { month: '2026-10', balance: '12750' })
if (!late.ok()) failures.push('late value')
await page.locator('#c-reason').fill('Late synthetic statement')
await page.getByRole('button', { name: 'Update closed months' }).click()
await expectText('1 month updated', 'correction published')
await shot('close')

// 5. Tags: a tag, a tagged movement and a milestone.
await go('/entry/tags?month=2025-03')
await page.locator('#t-name').fill('Example hobby')
await page.locator('form').filter({ has: page.locator('#t-name') }).getByRole('button', { name: 'Add' }).click()
await expectText('Added', 'tag created')
await page.locator('table[aria-label=Movements] .chip').first().click()
const pressed = await page.locator('table[aria-label=Movements] .chip[aria-pressed=true]').first().waitFor({ timeout: 8000 }).then(() => true, () => false)
if (!pressed) failures.push('movement tagged'); else console.log('ok   movement tagged')
await page.locator('#m-date').fill('2025-03-01')
await page.locator('#m-label').fill('Example start')
await page.locator('#m-tag').selectOption({ label: 'Example hobby' })
await page.locator('form').filter({ has: page.locator('#m-date') }).getByRole('button', { name: 'Add' }).click()
await expectText('Example start', 'milestone created')
await shot('tags')

// 6. CSRF: a cross-site form-style post is refused.
const forged = await page.request.fetch(base + '/api/tags', { method: 'POST', data: 'name=x', headers: { origin: 'http://evil.example.test', 'content-type': 'application/x-www-form-urlencoded' } })
if (forged.status() !== 403) failures.push('cross-origin post refused'); else console.log('ok   cross-origin post refused')
const plain = await page.request.fetch(base + '/api/tags', { method: 'POST', data: 'name=x', headers: { origin: base, 'content-type': 'text/plain' } })
if (plain.status() !== 415) failures.push('non-JSON post refused'); else console.log('ok   non-JSON post refused')

// 7. Phone width.
await page.setViewportSize({ width: 390, height: 844 })
await go('/entry/value')
await page.screenshot({ path: `${out}entry-value-390.png`, fullPage: true })
await go('/entry/import')
await page.screenshot({ path: `${out}entry-import-390.png`, fullPage: true })

await browser.close()
if (problems.length) console.log('console:', [...new Set(problems)].join(' | '))
console.log(failures.length ? `FAILED: ${failures.join(', ')}` : 'all flows passed')
process.exit(failures.length ? 1 : 0)
