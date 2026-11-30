// Checks how accrued interest is shown (D-0030), by mouse at 1440 px and by touch at 390 px: the breakdown under
// an account's value, the held-back top of its history columns and the month's detail, the line on the Accounts
// list and the cash class page, the Overview's liquid figure, and the optional field on Enter value.
// Synthetic demo data only.
//
// The demo seed has one savings account with accrued interest. The check also needs an account whose whole value
// is interest that is not paid out, so it runs on a THROWAWAY copy of the seed in which an emptied account gets
// such a value (the demo clock is fixed, so a value entered through the form would not be on the pages yet).
// Never run `prepare` on a database you want to keep.
//   WATCHFLOOR_PGLITE_DIR=<new dir> pnpm --filter @watchfloor/db seed:demo
//   node test/accrued-check.mjs prepare <that dir>
//   AUTH_MODE=dev WATCHFLOOR_DEMO=1 WATCHFLOOR_PGLITE_DIR=<that dir> pnpm --filter @watchfloor/web dev --port 3461
//   BASE_URL=http://127.0.0.1:3461 node test/accrued-check.mjs
// OUT (a folder) also saves a screenshot of each state. Exits 1 when a check fails.
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const [mode, arg] = process.argv.slice(2)
const out = process.env.OUT
const base = process.env.BASE_URL ?? 'http://127.0.0.1:3461'
/** The demo account that pays interest once a year, and one that was emptied long ago. */
const SAVINGS = '/accounts/demo-bank-savings', EMPTIED = 'demo-bank-travel-account'
const INTEREST = '214.35'

if (mode === 'prepare') {
  if (!arg) throw new Error('prepare needs the PGlite directory of a throwaway demo copy')
  const resolve = createRequire(new URL('../../../packages/db/package.json', import.meta.url)).resolve
  const load = name => import(pathToFileURL(resolve(name)).href)
  const { PGlite } = await load('@electric-sql/pglite')
  const { btree_gist } = await load('@electric-sql/pglite/contrib/btree_gist')
  const db = new PGlite(arg, { extensions: { btree_gist } })
  // Recorded before the demo clock, with the note an instance from before D-0030 would carry.
  const done = await db.query(`insert into observation (account_id, scope, effective_date, recorded_at, amount, accrued, unit, source_kind,
      source_scope, source_fingerprint, status, reason)
    select id, 'account_total', '2026-10-31', '2026-11-01T06:00:00Z', $1, $1, 'SEK', 'statement', 'manual', 'accrued-check:2026-10', 'value', $2
    from account where slug = $3 on conflict do nothing`,
  [INTEREST, `Statement balance ${INTEREST} incl. accrued interest ${INTEREST} (synthetic)`, EMPTIED])
  console.log(done.affectedRows ? `${EMPTIED} now holds ${INTEREST} SEK of accrued interest` : 'already prepared')
  await db.close()
  process.exit(0)
}
if (mode) {
  console.error('Usage: node test/accrued-check.mjs [prepare <pglite dir>]')
  process.exit(2)
}

let failed = 0
function check(name, actual, expected) {
  const ok = typeof expected === 'function' ? expected(actual) : actual === expected
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(actual)}`}`)
}
const number = text => Number(String(text).replace(/[^\d.−-]/g, '').replace('−', '-'))

if (out) await mkdir(out, { recursive: true })
const browser = await chromium.launch()
const shot = async (page, name) => { if (out) await page.screenshot({ path: `${out}/${name}.png`, fullPage: true }) }

// Enter value: the optional field, its help and the value the two figures make, at 1440 px.
const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } })
{
  const page = await desktop.newPage()
  await page.goto(`${base}/entry/value?account=${EMPTIED}`, { waitUntil: 'networkidle' })
  await page.locator('#v-accrued').waitFor()
  check('Enter value offers accrued interest on a cash account', await page.locator('#v-accrued').count(), 1)
  check('with one line of help', (await page.locator('#v-accrued-help').innerText()).includes('not paid out'), true)
  await page.fill('#v-balance', '0')
  await page.fill('#v-accrued', INTEREST)
  check('and shows the value the two make', (await page.locator('#v-accrued-help b').innerText()).replace(/\s+/g, ' '), 'Value 214 SEK')
  await shot(page, 'enter-value-1440')
  await page.locator('button.primary').click()
  const saved = page.locator('.actions .note', { hasText: /Saved|Corrected|No change/ })
  await saved.waitFor()
  check('the value is saved', await saved.count(), 1)
  await page.selectOption('#v-account', { label: 'Demo Broker · ISK' })
  check('a broker account has no such field', await page.locator('#v-accrued').count(), 0)
  await page.close()
}

async function pages(context, label, touch) {
  const page = await context.newPage()
  const point = async (locator) => {
    const box = await locator.boundingBox()
    if (touch) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
    else await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  }
  const noScroll = async name => check(`${label}: ${name} does not scroll sideways`,
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)

  // An account where part of the value is accrued.
  await page.goto(base + SAVINGS, { waitUntil: 'networkidle' })
  const parts = page.locator('.value-parts')
  check(`${label}: the savings page splits its value`, await parts.count(), 1)
  const text = (await parts.innerText()).replace(/\s+/g, ' ')
  check(`${label}: into available and accrued interest with its payout day`, text, value => /Available [\d ]+ SEK/.test(value) && /Accrued interest [\d ]+ SEK ?paid 31 Dec/.test(value))
  const total = number(await page.locator('.chart-number span').first().innerText())
  const [available, accrued] = (await parts.locator('b').allInnerTexts()).map(number)
  check(`${label}: the two add up to the value`, available + accrued, total)
  check(`${label}: the hero is labelled Value`, await page.locator('#balance-title').innerText(), 'Value')
  const caps = page.locator('.account-plot .column-cap')
  check(`${label}: columns of the year carry a held-back top`, await caps.count(), count => count >= 10)
  const heights = await caps.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height))
  check(`${label}: each tall enough to see`, Math.min(...heights), height => height >= 2.5)
  await point(page.locator('.account-plot .hit').last())
  const tip = page.locator('.account-plot .tooltip')
  await tip.waitFor()
  const detail = (await tip.innerText()).replace(/\s+/g, ' ')
  check(`${label}: the month's detail names both parts`, detail, value => /Available [\d ]+ SEK/.test(value) && /Accrued [\d ]+ SEK/.test(value))
  if (touch) check(`${label}: the detail is docked`, await tip.evaluate(node => node.classList.contains('is-docked')), true)
  check(`${label}: the summary lists accrued interest with the day it is paid`, (await page.locator('.account-facts .fact-accrued').innerText()).replace(/\s+/g, ' '),
    value => /^Accrued interest ?paid 31 Dec [\d ]+$/.test(value.trim()))
  await noScroll('the savings page')
  await shot(page, `savings-${label}`)

  // An account that is nothing but accrued interest.
  await page.goto(`${base}/accounts/${EMPTIED}`, { waitUntil: 'networkidle' })
  check(`${label}: an account of only accrued interest shows its value`, number(await page.locator('.chart-number span').first().innerText()), 214)
  check(`${label}: and nothing available`, (await page.locator('.value-parts').innerText()).replace(/\s+/g, ' '), value => /Available 0 SEK/.test(value) && /Accrued interest 214 SEK ?paid 31 Dec/.test(value))
  await noScroll('the emptied account page')
  await shot(page, `only-accrued-${label}`)

  // The Accounts list and the class page keep the totals and say what part is accrued.
  await page.goto(`${base}/accounts`, { waitUntil: 'networkidle' })
  const marked = page.locator('.account-row:has(.account-accrued)')
  check(`${label}: the Accounts list marks both accounts`, await marked.count(), 2)
  check(`${label}: with the accrued part under the value`, (await marked.first().locator('.account-accrued').innerText()).replace(/\s+/g, ' ').trim(), value => /^(incl\. )?[\d ]+ accrued$/.test(value))
  check(`${label}: and a note on what it means`, await marked.first().locator('.account-accrued').getAttribute('title'), value => value.includes('cannot be withdrawn'))
  await noScroll('the Accounts list')
  await shot(page, `accounts-${label}`)

  await page.goto(`${base}/assets/cash`, { waitUntil: 'networkidle' })
  check(`${label}: the cash class says how much of it is accrued`, (await page.locator('.class-accrued-line').innerText()).replace(/\s+/g, ' '),
    value => /^Includes [\d ]+ SEK accrued interest, not paid out yet$/.test(value))
  check(`${label}: and marks the accounts`, await page.locator('.class-accrued').count(), 2)
  await noScroll('the cash class page')
  await shot(page, `cash-class-${label}`)

  // Liquid leaves accrued interest out; net worth and the cash class count it.
  const overview = await (await page.request.get(`${base}/api/overview`)).json()
  const latest = overview.history.at(-1)
  const liquid = ['cash', 'broker', 'crypto'].reduce((sum, key) => sum + Number(latest.assets[key]), 0)
  check(`${label}: liquid is cash, brokerage and crypto less accrued interest`, Number(overview.kpis.liquid), liquid - Number(overview.kpis.accrued))
  check(`${label}: the accrued part is both accounts'`, Number(overview.kpis.accrued), value => value > 214)
  await page.goto(base + '/', { waitUntil: 'networkidle' })
  check(`${label}: the Overview says what Liquid leaves out`, await page.locator('.allocation-liquid').getAttribute('title'), value => value.includes('accrued interest'))
  await page.close()
}

await pages(desktop, '1440-mouse', false)
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
await pages(phone, '390-touch', true)
{
  const page = await phone.newPage()
  await page.goto(`${base}/entry/value?account=${EMPTIED}`, { waitUntil: 'networkidle' })
  const box = await page.locator('#v-accrued').boundingBox()
  check('390-touch: the accrued field is a 44 px target', box.height, height => height >= 44)
  check('390-touch: with 16 px text', await page.locator('#v-accrued').evaluate(node => getComputedStyle(node).fontSize), '16px')
  check('390-touch: Enter value does not scroll sideways', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)
  await shot(page, 'enter-value-390')
  await page.close()
}
await browser.close()
console.log(failed ? `${failed} check(s) failed` : 'All checks passed')
process.exit(failed ? 1 : 0)
