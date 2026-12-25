// Smoke test of `pnpm local` (scripts/start.mjs local): the production build in single-user local mode on an
// empty database, used the way a new user's first minutes go. Run `pnpm build` first, then
// `pnpm --filter @watchfloor/web smoke:local`.
//
// Checks: no demo data is served; only the configured host is answered; mutations need the Origin; a first
// holder, account and manual value can be added and show up on the Overview; a second copy on the same data is
// refused; the archive key was generated.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const port = Number(process.env.SMOKE_PORT ?? 3398)
const base = `http://127.0.0.1:${port}`
const origin = `http://localhost:${port}`
const dir = mkdtempSync(join(tmpdir(), 'watchfloor-local-smoke-'))

const env = { ...process.env, PORT: String(port), WATCHFLOOR_LOCAL_DIR: dir }
for (const name of ['WATCHFLOOR_MASTER_KEY', 'WATCHFLOOR_PGLITE_DIR', 'WATCHFLOOR_ARCHIVE_DIR', 'WATCHFLOOR_ORIGINS', 'HOST',
  'DATABASE_URL', 'PGHOST']) delete env[name]
const start = fileURLToPath(new URL('../../../scripts/start.mjs', import.meta.url))
const server = spawn(process.execPath, [start, 'local'], {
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
// The browser's view: it opens http://localhost:<port>, so that is the Host it sends. node:http, because
// fetch silently replaces a Host header with the URL's host.
const request = (path, { method = 'GET', host = `localhost:${port}`, body, headers = {} } = {}) => new Promise((resolve, reject) => {
  const payload = body ? JSON.stringify(body) : undefined
  const req = httpRequest(base + path, {
    method, headers: { Host: host, ...(payload ? { 'Content-Type': 'application/json' } : {}), ...headers },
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

try {
  let ready = 0
  for (let attempt = 0; attempt < 120 && ready !== 200; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 250))
    ready = await fetch(`${base}/_ready`).then(r => r.status, () => 0)
  }
  check('server becomes ready', ready, 200)
  check('startup log names local mode', /AUTH_MODE=local/.test(log), true)

  check('overview page renders without a sign-in', (await request('/')).status, 200)
  const meta = await (await request('/api/meta')).json()
  check('no demo data on a new instance', meta.demo, false)
  check('an empty database has no sources', (await (await request('/api/overview')).json()).sources.length, 0)

  check('another Host is refused (DNS rebinding)', (await request('/api/overview', { host: `attacker.example.test:${port}` })).status, 403)
  check('a mutation without Origin is refused', (await request('/api/entities', { method: 'POST', body: { name: 'x', kind: 'person' } })).status, 403)
  check('a mutation from another origin is refused', (await request('/api/entities', {
    method: 'POST', body: { name: 'x', kind: 'person' }, headers: { Origin: 'http://attacker.example.test' },
  })).status, 403)

  const holder = await write('/api/entities', { name: 'Synthetic Holder', kind: 'person' })
  check('first holder is created', holder.status, 200)
  const { id: holderId } = await holder.json()
  const account = await write('/api/accounts', {
    name: 'Example savings', type: 'savings', holderId, institutionName: 'Example Bank', reportingClass: 'cash',
    liquidityTier: 'immediate', freshnessDays: 45, openedOn: '2020-01-01', mode: 'total', currencies: ['SEK'],
  })
  check('first account is created', account.status, 200)
  const { id: accountId } = await account.json()
  // Last month: its month-end is in the past in every timezone.
  const last = new Date(); last.setUTCDate(1); last.setUTCMonth(last.getUTCMonth() - 1)
  const month = last.toISOString().slice(0, 7)
  check('first value is entered', (await write(`/api/accounts/${accountId}/values`, { month, balance: '1234.50' })).status, 200)
  const overview = await (await request('/api/overview')).json()
  check('the Overview lists the new account as a source', overview.sources.length > 0, true)

  // Another copy on the same data would lose changes: it is refused, on another port and on the same one.
  for (const [name, other] of [['another port', port + 1], ['the same port', port]]) {
    const second = spawnSync(process.execPath, [start, 'local'], { env: { ...env, PORT: String(other) }, encoding: 'utf8', timeout: 30_000 })
    check(`a second copy on ${name} is refused`, second.status, 1)
    check('and says that the data is in use', /already in use by process \d+/.test(second.stderr), true)
  }
  check('the first copy still answers', (await request('/api/overview')).status, 200)

  check('the archive key was generated in the data folder', existsSync(join(dir, 'master.key')), true)
  check('the database lives in the data folder', existsSync(join(dir, 'pglite')), true)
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
console.log('\nlocal-mode smoke passed')
