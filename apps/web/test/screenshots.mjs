// Captures the main pages for visual comparison with design/rev5/screenshots, and the README's screenshots.
// Usage: start the app (AUTH_MODE=dev pnpm dev), then `pnpm --filter @watchfloor/web screenshots`.
// BASE_URL overrides the address. Output goes to test/screenshots/ (gitignored) unless OUT names a folder.
// SIZES is a list of viewports (default 1440x900); one narrower than 600 px is captured as a phone (touch).
// ONLY limits the pages; SUFFIX is added to each name (`overview-empty-1440.png` with SUFFIX=-empty).
//
// The README set in design/app-screenshots/ (synthetic demo only), with the demo on :3000 and an empty
// instance (WATCHFLOOR_DEMO=0 and a fresh WATCHFLOOR_PGLITE_DIR) on :3001:
//   OUT=../../design/app-screenshots/ ONLY=overview,accounts,account-broker,cashflow,planning,data,entry-value-total node test/screenshots.mjs
//   OUT=../../design/app-screenshots/ ONLY=overview SIZES=390x844 node test/screenshots.mjs
//   OUT=../../design/app-screenshots/ ONLY=overview SUFFIX=-empty SIZES=1440x900,390x844 BASE_URL=http://127.0.0.1:3001 node test/screenshots.mjs
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const base = process.env.BASE_URL ?? 'http://127.0.0.1:3000'
const out = process.env.OUT ? process.env.OUT.replace(/[\\/]?$/, '/') : fileURLToPath(new URL('./screenshots/', import.meta.url))
const suffix = process.env.SUFFIX ?? ''
const pages = [
  ['overview', '/'],
  ['overview-tag', '/?tag=motorcycle'],
  ['accounts', '/accounts'],
  ['account-broker', '/accounts/demo-broker-isk'],
  ['account-crypto', '/assets/crypto'],
  ['account-p2p', '/assets/p2p'],
  ['account-physical', '/assets/physical'],
  ['account-bank', '/assets/cash'],
  ['company', '/accounts/demo-konsult-ab'],
  ['cashflow', '/cashflow'],
  ['planning', '/planning'],
  ['data', '/data'],
  ['entry-value-total', '/entry/value?account=demo-bank-spending'],
]
const sizes = (process.env.SIZES ?? '1440x900').split(',').map(size => size.split('x').map(Number))
const only = process.env.ONLY?.split(',')

await mkdir(out, { recursive: true })
// Use the bundled Chromium when installed, otherwise the system Chrome.
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
let failed = false
for (const [width, height] of sizes) {
  const phone = width < 600
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', timezoneId: 'Europe/Stockholm',
    deviceScaleFactor: 1, hasTouch: phone, isMobile: phone })
  const page = await context.newPage()
  const problems = []
  page.on('console', message => { if (['error', 'warning'].includes(message.type())) problems.push(message.text()) })
  page.on('pageerror', error => problems.push(String(error)))
  for (const [name, path] of pages) {
    if (only && !only.includes(name)) continue
    problems.length = 0
    const response = await page.goto(base + path, { waitUntil: 'networkidle' })
    await page.waitForTimeout(250)
    const file = `${out}${name}${suffix}-${width}.png`
    await page.screenshot({ path: file, fullPage: false })
    const overflow = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)
    console.log(`${response?.status()} ${name}${suffix}-${width}.png  overflow ${overflow}px${problems.length ? '  ! ' + problems.join(' | ') : ''}`)
    if (response?.status() !== 200 || problems.length) failed = true
  }
  await context.close()
}
await browser.close()
process.exit(failed ? 1 : 0)
