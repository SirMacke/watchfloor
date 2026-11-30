// Captures the account pages, Cash flow, Planning and the Data area for an owner review, at desktop and
// phone width. Works on the synthetic demo seed only.
// Usage: start the app in dev mode on the demo seed (AUTH_MODE=dev pnpm dev), then
//   BASE_URL=http://127.0.0.1:3000 node test/pages-captures.mjs
// For the "nothing closed yet" states start a second instance with WATCHFLOOR_DEMO_CLOSES=0 (the same
// seed without its month closes) and add UNCLOSED=1.
// OUT overrides the output folder (default test/screenshots/, gitignored), PREFIX the file prefix, ONLY
// (comma separated name prefixes) limits the run. Nothing is saved to the database.
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const base = process.env.BASE_URL ?? 'http://127.0.0.1:3000'
const out = process.env.OUT ?? fileURLToPath(new URL('./screenshots/', import.meta.url))
const prefix = process.env.PREFIX ?? 'pages-'
const only = process.env.ONLY?.split(',')
await mkdir(out, { recursive: true })

const PAGES = process.env.UNCLOSED
  ? [['unclosed-cashflow', '/cashflow'], ['unclosed-planning', '/planning'], ['unclosed-data', '/data'], ['unclosed-close', '/entry/close'],
    ['unclosed-overview', '/']]
  : [
    ['accounts', '/accounts'],
    ['class-cash', '/assets/cash'], ['class-brokerage', '/assets/brokerage'], ['class-companies', '/assets/companies'],
    ['class-p2p', '/assets/p2p'], ['class-physical', '/assets/physical'], ['class-crypto', '/assets/crypto'],
    ['class-liabilities', '/assets/liabilities'],
    ['account-spending', '/accounts/demo-bank-spending'], ['account-fx', '/accounts/demo-bank-eur-buffer'], ['account-isk', '/accounts/demo-broker-isk'],
    ['account-usd', '/accounts/social-trading-usd-portfolio'], ['account-exchange', '/accounts/demo-exchange-spot-staking'], ['account-wallet', '/accounts/cold-wallet-btc'],
    ['account-p2p', '/accounts/demo-p2p-loan-book'], ['account-p2p-value', '/accounts/demo-crowd-business-loans'], ['account-kf', '/accounts/demo-broker-kf'],
    ['account-savings', '/accounts/demo-bank-savings'], ['account-rigs', '/accounts/mining-rigs-3'], ['account-company', '/accounts/demo-konsult-ab'],
    ['account-loan', '/accounts/demo-lender-student-loan'], ['account-closed', '/accounts/old-bank-savings'],
    ['cashflow', '/cashflow'], ['planning', '/planning'], ['data', '/data'],
    ['entry-accounts', '/entry/accounts'], ['entry-value', '/entry/value'], ['entry-import', '/entry/import'], ['entry-close', '/entry/close'],
    ['entry-tags', '/entry/tags'], ['help-import', '/help/import'], ['help-avanza', '/help/import/avanza'],
  ]

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
const failures = []
for (const [width, height] of [[1440, 900], [390, 844]]) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', timezoneId: 'Europe/Stockholm',
    deviceScaleFactor: 1, hasTouch: width < 500, isMobile: width < 500 })
  const page = await context.newPage()
  const problems = []
  page.on('console', m => { if (m.type() === 'error') problems.push(m.text().slice(0, 160)) })
  page.on('pageerror', e => problems.push(String(e).slice(0, 160)))
  for (const [name, path] of PAGES) {
    if (only && !only.some(o => name.startsWith(o))) continue
    problems.length = 0
    try {
      const response = await page.goto(base + path, { waitUntil: 'networkidle' })
      await page.waitForTimeout(450)
      await page.screenshot({ path: `${out}${prefix}${name}-${width}.png`, fullPage: true })
      const facts = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - innerWidth, height: document.documentElement.scrollHeight,
        h1: document.querySelector('h1')?.textContent?.trim(), crumb: [...document.querySelectorAll('.breadcrumb li')].map(li => li.textContent.replace('/', '').trim()),
      }))
      const status = response?.status()
      if (status !== 200 || facts.overflow > 0 || problems.length) failures.push(`${name}-${width}`)
      console.log(status === 200 && facts.overflow <= 0 && !problems.length ? 'ok  ' : 'FAIL', name, width, status, JSON.stringify(facts), problems.join(' | '))
    } catch (error) {
      failures.push(`${name}-${width}`)
      console.log('FAIL', name, width, String(error).slice(0, 300))
    }
  }
  await context.close()
}
await browser.close()
console.log(failures.length ? `FAILED: ${failures.join(', ')}` : 'all captures taken')
process.exit(failures.length ? 1 : 0)
