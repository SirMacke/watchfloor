// Smoke test of the production build in Cloudflare mode (plan M0 acceptance).
// Run `pnpm --filter @watchfloor/web build` first, then `pnpm --filter @watchfloor/web smoke`.
//
// Starts .output/server with a synthetic Access team, key pair and audience, then checks:
// - requests without a valid assertion are rejected, and nothing renders for them
// - the readiness probe answers a direct loopback client only
// - with a valid assertion every page renders, hydrates and passes the Content Security Policy
// SMOKE_BROWSER=0 skips the browser part.
import { spawn } from 'node:child_process'
import { request } from 'node:http'
import { fileURLToPath } from 'node:url'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'

const port = Number(process.env.SMOKE_PORT ?? 3399)
const base = `http://127.0.0.1:${port}`
const team = 'watchfloor-smoke.cloudflareaccess.com'
const audience = 'synthetic-smoke-audience'
const origin = 'https://wf.example.test'
// Class pages, one account of each layout, a drill-down and the in-app guides.
const pages = ['/', '/?class=brokerage', '/accounts', '/assets/cash', '/assets/brokerage', '/assets/companies', '/assets/crypto', '/assets/p2p', '/assets/physical',
  '/assets/liabilities', '/accounts/demo-bank-spending', '/accounts/demo-broker-isk', '/accounts/demo-broker-kf', '/accounts/demo-konsult-ab',
  '/accounts/demo-p2p-loan-book', '/accounts/mining-rigs-3', '/accounts/demo-exchange-spot-staking', '/accounts/demo-lender-student-loan', '/cashflow',
  '/planning', '/data', '/help/import', '/help/import/avanza']
// Addresses from before slugs (D-0025): an account id, the class pages under /accounts, the old short links. Each moved for good.
const moved = [['/accounts/acc_isk', '/accounts/demo-broker-isk'], ['/accounts/acc_spending?from=bookmark', '/accounts/demo-bank-spending?from=bookmark'],
  ['/accounts/cash', '/assets/cash'], ['/accounts/brokerage', '/assets/brokerage'], ['/accounts/liabilities', '/assets/liabilities'],
  ['/accounts/bank', '/assets/cash'], ['/accounts/broker', '/accounts/demo-broker-isk'], ['/accounts/company', '/accounts/demo-konsult-ab'],
  ['/assets', '/accounts']]

const { publicKey, privateKey } = await generateKeyPair('RS256')
const jwks = JSON.stringify({ keys: [{ ...(await exportJWK(publicKey)), kid: 'smoke', alg: 'RS256', use: 'sig' }] })
const sign = (options = {}) => new SignJWT({ email: 'owner@example.test' })
  .setProtectedHeader({ alg: 'RS256', kid: 'smoke' })
  .setIssuer(options.issuer ?? `https://${team}`).setAudience(options.audience ?? audience)
  .setSubject('synthetic-user').setIssuedAt().setExpirationTime(options.expires ?? '5m').sign(privateKey)

const server = spawn(process.execPath, [
  '--import', new URL('./fake-access.mjs', import.meta.url).href,
  fileURLToPath(new URL('../.output/server/index.mjs', import.meta.url)),
], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...process.env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port), AUTH_MODE: 'cloudflare',
    CF_ACCESS_TEAM_DOMAIN: team, CF_ACCESS_AUD: audience, WATCHFLOOR_ORIGINS: `${origin},https://watchfloor.example.test`,
    SMOKE_CERTS_URL: `https://${team}/cdn-cgi/access/certs`, SMOKE_JWKS: jwks,
  },
})
let log = ''
server.stdout.on('data', chunk => { log += chunk })
server.stderr.on('data', chunk => { log += chunk })

const failures = []
function check(name, actual, expected) {
  const ok = actual === expected
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${actual}, expected ${expected}`}`)
  if (!ok) failures.push(name)
}
const status = async (path, init) => (await fetch(base + path, { redirect: 'manual', ...init })).status

try {
  // Wait for the listener. The probe itself must work without a token.
  let ready = 0
  for (let attempt = 0; attempt < 60 && ready !== 200; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 250))
    ready = await status('/_ready').catch(() => 0)
  }
  check('readiness answers loopback without a token', ready, 200)
  check('readiness is hidden from proxied requests', await status('/_ready', { headers: { 'X-Forwarded-For': '203.0.113.7' } }), 404)
  check('readiness is hidden behind the tunnel headers', await status('/_ready', { headers: { 'Cf-Connecting-Ip': '203.0.113.7' } }), 404)

  const valid = await sign()
  const auth = { 'Cf-Access-Jwt-Assertion': valid }
  for (const path of ['/', '/accounts', '/api/overview', '/api/accounts/broker', '/api/meta']) {
    check(`no assertion is rejected: ${path}`, await status(path), 401)
  }
  const denied = await fetch(base + '/')
  check('a rejected page renders nothing', (await denied.text()).trim(), 'Unauthorized')
  check('a rejected response is not cached', denied.headers.get('cache-control'), 'no-store')
  check('garbage assertion', await status('/api/overview', { headers: { 'Cf-Access-Jwt-Assertion': 'not-a-token' } }), 401)
  check('wrong audience', await status('/api/overview', { headers: { 'Cf-Access-Jwt-Assertion': await sign({ audience: 'other' }) } }), 401)
  check('wrong issuer', await status('/api/overview', { headers: { 'Cf-Access-Jwt-Assertion': await sign({ issuer: 'https://other.cloudflareaccess.com' }) } }), 401)
  check('expired assertion', await status('/api/overview', { headers: { 'Cf-Access-Jwt-Assertion': await sign({ expires: '-1m' }) } }), 401)
  check('local Host does not bypass the token', await status('/api/overview', { headers: { Host: 'localhost:3000' } }), 401)

  const bundle = /\/_nuxt\/[^"']+\.js/.exec(await (await fetch(base + '/', { headers: auth })).text())?.[0] ?? '/_nuxt/missing.js'
  check('built assets are rejected without an assertion', await status(bundle), 401)
  const asset = await fetch(base + bundle, { headers: auth })
  check('built assets are served with an assertion', asset.status, 200)
  check('built assets are not marked no-store', asset.headers.get('cache-control') === 'no-store', false)

  // Icons and the manifest are plain files in public/, behind the same gate (design/logo).
  check('icons are rejected without an assertion', await status('/favicon.ico'), 401)
  for (const path of ['/favicon.ico', '/favicon.svg', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/site.webmanifest']) {
    check(`icon is served with an assertion: ${path}`, await status(path, { headers: auth }), 200)
  }

  const api = await fetch(base + '/api/overview', { headers: auth })
  check('valid assertion reaches the API', api.status, 200)
  check('API responses are not cached', api.headers.get('cache-control'), 'no-store')
  check('nosniff header', api.headers.get('x-content-type-options'), 'nosniff')
  check('frame protection', api.headers.get('x-frame-options'), 'DENY')
  check('unknown account is a 404', await status('/api/accounts/unknown', { headers: auth }), 404)
  check('unknown asset class is a 404', await status('/api/assets/unknown', { headers: auth }), 404)
  // The Overview's split of a class by account: behind the gate, for asset classes only, and rendered with the
  // page (the page asks for it on the server, on behalf of the signed-in request).
  check('a class by account is rejected without an assertion', await status('/api/assets/brokerage/history'), 401)
  check('a class by account answers for asset classes only', [await status('/api/assets/brokerage/history', { headers: auth }),
    await status('/api/assets/liabilities/history', { headers: auth }), await status('/api/assets/unknown/history', { headers: auth })].join(), '200,404,404')
  const drilled = await (await fetch(base + '/?class=brokerage', { headers: { ...auth, Accept: 'text/html' } })).text()
  check('the class shown alone is rendered with its accounts', /class="account-key-item"[^>]*href="\/accounts\/demo-broker-isk"|href="\/accounts\/demo-broker-isk"[^>]*class="account-key-item"/.test(drilled), true)
  check('an account answers by slug and by id', [await status('/api/accounts/demo-broker-isk', { headers: auth }), await status('/api/accounts/acc_isk', { headers: auth })].join(), '200,200')
  for (const [old, now] of moved) {
    const response = await fetch(base + old, { headers: { ...auth, Accept: 'text/html' }, redirect: 'manual' })
    const target = new URL(response.headers.get('location') ?? '/missing', base)
    check(`old address moved permanently: ${old}`, `${response.status} ${target.pathname}${target.search}`, `301 ${now}`)
  }
  check('an old address is not redirected without an assertion', await status('/accounts/acc_isk', { redirect: 'manual' }), 401)
  check('an unknown account page is a 404', await status('/accounts/no-such-account', { headers: { ...auth, Accept: 'text/html' }, redirect: 'manual' }), 404)

  check('mutation without Origin', await status('/api/overview', { method: 'POST', headers: auth }), 403)
  check('mutation from a foreign origin', await status('/api/overview', { method: 'POST', headers: { ...auth, Origin: 'https://evil.example.test' } }), 403)
  // No mutation routes exist yet: an allowed origin passes the gate and then finds no handler.
  check('mutation from an allowed origin passes the gate', await status('/api/overview', { method: 'POST', headers: { ...auth, Origin: origin } }), 404)

  const page = await fetch(base + '/', { headers: auth })
  const html = await page.text()
  const csp = page.headers.get('content-security-policy') ?? ''
  const nonce = /script-src 'self' 'nonce-([^']+)'/.exec(csp)?.[1]
  check('page renders for a valid assertion', page.status, 200)
  check('CSP carries a script nonce', Boolean(nonce), true)
  check('CSP has no unsafe-inline scripts', /script-src[^;]*unsafe-inline/.test(csp), false)
  check('every script tag carries the nonce', (html.match(/<script(?![^>]*\snonce=)/g) ?? []).length, 0)
  check('page shows the net worth', /5\s317\s400/.test(html), true)
  check('page links its favicon and manifest', /rel="icon" href="\/favicon\.svg"/.test(html) && /rel="manifest" href="\/site\.webmanifest"/.test(html), true)
  // Compression: pages and API JSON per response (server/utils/compress.ts), the built files ahead of time.
  const encodingOf = (path, accept) => new Promise((resolve, reject) => {
    const req = request(base + path, { headers: { ...auth, Accept: 'text/html', 'Accept-Encoding': accept } }, (res) => {
      res.resume()
      res.on('end', () => resolve(res.headers['content-encoding'] ?? 'none'))
    })
    req.on('error', reject)
    req.end()
  })
  check('API JSON is compressed (brotli)', await encodingOf('/api/overview', 'gzip, deflate, br'), 'br')
  check('pages are compressed (gzip-only client)', await encodingOf('/', 'gzip'), 'gzip')
  check('built assets are served pre-compressed', await encodingOf(bundle, 'gzip, br'), 'br')
  check('nothing is compressed for a client that asks for none', await encodingOf('/api/overview', 'identity'), 'none')
  // Cloudflare Rocket Loader defers every script without data-cfasync="false", which breaks hydration.
  for (const path of [...pages, '/entry/accounts', '/entry/import', '/no-such-page']) {
    // Accept: text/html, as a browser sends it; otherwise the 404 is answered as JSON.
    const served = await (await fetch(base + path, { headers: { ...auth, Accept: 'text/html' } })).text()
    const tags = served.match(/<script\b[^>]*>/g) ?? []
    check(`every script tag opts out of Rocket Loader: ${path}`, tags.length > 0 && tags.every(tag => /\sdata-cfasync="false"/.test(tag)), true)
  }

  if (process.env.SMOKE_BROWSER !== '0') {
    const { chromium } = await import('@playwright/test')
    const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', extraHTTPHeaders: auth })
    const tab = await context.newPage()
    const problems = []
    tab.on('console', message => { if (['error', 'warning'].includes(message.type())) problems.push(message.text()) })
    tab.on('pageerror', error => problems.push(String(error)))
    for (const path of pages) {
      problems.length = 0
      const response = await tab.goto(base + path, { waitUntil: 'networkidle' })
      const hydrated = await tab.waitForFunction(() => document.querySelector('.clock b')?.textContent, null, { timeout: 5000 })
        .then(() => true, () => false)
      check(`browser renders ${path}`, response?.status(), 200)
      check(`browser hydrates ${path}`, hydrated, true)
      check(`no console or CSP errors on ${path}`, problems.join(' | '), '')
    }
    // Interactions on the demo persona.
    problems.length = 0
    await tab.goto(base + '/', { waitUntil: 'networkidle' })
    const segments = () => tab.locator('.wealth-plot svg .class-segment').count()
    const fiveYears = await segments()
    check('overview chart draws columns', fiveYears > 100, true)
    await tab.locator('.wealth-plot .hit[data-month="2026-07"]').hover()
    check('hovering a month opens its detail', await tab.locator('.wealth-plot .tooltip').innerText().then(text => /July 2026[\s\S]*Incomplete/.test(text)), true)
    await tab.locator('.wealth-plot').press('Escape')
    check('Escape closes the detail', await tab.locator('.wealth-plot .tooltip').count(), 0)
    await tab.locator('.wealth-plot').press('ArrowLeft')
    check('arrow keys open the current month', await tab.locator('.wealth-plot .tooltip').innerText().then(text => text.includes('November 2026')), true)
    await tab.getByRole('button', { name: '1Y' }).click()
    check('1Y range draws fewer columns', await segments() < fiveYears, true)
    await tab.getByLabel('Spending tag').selectOption({ label: 'Holiday 2025' })
    check('a tag adds hatched caps', await tab.locator('.wealth-plot .tag-cap').count() > 0, true)
    check('an early tag widens the range', await tab.getByRole('button', { name: '3Y' }).getAttribute('aria-pressed'), 'true')
    // The app writes range and tag to the URL after the state change: wait for it.
    const inUrl = await tab.waitForFunction(() => { const q = new URLSearchParams(location.search); return Boolean(q.get('tag')) && q.get('range') === '36' }, null, { timeout: 10000 }).then(() => true, () => false)
    check('range and tag are in the URL', inUrl, true)
    // Owner (round 2): ranges follow the data span and end in All; the tooltip keys each class to its colour;
    // the change beside the hero replaces the KPI rail.
    check('ranges end in All', await tab.locator('.ranges button').allInnerTexts().then(labels => labels.at(-1)), 'All')
    await tab.getByRole('button', { name: 'All', exact: true }).click()
    check('All draws the first year of the history', await tab.locator('.wealth-plot .hit[data-month^="2013"]').count() > 0, true)
    await tab.getByRole('button', { name: '1Y' }).click()
    await tab.locator('.wealth-plot .hit[data-month="2026-07"]').hover()
    check('tooltip rows carry colour swatches', await tab.locator('.wealth-plot .tooltip dt .swatch').count() >= 6, true)
    check('no signed zero anywhere on the overview', await tab.locator('main').innerText().then(text => /[−-]0(?![\d.,])/.test(text)), false)
    await tab.locator('.wealth-plot').press('Escape')
    check('change is broken down beside the hero', await tab.locator('.change-table tbody tr').count() > 2, true)
    check('the KPI rail is gone', await tab.locator('.metrics').count(), 0)
    await tab.getByRole('button', { name: /^Forecast/ }).click()
    check('the forecast can be switched off', await tab.locator('.wealth-plot .scenario-band').count(), 0)
    // Drill-down: a class name shows that class alone, the address holds it, Escape and Back return to all classes.
    // The chart follows the address a moment after it changes: wait for what is drawn, `all` or one class.
    const draws = wanted => tab.waitForFunction((want) => {
      const drawn = [...new Set([...document.querySelectorAll('.wealth-plot .class-segment')].map(node => node.dataset.class))]
      return want === 'all' ? drawn.length > 3 : drawn.join() === want
    }, wanted, { timeout: 10000 }).then(() => true, () => false)
    await tab.locator('.change-table').getByRole('button', { name: 'Brokerage' }).click()
    await tab.waitForURL(url => url.searchParams.get('class') === 'brokerage')
    check('a class can be shown alone', await draws('broker'), true)
    check('the isolated chart links to the class page', await tab.locator('.isolated-link').getAttribute('href'), '/assets/brokerage')
    await tab.keyboard.press('Escape')
    await tab.waitForURL(url => !url.searchParams.has('class'))
    check('Escape returns to all classes', await draws('all'), true)
    await tab.goBack()
    await tab.waitForURL(url => url.searchParams.get('class') === 'brokerage')
    check('the address holds the drill-down', await draws('broker'), true)
    await tab.getByRole('button', { name: 'All classes' }).click()
    await tab.waitForURL(url => !url.searchParams.has('class'))
    check('the button returns to all classes', await draws('all'), true)

    await tab.getByRole('link', { name: 'Accounts', exact: true }).click()
    // Owner (round 3): a class name opens the class page, which lists its accounts; an account opens that account alone.
    await tab.getByRole('link', { name: /^Cash & savings/ }).click()
    await tab.waitForURL('**/assets/cash')
    await tab.locator('.class-list a.class-row').first().waitFor({ timeout: 10000 })
    check('the class page lists its accounts', await tab.locator('.class-list a.class-row').count() >= 3, true)
    check('the breadcrumb does not repeat the title', await tab.locator('.breadcrumb').innerText().then(text => text.includes('Cash & savings')), false)
    check('a currency never held is not listed', await tab.locator('.class-side').innerText().then(text => /GBP/.test(text)), false)
    await tab.locator('.class-list a.class-row', { hasText: 'Spending' }).click()
    await tab.waitForURL('**/accounts/demo-bank-spending')
    await tab.locator('.movements-table tbody tr').first().waitFor({ timeout: 10000 })
    check('an account page is that account alone', await tab.locator('h1').innerText(), 'Demo Bank · Spending')
    check('its breadcrumb leads back to the class', await tab.locator('.breadcrumb a').allInnerTexts().then(labels => labels.join(' / ')), 'Accounts / Cash & savings')
    check('it lists its own transactions', await tab.locator('.movements-table tbody tr').count() > 5, true)
    await tab.getByRole('link', { name: 'Accounts', exact: true }).first().click()
    await tab.getByRole('link', { name: /Demo Konsult AB/ }).click()
    await tab.waitForURL('**/accounts/demo-konsult-ab')
    await tab.getByRole('button', { name: 'Cash & bank' }).waitFor({ timeout: 10000 })
    check('client navigation marks the section', await tab.locator('.nav a[aria-current]').innerText(), 'Accounts')
    const rows = () => tab.locator('.statement-table tbody tr').count()
    const collapsed = await rows()
    await tab.getByRole('button', { name: 'Cash & bank' }).click()
    check('a statement section expands', await rows() > collapsed, true)
    await tab.getByRole('button', { name: 'Profit & loss' }).click()
    check('statement switches to profit and loss', await tab.locator('.statement-table tbody th').first().innerText(), 'Revenue')

    await tab.goto(base + '/planning', { waitUntil: 'networkidle' })
    const before = await tab.locator('.fi-value').innerText()
    await tab.getByLabel('Spending (SEK/mo)').fill('60000')
    // The projection is computed on the server after a debounce: wait for the new answer.
    const changed = await tab.waitForFunction(prev => document.querySelector('.fi-value')?.textContent?.trim() !== prev.trim(), before, { timeout: 10000 }).then(() => true, () => false)
    check('raising spending delays independence', changed, true)
    await tab.getByRole('button', { name: 'Reset' }).click()
    const restored = await tab.waitForFunction(prev => document.querySelector('.fi-value')?.textContent?.trim() === prev.trim(), before, { timeout: 10000 }).then(() => true, () => false)
    check('reset restores the projection', restored, true)

    await tab.goto(base + '/data', { waitUntil: 'networkidle' })
    // Data shows real state only: a source opens its detail with links to the entry screens, nothing is simulated.
    await tab.getByRole('button', { name: 'Update · Demo Bank' }).click()
    check('a source lists its accounts with a way to enter a value', await tab.locator('dialog[open]').getByRole('link', { name: /^Enter value for / }).count() > 0, true)
    check('a source offers the import screen', await tab.locator('dialog[open]').getByRole('link', { name: 'Import file' }).getAttribute('href'), '/entry/import')
    check('no simulated actions remain', await tab.getByText(/Simulate|demo statement/i).count(), 0)
    await tab.locator('dialog[open] .dismiss').click()
    // The demo is closed through October: there is no month to close, and no reconcile checkboxes to tick.
    check('month close shows the server state', await tab.locator('.month-tile').innerText().then(text => /Everything up to October 2026 is closed/.test(text)), true)
    check('no local reconcile checkboxes', await tab.locator('.month-tile input[type=checkbox]').count(), 0)
    check('the four tasks are on the page', (await tab.locator('.task-card h2').allInnerTexts()).join(','), 'Add an account,Import a file,Enter a value,Close a month')
    check('closed accounts are not listed month by month', await tab.locator('.matrix tbody th').allInnerTexts().then(names => names.includes('Youth account')), false)
    check('no internal terms in the Data area', await tab.locator('main').innerText().then(text => /observation|anchor|reconstruct|pocket|backfill/i.test(text)), false)
    await tab.getByRole('button', { name: 'Add' }).click()
    check('the + menu adds an account, a value or a file', (await tab.locator('#quick-menu a').allInnerTexts()).join(','), 'Account,Value,Import')
    check('interactions raise no console or CSP errors', problems.join(' | '), '')
    await browser.close()
  }
} finally {
  server.kill()
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed. Server output:\n${log.slice(-2000)}`)
  process.exit(1)
}
console.log('\nAll production smoke checks passed.')
