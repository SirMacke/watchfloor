import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chooseEncoding, compressResponse, MIN_COMPRESS_BYTES } from '../server/utils/compress'

// The response hook of plugins/compress.ts on a bare Node server that sends bodies the way h3 does (the
// production smoke test checks it in the built app).
const big = { rows: Array.from({ length: 400 }, (_, i) => ({ month: `2026-${String(i % 12 + 1).padStart(2, '0')}`, value: String(i * 1000) })) }
const html = '<!doctype html><html><body>' + '<p>Watchfloor</p>'.repeat(400) + '</body></html>'
let server: Server
let base = ''

beforeAll(async () => {
  const bytes = new TextEncoder().encode(html)
  const bodies: Record<string, unknown> = { '/json': big, '/html': html, '/small': { ok: true }, '/encoded': html, '/page': bytes, '/image': bytes }
  server = createServer((req, res) => {
    if (req.url === '/encoded') res.setHeader('Content-Encoding', 'identity')
    // Nuxt sends a rendered page as UTF-8 bytes with its content type already set.
    if (req.url === '/page') res.setHeader('Content-Type', 'text/html;charset=utf-8')
    if (req.url === '/image') res.setHeader('Content-Type', 'image/png')
    const response = { body: bodies[req.url ?? ''] }
    compressResponse({ method: req.method ?? 'GET', node: { req, res } }, response)
    const body = response.body
    if (body instanceof Uint8Array) res.end(body)
    else if (typeof body === 'string') { if (!res.getHeader('content-type')) res.setHeader('Content-Type', 'text/html'); res.end(body) }
    else { if (!res.getHeader('content-type')) res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)) }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise<void>(resolve => server.close(() => resolve())))

/** Raw GET (no automatic decompression): status, headers and the bytes as sent. */
function get(path: string, acceptEncoding?: string) {
  return new Promise<{ headers: Record<string, string | string[] | undefined>, body: Buffer }>((resolve, reject) => {
    const req = request(base + path, { headers: acceptEncoding ? { 'accept-encoding': acceptEncoding } : {} }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', chunk => chunks.push(chunk as Buffer))
      res.on('end', () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }))
    })
    req.on('error', reject)
    req.end()
  })
}

describe('response compression', () => {
  it('picks brotli, then gzip, from Accept-Encoding', () => {
    expect(chooseEncoding('gzip, deflate, br, zstd')).toBe('br')
    expect(chooseEncoding('gzip, deflate')).toBe('gzip')
    expect(chooseEncoding('br;q=0, gzip;q=0.5')).toBe('gzip')
    expect(chooseEncoding('identity')).toBeNull()
    expect(chooseEncoding(undefined)).toBeNull()
  })

  it('compresses API JSON and rendered HTML, and they decode to the same body', async () => {
    const json = await get('/json', 'gzip, deflate, br')
    expect(json.headers['content-encoding']).toBe('br')
    expect(json.headers['content-type']).toMatch(/^application\/json/)
    expect(json.headers.vary).toMatch(/Accept-Encoding/i)
    expect(Number(json.headers['content-length'])).toBe(json.body.length)
    expect(JSON.parse(brotliDecompressSync(json.body).toString('utf8'))).toEqual(big)
    expect(json.body.length).toBeLessThan(JSON.stringify(big).length / 4)

    const page = await get('/html', 'gzip')
    expect(page.headers['content-encoding']).toBe('gzip')
    expect(page.headers['content-type']).toMatch(/^text\/html/)
    expect(gunzipSync(page.body).toString('utf8')).toBe(html)

    const rendered = await get('/page', 'br')
    expect(rendered.headers['content-encoding']).toBe('br')
    expect(brotliDecompressSync(rendered.body).toString('utf8')).toBe(html)
  })

  it('leaves small bodies, clients without compression and encoded responses alone', async () => {
    const small = await get('/small', 'br')
    expect(JSON.stringify({ ok: true }).length).toBeLessThan(MIN_COMPRESS_BYTES)
    expect(small.headers['content-encoding']).toBeUndefined()
    expect(JSON.parse(small.body.toString('utf8'))).toEqual({ ok: true })
    const plain = await get('/json')
    expect(plain.headers['content-encoding']).toBeUndefined()
    expect(plain.headers.vary).toMatch(/Accept-Encoding/i)
    expect(JSON.parse(plain.body.toString('utf8'))).toEqual(big)
    const image = await get('/image', 'br')
    expect(image.headers['content-encoding']).toBeUndefined()
    expect(image.body.toString('utf8')).toBe(html)
    // An in-process call (server rendering) has no socket peer: its caller reads the text, so it stays as it is.
    const headers = new Map<string, unknown>()
    const internal = { body: big as unknown }
    compressResponse({ method: 'GET', node: {
      req: { headers: { 'accept-encoding': 'br' }, socket: {} } as never,
      res: { statusCode: 200, headersSent: false, getHeader: (n: string) => headers.get(n.toLowerCase()), setHeader: (n: string, v: unknown) => headers.set(n.toLowerCase(), v) } as never,
    } }, internal)
    expect(internal.body).toBe(big)
    expect(headers.has('content-encoding')).toBe(false)
    const encoded = await get('/encoded', 'br')
    expect(encoded.headers['content-encoding']).toBe('identity')
    expect(encoded.body.toString('utf8')).toBe(html)
  })
})
