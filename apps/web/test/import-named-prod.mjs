// Runs import-named-flows.mjs against the production build (`pnpm --filter @watchfloor/web build` first) in
// Cloudflare mode with a synthetic Access key pair, an empty PGlite directory, a temporary archive folder and a
// throwaway master key. Use it when a dev server cannot be started; nothing leaves the machine.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'

const port = Number(process.env.FLOW_PORT ?? 3419)
const base = `http://127.0.0.1:${port}`
const team = 'watchfloor-flows.cloudflareaccess.com'
const audience = 'synthetic-flows-audience'
const work = mkdtempSync(join(tmpdir(), 'wf-flows-'))

const { publicKey, privateKey } = await generateKeyPair('RS256')
const jwks = JSON.stringify({ keys: [{ ...(await exportJWK(publicKey)), kid: 'flows', alg: 'RS256', use: 'sig' }] })
const token = await new SignJWT({ email: 'owner@example.test' }).setProtectedHeader({ alg: 'RS256', kid: 'flows' })
  .setIssuer(`https://${team}`).setAudience(audience).setSubject('synthetic-user').setIssuedAt().setExpirationTime('30m').sign(privateKey)

const server = spawn(process.execPath, ['--import', new URL('./fake-access.mjs', import.meta.url).href,
  fileURLToPath(new URL('../.output/server/index.mjs', import.meta.url))], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...process.env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port), AUTH_MODE: 'cloudflare',
    CF_ACCESS_TEAM_DOMAIN: team, CF_ACCESS_AUD: audience, WATCHFLOOR_ORIGINS: 'https://wf.example.test', WATCHFLOOR_DEMO: '0',
    WATCHFLOOR_PGLITE_DIR: join(work, 'pglite'), WATCHFLOOR_ARCHIVE_DIR: join(work, 'archive'),
    WATCHFLOOR_MASTER_KEY: `flows:${randomBytes(32).toString('base64')}`, WATCHFLOOR_SCHEDULER: '0',
    SMOKE_CERTS_URL: `https://${team}/cdn-cgi/access/certs`, SMOKE_JWKS: jwks,
  },
})
let log = ''
server.stdout.on('data', c => { log += c })
server.stderr.on('data', c => { log += c })
const stop = () => { server.kill(); try { rmSync(work, { recursive: true, force: true }) } catch { /* PGlite may hold files briefly */ } }

for (let i = 0; i < 120; i++) {
  const ok = await fetch(base + '/api/meta', { headers: { 'cf-access-jwt-assertion': token } }).then(r => r.ok).catch(() => false)
  if (ok) break
  if (i === 119) { console.log(log); stop(); process.exit(1) }
  await new Promise(r => setTimeout(r, 500))
}
const flow = spawn(process.execPath, [fileURLToPath(new URL('./import-named-flows.mjs', import.meta.url))], {
  stdio: 'inherit', env: { ...process.env, BASE_URL: base, ORIGIN_OVERRIDE: 'https://wf.example.test', EXTRA_HEADERS: JSON.stringify({ 'cf-access-jwt-assertion': token }) },
})
const code = await new Promise(r => flow.on('exit', r))
if (code) console.log(log.split('\n').filter(l => /error|warn/i.test(l)).slice(-20).join('\n'))
stop()
process.exit(code ?? 1)
