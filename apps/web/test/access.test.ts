import { beforeAll, describe, expect, it } from 'vitest'
import { createLocalJWKSet, errors, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { allowedOrigins, authorize, configProblem, READY_PATH, type AccessRequest } from '../server/utils/access'

// Everything here is synthetic: a key pair generated per run and a fake JWKS.
const team = 'watchfloor-fixture.cloudflareaccess.com'
const issuer = `https://${team}`
const config = {
  AUTH_MODE: 'cloudflare',
  NODE_ENV: 'production',
  CF_ACCESS_TEAM_DOMAIN: team,
  CF_ACCESS_AUD: 'synthetic-watchfloor-audience',
  WATCHFLOOR_ORIGINS: 'https://wf.example.test, https://watchfloor.example.test',
}
const get: AccessRequest = { method: 'GET', path: '/api/overview', host: 'wf.example.test', peer: '172.18.0.4' }
type PrivateKey = Awaited<ReturnType<typeof generateKeyPair>>['privateKey']
let key: PrivateKey
let strangerKey: PrivateKey
let jwks: ReturnType<typeof createLocalJWKSet>
let lookups = 0

beforeAll(async () => {
  const pair = await generateKeyPair('RS256')
  key = pair.privateKey
  strangerKey = (await generateKeyPair('RS256')).privateKey
  jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'demo', alg: 'RS256' }] })
})

const lookup = (requestedIssuer: string) => {
  expect(requestedIssuer).toBe(issuer)
  lookups++
  return jwks
}
function sign({ aud = config.CF_ACCESS_AUD as string | string[], iss = issuer, exp = '5m', kid = 'demo',
  sub = 'synthetic-user' as string | null, signer = undefined as PrivateKey | undefined } = {}) {
  const jwt = new SignJWT({ email: 'owner@example.test' }).setProtectedHeader({ alg: 'RS256', kid })
    .setIssuer(iss).setAudience(aud).setIssuedAt().setExpirationTime(exp)
  if (sub) jwt.setSubject(sub)
  return jwt.sign(signer ?? key)
}
const status = async (request: AccessRequest, cfg: object = config, keys = lookup) => {
  const decision = await authorize(request, cfg, keys)
  return decision.allow ? 200 : decision.status
}

describe('Cloudflare Access assertion', () => {
  it('accepts a valid assertion and returns the identity', async () => {
    const decision = await authorize({ ...get, assertion: await sign() }, config, lookup)
    expect(decision).toEqual({ allow: true, identity: { subject: 'synthetic-user', email: 'owner@example.test' } })
  })

  it('asks for keys from the configured team only', async () => {
    lookups = 0
    await authorize({ ...get, assertion: await sign() }, config, lookup)
    expect(lookups).toBe(1)
  })

  it('accepts any of several configured audiences', async () => {
    const both = { ...config, CF_ACCESS_AUD: 'first-audience, second-audience' }
    expect(await status({ ...get, assertion: await sign({ aud: 'second-audience' }) }, both)).toBe(200)
    expect(await status({ ...get, assertion: await sign({ aud: 'third-audience' }) }, both)).toBe(401)
  })

  it('denies a missing assertion without asking for keys', async () => {
    lookups = 0
    expect(await status(get)).toBe(401)
    expect(await status({ ...get, assertion: '' })).toBe(401)
    expect(lookups).toBe(0)
  })

  it('denies malformed, mis-addressed, expired and unsigned-by-us assertions', async () => {
    for (const assertion of [
      'broken',
      await sign({ aud: 'other' }),
      await sign({ iss: 'https://other.cloudflareaccess.com' }),
      await sign({ exp: '-1m' }),
      await sign({ kid: 'missing' }),
      await sign({ signer: strangerKey }),
      await sign({ sub: null }),
    ]) {
      expect(await status({ ...get, assertion })).toBe(401)
    }
  })

  it('pins RS256: rejects HS256 and unsigned tokens', async () => {
    const hs256 = await new SignJWT({}).setProtectedHeader({ alg: 'HS256', kid: 'demo' })
      .setIssuer(issuer).setAudience(config.CF_ACCESS_AUD).setSubject('synthetic-user')
      .setIssuedAt().setExpirationTime('5m').sign(new Uint8Array(32))
    const [, payload] = (await sign()).split('.')
    const unsigned = `${Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')}.${payload}.`
    expect(await status({ ...get, assertion: hs256 })).toBe(401)
    expect(await status({ ...get, assertion: unsigned })).toBe(401)
  })

  it('fails closed on missing or wrong configuration', async () => {
    const assertion = await sign()
    expect(await status({ ...get, assertion }, {})).toBe(503)
    expect(await status({ ...get, assertion }, { ...config, AUTH_MODE: 'none' })).toBe(503)
    expect(await status({ ...get, assertion }, { ...config, CF_ACCESS_AUD: ' ' })).toBe(503)
    expect(await status({ ...get, assertion }, { ...config, CF_ACCESS_TEAM_DOMAIN: undefined })).toBe(503)
    expect(await status({ ...get, assertion }, { ...config, CF_ACCESS_TEAM_DOMAIN: 'example.test' })).toBe(503)
    expect(await status({ ...get, assertion }, { ...config, CF_ACCESS_TEAM_DOMAIN: 'evil.test/x.cloudflareaccess.com' })).toBe(503)
  })

  it('fails closed when the key set cannot be fetched', async () => {
    const assertion = await sign()
    expect(await status({ ...get, assertion }, config, () => { throw new Error('network down') })).toBe(503)
    expect(await status({ ...get, assertion }, config, () => async () => { throw new errors.JWKSTimeout() })).toBe(503)
  })

  it('ignores a local peer: production never trusts the network position', async () => {
    expect(await status({ ...get, peer: '127.0.0.1', host: 'localhost:3000' })).toBe(401)
  })
})

describe('Origin check on mutations', () => {
  it('allows each configured origin and nothing else, after verifying identity', async () => {
    const request = { ...get, method: 'POST', assertion: await sign() }
    for (const origin of [undefined, 'null', 'https://other.example.test', 'https://wf.example.test/',
      'http://wf.example.test', 'https://wf.example.test.evil.test']) {
      expect(await status({ ...request, origin })).toBe(403)
    }
    expect(await status({ ...request, origin: 'https://wf.example.test' })).toBe(200)
    expect(await status({ ...request, origin: 'https://watchfloor.example.test' })).toBe(200)
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      expect(await status({ ...request, method })).toBe(403)
      expect(await status({ ...request, method, origin: 'https://wf.example.test' })).toBe(200)
    }
  })

  it('checks identity before origin', async () => {
    expect(await status({ ...get, method: 'POST', origin: 'https://wf.example.test' })).toBe(401)
  })

  it('denies every mutation when no origin is configured', async () => {
    const request = { ...get, method: 'POST', assertion: await sign(), origin: 'https://wf.example.test' }
    expect(await status(request, { ...config, WATCHFLOOR_ORIGINS: undefined })).toBe(403)
  })

  it('drops entries that are not bare https origins', () => {
    const origins = allowedOrigins({ ...config,
      WATCHFLOOR_ORIGINS: 'https://a.example.test,http://b.example.test,https://c.example.test/path,nonsense,*' })
    expect([...origins]).toEqual(['https://a.example.test'])
  })
})

describe('Dev mode', () => {
  const dev = { AUTH_MODE: 'dev', NODE_ENV: 'development' }
  const local: AccessRequest = { ...get, peer: '127.0.0.1', host: 'localhost:3000' }

  it('admits loopback clients with a local Host and no identity', async () => {
    expect(await authorize(local, dev)).toEqual({ allow: true, identity: null })
    expect(await status({ ...local, peer: '::1', host: '[::1]:3000' }, dev)).toBe(200)
    expect(await status({ ...local, peer: '::ffff:127.0.0.1', host: '127.0.0.1:3000' }, dev)).toBe(200)
  })

  it('is refused in production and for non-local clients', async () => {
    expect(await status(local, { ...dev, NODE_ENV: 'production' })).toBe(403)
    expect(await status({ ...local, peer: '192.0.2.10' }, dev)).toBe(403)
    expect(await status({ ...local, peer: undefined }, dev)).toBe(403)
    expect(await status({ ...local, host: 'localhost.example.test' }, dev)).toBe(403)
    expect(await status({ ...local, host: undefined }, dev)).toBe(403)
  })

  it('still requires a matching Origin on mutations', async () => {
    expect(await status({ ...local, method: 'PATCH' }, dev)).toBe(403)
    expect(await status({ ...local, method: 'PATCH', origin: 'http://evil.example.test' }, dev)).toBe(403)
    expect(await status({ ...local, method: 'PATCH', origin: 'http://localhost:3000' }, dev)).toBe(200)
  })
})

describe('Local single-user mode', () => {
  const local = { AUTH_MODE: 'local', NODE_ENV: 'production', WATCHFLOOR_ORIGINS: 'http://localhost:3000, https://wf.example.test' }
  // Published container port: the peer is a bridge gateway, not loopback.
  const request: AccessRequest = { method: 'GET', path: '/api/overview', host: 'localhost:3000', peer: '172.18.0.1' }

  it('admits the configured hosts without a token, in production too, as the local user', async () => {
    expect(await authorize(request, local)).toEqual({ allow: true, identity: { subject: 'local' } })
    expect(await status({ ...request, host: 'wf.example.test' }, local)).toBe(200)
    expect(await status({ ...request, host: 'WF.example.test' }, local)).toBe(200)
  })

  it('refuses any other Host, which blocks DNS rebinding', async () => {
    for (const host of [undefined, 'attacker.example.test', 'localhost:3001', '127.0.0.1:3000', 'wf.example.test.evil.test']) {
      expect(await status({ ...request, host }, local)).toBe(403)
    }
  })

  it('fails closed without a usable origin', async () => {
    expect(await status(request, { ...local, WATCHFLOOR_ORIGINS: undefined })).toBe(503)
    expect(await status(request, { ...local, WATCHFLOOR_ORIGINS: 'localhost:3000, *' })).toBe(503)
  })

  it('still requires a configured Origin on mutations', async () => {
    expect(await status({ ...request, method: 'POST' }, local)).toBe(403)
    expect(await status({ ...request, method: 'POST', origin: 'http://attacker.example.test' }, local)).toBe(403)
    expect(await status({ ...request, method: 'POST', origin: 'http://localhost:3000' }, local)).toBe(200)
  })

  it('accepts plain-http origins only in local and dev mode', () => {
    const origins = 'http://localhost:3000,https://wf.example.test'
    expect([...allowedOrigins({ AUTH_MODE: 'local', WATCHFLOOR_ORIGINS: origins })]).toEqual(['http://localhost:3000', 'https://wf.example.test'])
    expect([...allowedOrigins({ AUTH_MODE: 'cloudflare', WATCHFLOOR_ORIGINS: origins })]).toEqual(['https://wf.example.test'])
  })

  it('ignores Cloudflare tokens: there is nothing to verify', async () => {
    expect(await status({ ...request, assertion: 'not-a-token' }, local)).toBe(200)
  })
})

describe('Startup diagnostics', () => {
  it('explains each configuration that denies', () => {
    expect(configProblem({})).toMatch(/AUTH_MODE is not set/)
    expect(configProblem({ AUTH_MODE: 'none' })).toMatch(/not one of cloudflare, local, dev/)
    expect(configProblem({ ...config, CF_ACCESS_AUD: '' })).toMatch(/CF_ACCESS_AUD/)
    expect(configProblem({ ...config, WATCHFLOOR_ORIGINS: '' })).toMatch(/changes are refused/)
    expect(configProblem({ AUTH_MODE: 'local' })).toMatch(/needs WATCHFLOOR_ORIGINS/)
    expect(configProblem({ AUTH_MODE: 'dev', NODE_ENV: 'production' })).toMatch(/refused by a production build/)
  })

  it('is silent for working configurations', () => {
    expect(configProblem(config)).toBeNull()
    expect(configProblem({ AUTH_MODE: 'local', WATCHFLOOR_ORIGINS: 'http://localhost:3000' })).toBeNull()
    expect(configProblem({ AUTH_MODE: 'dev', NODE_ENV: 'development' })).toBeNull()
  })
})

describe('Readiness probe', () => {
  const probe: AccessRequest = { method: 'GET', path: READY_PATH, peer: '127.0.0.1', host: '127.0.0.1:3000' }

  it('answers a direct loopback client without a token, in any mode', async () => {
    for (const cfg of [config, { AUTH_MODE: 'dev', NODE_ENV: 'development' }, {}]) {
      expect(await authorize(probe, cfg, lookup)).toEqual({ allow: true, identity: null, readiness: true })
    }
    expect(await status({ ...probe, method: 'HEAD' })).toBe(200)
  })

  it('is hidden from the network, from proxied requests and from mutations', async () => {
    expect(await status({ ...probe, peer: '172.18.0.4' })).toBe(404)
    expect(await status({ ...probe, peer: undefined })).toBe(404)
    expect(await status({ ...probe, host: 'wf.example.test' })).toBe(404)
    expect(await status({ ...probe, forwarded: true })).toBe(404)
    expect(await status({ ...probe, method: 'POST', origin: 'http://127.0.0.1:3000' })).toBe(404)
    // A valid token does not unlock it either.
    expect(await status({ ...probe, peer: '172.18.0.4', host: 'wf.example.test', assertion: await sign() })).toBe(404)
  })

  it('does not open any other path to loopback clients', async () => {
    expect(await status({ ...probe, path: '/api/overview' })).toBe(401)
    expect(await status({ ...probe, path: READY_PATH + '/' })).toBe(401)
  })
})
