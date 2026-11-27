// Preloaded into the built server by production-smoke.mjs (node --import).
// Serves a synthetic key set in place of the Cloudflare Access certs endpoint, so the
// real verification path runs end to end without any network or real identity provider.
const certs = process.env.SMOKE_CERTS_URL
const jwks = process.env.SMOKE_JWKS
const realFetch = globalThis.fetch

globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (certs && url === certs) {
    return new Response(jwks, { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return realFetch(input, init)
}
