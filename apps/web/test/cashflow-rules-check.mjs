// Checks the savings-only setting of a cash account (D-0032) and the own categorisation rules on the Cash flow page
// (D-0033), by mouse at 1440 px and by touch at 390 px: the list of unclassified texts, a rule made from one, an
// error from the server, editing, and deleting with a second click (never a browser dialog).
// Synthetic demo data only.
//
// The demo seed has no imported payment without a category, so the check needs a THROWAWAY copy of it with a few
// invented ones. Never run `seed` on a database you want to keep.
//   WATCHFLOOR_PGLITE_DIR=<new dir> pnpm --filter @watchfloor/db seed:demo
//   node test/cashflow-rules-check.mjs seed <that dir>
//   AUTH_MODE=dev WATCHFLOOR_DEMO=1 WATCHFLOOR_PGLITE_DIR=<that dir> pnpm --filter @watchfloor/web dev --port 3448
//   BASE_URL=http://127.0.0.1:3448 node test/cashflow-rules-check.mjs
// The check leaves the rules and the account as it found them. OUT (a folder) also saves a screenshot of each state.
// Exits 1 when a check fails.
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const [mode, arg] = process.argv.slice(2)
const out = process.env.OUT
const base = process.env.BASE_URL ?? 'http://127.0.0.1:3448'
const TAP = 44
/** Invented payments: text (`{n}` a running number), how many, and the amount of each. */
const TEXTS = [
  ['Exempel Kiosk {n}', 9, 85], ['Exempel Matbod {n}', 8, 410], ['Swish till Exempel Klubb', 7, 250], ['Kortköp Exempel Blommor {n}', 6, 320],
  ['BG 1234-56{n} EXEMPELBUTIK', 5, 1190], ['Överföring Exempel Sparmål', 5, 2000], ['Exempel Frisör AB', 4, 540], ['Exempel Cykelverkstad', 3, 890],
]
const FIRST = { text: /^Exempel Kiosk \d+$/, pattern: 'exempel kiosk *', count: 9 }

if (mode === 'seed') {
  if (!arg) throw new Error('seed needs the PGlite directory of a throwaway demo copy')
  const resolve = createRequire(new URL('../../../packages/db/package.json', import.meta.url)).resolve
  const load = name => import(pathToFileURL(resolve(name)).href)
  const { PGlite } = await load('@electric-sql/pglite')
  const { btree_gist } = await load('@electric-sql/pglite/contrib/btree_gist')
  const db = new PGlite(arg, { extensions: { btree_gist } })
  // Spread over the ten months before this one, so they are inside the twelve-month window whenever this runs.
  const now = new Date()
  let n = 0
  for (const [text, count, each] of TEXTS) {
    for (let i = 0; i < count; i++) {
      n += 1
      const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1 - (i * 3 + n) % 10, 3 + n * 7 % 24)).toISOString().slice(0, 10)
      await db.query(
        `insert into movement (id, account_id, effective_date, amount, unit, flow_type, category, description, classification, source_kind, source_fingerprint)
         values ($1, 'acc_spending', $2, $3, 'SEK', 'spending', 'unclassified', $4, 'import', 'import', $5)`,
        [`mov_synthetic_${n}`, date, String(-(each + i * 13 % 40)), text.replace('{n}', String(100 + n)), `synthetic-${n}`],
      )
    }
  }
  console.log(`${n} invented imported payments on the demo spending account`)
  await db.close()
  process.exit(0)
}
if (mode) {
  console.error('Usage: node test/cashflow-rules-check.mjs [seed <pglite dir>]')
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
  const errors = [], dialogs = []
  page.on('pageerror', error => errors.push(String(error)))
  // The refused rule below is a 400 the browser reports on its own.
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('400')) errors.push(message.text()) })
  page.on('dialog', (dialog) => { dialogs.push(dialog.message()); dialog.dismiss() })
  const shot = async (name) => { if (out) await page.screenshot({ path: `${out}/cashflow-rules-${name}-${width}.png`, fullPage: true }) }
  const press = locator => phone ? locator.tap() : locator.click()
  /** Controls too small for a finger, fields that make an iPhone zoom, and sideways overflow, inside `scope`. */
  const touch = scope => page.evaluate(([scope, tap]) => {
    const shown = [...document.querySelectorAll(`${scope} :is(button, input, select, a[href], summary)`)].filter(el => el.getBoundingClientRect().height > 0)
    return {
      small: shown.filter((el) => { const box = el.getBoundingClientRect(); return Math.min(box.width, box.height) < tap - .5 }).map(el => el.textContent.trim() || el.id || el.tagName),
      zooming: shown.filter(el => el.matches('input, select') && parseFloat(getComputedStyle(el).fontSize) < 16).length,
      overflow: document.documentElement.scrollWidth - innerWidth,
    }
  }, [scope, TAP])
  const sized = async (name, scope) => {
    const sizes = await touch(scope)
    check(`${at}: ${name}: no sideways scroll`, sizes.overflow <= 0, sizes.overflow + ' px')
    if (!phone) return
    check(`${at}: ${name}: every control is at least ${TAP} px`, !sizes.small.length, sizes.small.join(', '))
    check(`${at}: ${name}: no field under 16 px`, !sizes.zooming, sizes.zooming + ' fields')
  }

  // ── Savings only, in the account form ──
  await page.goto(base + '/entry/accounts', { waitUntil: 'networkidle' })
  const dialog = page.locator('dialog[open]')
  const payments = dialog.locator('.field', { hasText: 'Payments' })
  const openAccount = async (name) => {
    await press(page.locator('.entry-table tr.clickable', { hasText: name }).first())
    await dialog.waitFor()
  }
  const choice = () => payments.locator('button[aria-pressed="true"]').textContent()
  /** Save, and wait until the page has read the accounts again. */
  const saveAccount = () => Promise.all([
    page.waitForResponse(response => response.url().includes('/api/entry/context')), press(dialog.getByRole('button', { name: 'Save' })),
  ])
  await openAccount('Demo Bank · Savings')
  check(`${at}: a cash account has the Payments setting, off`, await payments.count() === 1 && await choice() === 'Used for payments')
  const hintOff = await payments.locator('.field-hint').textContent()
  await press(payments.getByRole('button', { name: 'Savings only' }))
  const hintOn = await payments.locator('.field-hint').textContent()
  check(`${at}: the hint follows the choice`, hintOn !== hintOff && /does not wait/.test(hintOn), `${hintOff} → ${hintOn}`)
  await sized('account form', 'dialog[open]')
  await shot('account')
  await saveAccount()
  await openAccount('Demo Bank · Savings')
  check(`${at}: savings only is stored`, await choice() === 'Savings only')
  await press(payments.getByRole('button', { name: 'Used for payments' }))
  await saveAccount()
  await openAccount('Demo Broker · ISK')
  check(`${at}: an account of another class has no Payments setting`, await payments.count() === 0)
  await press(dialog.getByRole('button', { name: 'Cancel' }))

  // ── Unclassified texts and own rules, on Cash flow ──
  await page.goto(base + '/cashflow', { waitUntil: 'networkidle' })
  const texts = page.locator('.own-rules .unclassified .rule-list > li'), rules = page.locator('.own-rules .rules .rule-list > li')
  const row = texts.first(), form = page.locator('.rule-form')
  const before = { texts: await texts.count(), rules: await rules.count() }
  const counts = await texts.evaluateAll(items => items.map(item => parseInt(item.querySelector('small').textContent)))
  check(`${at}: the unclassified texts are listed, the most frequent first`, before.texts === TEXTS.length && counts.every((n, i) => !i || n <= counts[i - 1]), counts.join(', '))
  check(`${at}: the first is the kiosk, ${FIRST.count} payments`, FIRST.text.test(await row.locator('.rule-text > span').textContent()) && counts[0] === FIRST.count)

  await press(row.getByRole('button', { name: 'Categorise' }))
  const match = form.locator('input')
  check(`${at}: the form opens in its row with the pattern, in focus`, await row.locator('.rule-form').count() === 1 && await match.inputValue() === FIRST.pattern
    && await match.evaluate(node => node === document.activeElement), await match.inputValue())
  await sized('rule form', '.own-rules')
  await shot('form')

  await match.fill('*')
  await form.locator('select').selectOption('groceries')
  await press(form.getByRole('button', { name: 'Save' }))
  await row.locator('.note.error').waitFor()
  check(`${at}: a refused pattern is said in the row, the form stays`, /two letters or digits/.test(await row.locator('.note').textContent()) && await form.count() === 1,
    await row.locator('.note').textContent())

  await match.fill(FIRST.pattern)
  await press(form.getByRole('button', { name: 'Save' }))
  const rule = rules.filter({ hasText: FIRST.pattern })
  await rule.waitFor()
  check(`${at}: the rule takes its payments out of the list`, await texts.count() === before.texts - 1 && await form.count() === 0, `${await texts.count()} texts`)
  check(`${at}: the rule says what it gives and how much it decides`, (await rule.locator('small').textContent()).trim() === `→ Groceries · ${FIRST.count} transactions`,
    await rule.locator('small').textContent())
  await shot('rule')

  await press(rule.getByRole('button', { name: 'Edit' }))
  await form.locator('select').selectOption('flow:transfer')
  await press(form.getByRole('button', { name: 'Save' }))
  await rule.locator('small', { hasText: 'Own transfer' }).waitFor()
  check(`${at}: an edited rule gives its new target`, (await rule.locator('small').textContent()).trim() === `→ Own transfer · ${FIRST.count} transactions`)

  await press(rule.getByRole('button', { name: 'Delete' }))
  check(`${at}: the first click on Delete asks`, await rule.getByRole('button', { name: 'Yes, delete' }).count() === 1 && await rules.count() === before.rules + 1)
  await sized('delete asked', '.own-rules')
  await press(rule.getByRole('button', { name: 'Keep' }))
  check(`${at}: Keep leaves the rule`, await rule.getByRole('button', { name: 'Delete' }).count() === 1)
  await press(rule.getByRole('button', { name: 'Delete' }))
  await press(rule.getByRole('button', { name: 'Yes, delete' }))
  await rule.waitFor({ state: 'detached' })
  check(`${at}: the second click deletes; its payments are unclassified again`, await rules.count() === before.rules && await texts.count() === before.texts)
  check(`${at}: no browser dialog`, !dialogs.length, dialogs.join(' | '))
  check(`${at}: no errors`, !errors.length, errors.join(' | ').slice(0, 300))
  await context.close()
}

await browser.close()
console.log(failures.length ? `FAILED (${failures.length}): ${failures.join('; ')}` : 'savings only and own rules work')
process.exit(failures.length ? 1 : 0)
