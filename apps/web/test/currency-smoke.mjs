// Smoke test of an instance in another currency and timezone: `pnpm local` with WATCHFLOOR_BASE_CURRENCY=EUR and
// WATCHFLOOR_TIMEZONE=America/New_York on an empty database, with one synthetic account per class. Run
// `pnpm build` first, then `pnpm --filter @watchfloor/web smoke:currency`.
//
// Checks the served HTML of the main pages: no amount is labelled "SEK", none of the times is in Stockholm time,
// and the Overview prints the instance's own currency and zone. The value entry screen is left out: its list of
// currencies to choose from offers SEK on purpose.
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
      resolve({ status: res.statusCode, headers: res.headers, text, json: async () => JSON.parse(text) })
    })
  })
  req.on('error', reject)
  req.end(payload)
})
const write = (path, body) => request(path, { method: 'POST', body, headers: { Origin: origin } })

/** One synthetic account per class, so every kind of account page is rendered. */
const ACCOUNTS = [
  { name: 'Example savings', type: 'savings', reportingClass: 'cash', liquidityTier: 'immediate', balance: '1234.50' },
  { name: 'Example fund account', type: 'brokerage', reportingClass: 'broker', liquidityTier: 'days', balance: '25000' },
  { name: 'Example lending', type: 'p2p', reportingClass: 'p2p', liquidityTier: 'months', balance: '4100' },
  { name: 'Example bicycle', type: 'vehicle', reportingClass: 'physical', liquidityTier: 'illiquid', balance: '900' },
  { name: 'Example wallet', type: 'wallet', reportingClass: 'crypto', liquidityTier: 'days', balance: '310' },
  { name: 'Example loan', type: 'loan', reportingClass: 'liability', liquidityTier: 'n/a', balance: '5000' },
]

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
  for (const { balance, ...account } of ACCOUNTS) {
    const created = await write('/api/accounts', { ...account, holderId, institutionName: 'Example Bank', freshnessDays: 45,
      openedOn: '2020-01-01', mode: 'total', currencies: ['EUR'] })
    check(`${account.reportingClass} account is created`, created.status, 200)
    const { id } = await created.json()
    for (const month of months) {
      check(`${account.reportingClass} value for ${month} is entered`, (await write(`/api/accounts/${id}/values`, { month, balance })).status, 200)
    }
    pages.push(`/accounts/${id}`, `/assets/${account.reportingClass}`)
  }

  let overview = ''
  for (const path of pages) {
    const page = await request(path)
    if (path === '/') overview = page.text
    // An account page asked for by id answers with a redirect to its own address.
    const html = page.status >= 300 && page.status < 400 ? (await request(page.headers.location ?? path)).text : page.text
    const label = path.replace(/[0-9a-f-]{36}/, '<id>')
    check(`${label} renders`, page.status < 400, true)
    check(`${label} labels nothing SEK`, html.match(/.{0,60}SEK.{0,20}/)?.[0] ?? null, null)
    check(`${label} shows no Stockholm time`, html.match(/\d\d:\d\d CES?T/)?.[0] ?? null, null)
  }
  check('the Overview labels net worth in EUR', />EUR</.test(overview), true)
  check('the Overview stamps times in the instance timezone', /\d\d:\d\d (GMT-[45]|E[SD]T)/.test(overview), true)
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
