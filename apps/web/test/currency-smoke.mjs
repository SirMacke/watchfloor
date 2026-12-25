// Smoke test of an instance in another currency and timezone: `pnpm local` with WATCHFLOOR_BASE_CURRENCY=EUR and
// WATCHFLOOR_TIMEZONE=America/New_York on an empty database, with one synthetic account per class. Run
// `pnpm build` first, then `pnpm --filter @watchfloor/web smoke:currency`.
//
// Checks the served HTML of the main pages: no amount is labelled "SEK", none of the times is in Stockholm time,
// and the Overview prints the instance's own currency and zone. The value entry screen is left out: its list of
// currencies to choose from offers SEK on purpose.
//
// Then it adds what really is in SEK on such an instance, and checks that each figure is labelled with the currency
// it is in: an account held in SEK (converted, so EUR), a company whose books are in SEK (the statements, the
// result and the equity bridge are as booked, so SEK; the owned value is converted, so EUR) and an ISK account
// (the Swedish schablon tax and its SEK allowance are not estimated from EUR figures).
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const port = Number(process.env.SMOKE_PORT ?? 3397)
const base = `http://127.0.0.1:${port}`
const origin = `http://localhost:${port}`
const dir = mkdtempSync(join(tmpdir(), 'watchfloor-currency-smoke-'))

const env = { ...process.env, PORT: String(port), WATCHFLOOR_LOCAL_DIR: dir, WATCHFLOOR_BASE_CURRENCY: 'EUR',
  WATCHFLOOR_TIMEZONE: 'America/New_York' }
for (const name of ['WATCHFLOOR_MASTER_KEY', 'WATCHFLOOR_PGLITE_DIR', 'WATCHFLOOR_ARCHIVE_DIR', 'WATCHFLOOR_ORIGINS', 'HOST',
  'DATABASE_URL', 'PGHOST']) delete env[name]
const server = spawn(process.execPath, [fileURLToPath(new URL('../../../scripts/start.mjs', import.meta.url)), 'local'], {
  stdio: ['ignore', 'pipe', 'pipe'], env,
})
let log = ''
server.stdout.on('data', chunk => { log += chunk })
server.stderr.on('data', chunk => { log += chunk })

const failures = []
function check(name, actual, expected) {
  const ok = actual === expected
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`}`)
  if (!ok) failures.push(name)
}
// node:http, because fetch silently replaces a Host header with the URL's host (see local-smoke.mjs).
const request = (path, { method = 'GET', body, headers = {} } = {}) => new Promise((resolve, reject) => {
  const payload = body ? JSON.stringify(body) : undefined
  const req = httpRequest(base + path, {
    method, headers: { Host: `localhost:${port}`, ...(payload ? { 'Content-Type': 'application/json' } : {}), ...headers },
  }, (res) => {
    const chunks = []
    res.on('data', chunk => chunks.push(chunk))
    res.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      resolve({ status: res.statusCode, text, json: async () => JSON.parse(text) })
    })
  })
  req.on('error', reject)
  req.end(payload)
})
const write = (path, body) => request(path, { method: 'POST', body, headers: { Origin: origin } })

/** One synthetic account per class, so every kind of account page is rendered; `page` is the page of its class. */
const ACCOUNTS = [
  { name: 'Example savings', type: 'savings', reportingClass: 'cash', page: '/assets/cash', liquidityTier: 'immediate', balance: '1234.50' },
  { name: 'Example fund account', type: 'brokerage', reportingClass: 'broker', page: '/assets/brokerage', liquidityTier: 'days', balance: '25000' },
  { name: 'Example lending', type: 'p2p', reportingClass: 'p2p', page: '/assets/p2p', liquidityTier: 'months', balance: '4100' },
  { name: 'Example bicycle', type: 'vehicle', reportingClass: 'physical', page: '/assets/physical', liquidityTier: 'illiquid', balance: '900' },
  { name: 'Example wallet', type: 'wallet', reportingClass: 'crypto', page: '/assets/crypto', liquidityTier: 'days', balance: '310' },
  { name: 'Example loan', type: 'loan', reportingClass: 'liability', page: '/assets/liabilities', liquidityTier: 'n/a', balance: '5000' },
]

/** Synthetic SIE4 books in SEK for one finished year: monthly sales and rent, closed to 2099 on 31 December. */
function sieBooks(year) {
  const names = { 1930: 'Bank', 2081: 'Share capital', 2099: 'Result for the year', 3010: 'Sales', 5010: 'Rent', 8999: 'Result for the year' }
  const vouchers = []
  for (let month = 1; month <= 12; month++) {
    const date = `${year}${String(month).padStart(2, '0')}15`
    vouchers.push([date, [['1930', 10000], ['3010', -10000]]], [date, [['5010', 1500], ['1930', -1500]]])
  }
  vouchers.push([`${year}1231`, [['8999', 102000], ['2099', -102000]]])
  const opening = { 1930: 25000, 2081: -25000 }
  const moved = {}
  for (const [, lines] of vouchers) for (const [account, value] of lines) moved[account] = (moved[account] ?? 0) + value
  const out = ['#FLAGGA 0', '#PROGRAM "Watchfloor smoke" 1.0', '#FORMAT PC8', `#GEN ${year + 1}0215`, '#SIETYP 4',
    '#FNAMN "Example Trading AB"', '#ORGNR 000000-0001', `#RAR 0 ${year}0101 ${year}1231`, '#KPTYP BAS2024', '#VALUTA SEK']
  for (const [code, name] of Object.entries(names)) out.push(`#KONTO ${code} "${name}"`)
  for (const [account, value] of Object.entries(opening)) out.push(`#IB 0 ${account} ${value.toFixed(2)}`)
  for (const account of Object.keys(names)) {
    const value = account < '3000' ? (opening[account] ?? 0) + (moved[account] ?? 0) : moved[account] ?? 0
    if (value) out.push(`#${account < '3000' ? 'UB' : 'RES'} 0 ${account} ${value.toFixed(2)}`)
  }
  vouchers.forEach(([date, lines], index) => {
    out.push(`#VER A ${index + 1} ${date} "Voucher ${index + 1}"`, '{')
    for (const [account, value] of lines) out.push(`   #TRANS ${account} {} ${value.toFixed(2)} ${date}`)
    out.push('}')
  })
  return out.join('\r\n') + '\r\n'
}
/** The page as text to match on: without the comments Vue leaves between the parts of an element. */
const markup = html => html.replace(/<!--.*?-->/g, '')
const unitsOf = html => [...new Set([...markup(html).matchAll(/<span class="unit"[^>]*>([^<]*)<\/span>/g)].map(match => match[1]))].sort().join(' ')

try {
  let ready = 0
  for (let attempt = 0; attempt < 120 && ready !== 200; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 250))
    ready = await fetch(`${base}/_ready`).then(r => r.status, () => 0)
  }
  check('server becomes ready', ready, 200)
  const meta = await (await request('/api/meta')).json()
  check('the instance reports its base currency', meta.currency, 'EUR')
  check('the instance reports its timezone', meta.timezone, 'America/New_York')

  const { id: holderId } = await (await write('/api/entities', { name: 'Synthetic Holder', kind: 'person' })).json()
  // The two months before this one: their month-ends are in the past in every timezone.
  const months = [2, 1].map((back) => {
    const day = new Date(); day.setUTCDate(1); day.setUTCMonth(day.getUTCMonth() - back)
    return day.toISOString().slice(0, 7)
  })
  const pages = ['/', '/accounts', '/cashflow', '/planning', '/data', '/entry/accounts', '/entry/close']
  for (const { balance, page, ...account } of ACCOUNTS) {
    const created = await write('/api/accounts', { ...account, holderId, institutionName: 'Example Bank', freshnessDays: 45,
      openedOn: '2020-01-01', mode: 'total', currencies: ['EUR'] })
    check(`${account.reportingClass} account is created`, created.status, 200)
    const { id, slug } = await created.json()
    for (const month of months) {
      check(`${account.reportingClass} value for ${month} is entered`, (await write(`/api/accounts/${id}/values`, { month, balance })).status, 200)
    }
    pages.push(`/accounts/${slug}`, page)
  }

  let overview = ''
  for (const path of pages) {
    const page = await request(path)
    if (path === '/') overview = page.text
    check(`${path} renders`, page.status, 200)
    check(`${path} labels nothing SEK`, page.text.match(/.{0,60}SEK.{0,20}/)?.[0] ?? null, null)
    check(`${path} shows no Stockholm time`, page.text.match(/\d\d:\d\d CES?T/)?.[0] ?? null, null)
  }
  check('the Overview labels net worth in EUR', />EUR</.test(overview), true)
  check('the Overview stamps times in the instance timezone', /\d\d:\d\d (GMT-[45]|E[SD]T)/.test(overview), true)

  // What is in SEK on this instance. No SEK rate is on record (the smoke test stays offline), so converted values are
  // empty; the labels are what is checked.
  const account = async (body) => {
    const created = await write('/api/accounts', { holderId, institutionName: 'Example Bank', freshnessDays: 45, openedOn: '2020-01-01',
      mode: 'total', ...body })
    check(`${body.name} is created`, created.status, 200)
    return created.json()
  }
  const page = async (slug) => {
    const served = await request(`/accounts/${slug}`)
    check(`/accounts/${slug} renders`, served.status, 200)
    check(`/accounts/${slug} shows no Stockholm time`, served.text.match(/\d\d:\d\d CES?T/)?.[0] ?? null, null)
    return markup(served.text)
  }

  const sek = await account({ name: 'Example krona account', type: 'savings', reportingClass: 'cash', liquidityTier: 'immediate', currencies: ['SEK'] })
  for (const month of months) check(`SEK value for ${month} is entered`, (await write(`/api/accounts/${sek.id}/values`, { month, balance: '5000' })).status, 200)
  check('an account held in SEK is headed in the base currency', unitsOf(await page(sek.slug)), 'EUR')

  const isk = await account({ name: 'Example ISK', type: 'isk', reportingClass: 'broker', liquidityTier: 'days', currencies: ['EUR'] })
  for (const month of months) check(`ISK value for ${month} is entered`, (await write(`/api/accounts/${isk.id}/values`, { month, balance: '400000' })).status, 200)
  const iskPage = await page(isk.slug)
  check('an ISK account is headed in the base currency', unitsOf(iskPage), 'EUR')
  check('an ISK account gets no tax estimate from EUR figures', iskPage.match(/ISK tax|Tax-free allowance|Schablon base/)?.[0] ?? null, null)

  const year = new Date().getUTCFullYear() - 1
  const company = await account({ name: 'Example Trading AB', type: 'company_equity', reportingClass: 'company', liquidityTier: 'illiquid',
    institutionName: 'Example Trading AB', currencies: ['SEK'] })
  const books = { fileName: 'books.se', content: Buffer.from(sieBooks(year), 'latin1').toString('base64'), parser: 'sie4',
    sie: { holderId, accountId: company.id } }
  const preview = await write('/api/imports/preview', books)
  check('the SEK books are read', preview.status, 200)
  check('the SEK books are imported', (await write('/api/imports', { ...books, token: (await preview.json()).token })).status, 200)
  const companyPage = await page(company.slug)
  // Book equity is the owned value, converted; the result of the year is as booked.
  check('a company page heads its value in EUR and its result in SEK', unitsOf(companyPage), 'EUR SEK')
  check('the statements are labelled SEK', companyPage.includes(`SEK · ${year}</span>`), true)
  check('the statement table is described in SEK', companyPage.includes('Monthly balance sheet in SEK'), true)
  check('the equity bridge is labelled SEK', companyPage.includes('Equity bridge · SEK'), true)
  check('no statement figure is called EUR', companyPage.match(/.{0,40}(EUR · \d{4}|sheet in EUR|loss in EUR)/)?.[0] ?? null, null)
} catch (error) {
  failures.push(String(error))
  console.log('FAIL', error)
} finally {
  server.kill('SIGTERM')
  await new Promise(resolve => setTimeout(resolve, 500))
  try { rmSync(dir, { recursive: true, force: true }) } catch { /* PGlite may still hold the folder on Windows */ }
}

if (failures.length) {
  console.log('\nServer log:\n' + log.slice(-4000))
  console.log(`\n${failures.length} check(s) failed`)
  process.exit(1)
}
console.log('\ncurrency smoke passed')
