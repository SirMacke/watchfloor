/**
 * Response compression for rendered pages and API JSON (brotli, else gzip), when the browser accepts it.
 * The built `/_nuxt` files are compressed once at build time instead (`nitro.compressPublicAssets`) and
 * served pre-compressed by Nitro's static handler, which never reaches this hook. Runs as the last
 * `beforeResponse` step (`plugins/compress.ts`); streams, small bodies and responses that already carry
 * an encoding are sent as they are. Works on the Node request and response, so it needs nothing from h3.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'

/** Below this many bytes compression saves less than it costs. */
export const MIN_COMPRESS_BYTES = 1024

/** The encoding to use for an `Accept-Encoding` header: brotli first, then gzip; null for neither. */
export function chooseEncoding(accept: string | undefined): 'br' | 'gzip' | null {
  const offered = new Map((accept ?? '').toLowerCase().split(',').map((part) => {
    const [name, ...params] = part.trim().split(';')
    const q = params.map(p => p.trim()).find(p => p.startsWith('q='))
    return [name!.trim(), q ? Number(q.slice(2)) : 1] as const
  }))
  const ok = (name: string) => (offered.get(name) ?? offered.get('*') ?? 0) > 0
  return ok('br') ? 'br' : ok('gzip') ? 'gzip' : null
}

const plainObject = (value: unknown) => {
  if (!value || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return Array.isArray(value) || proto === Object.prototype || proto === null
}

/** The parts of an h3 event this needs. */
export interface CompressEvent {
  method: string
  handled?: boolean
  node: { req: IncomingMessage; res: ServerResponse }
}

const COMPRESSIBLE = /^(text\/html|application\/json)\b/i

function encode(raw: Buffer, encoding: 'br' | 'gzip') {
  // Quality 5 costs a fraction of the default and is within a few percent of its size for HTML and JSON.
  return encoding === 'br'
    ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } })
    : gzipSync(raw, { level: 6 })
}

const withVary = (vary: string | null | undefined) => !vary ? 'Accept-Encoding' : /accept-encoding/i.test(vary) ? vary : `${vary}, Accept-Encoding`

/**
 * Replaces a string, JSON or byte body with its compressed bytes and sets the headers (`beforeResponse`). Nuxt
 * hands a rendered page over as UTF-8 bytes with its content type set, so bytes count when that type is HTML or
 * JSON; any other bytes (files, images) are sent as they are.
 */
export function compressResponse(event: CompressEvent, response: { body?: unknown }) {
  const { req, res } = event.node
  if (event.method === 'HEAD' || event.handled || res.headersSent) return
  // An in-process call (server rendering, Nuxt's error page) has no socket peer; its caller reads the body as
  // text and passes it on, so it must stay uncompressed. Only the response to the browser is compressed.
  if (!req.socket?.remoteAddress) return
  const status = res.statusCode ?? 200
  if (status === 204 || status === 304 || status < 200) return
  if (res.getHeader('content-encoding')) return
  const body = response.body
  let raw: Buffer
  let type: string
  if (typeof body === 'string') {
    raw = Buffer.from(body)
    type = 'text/html; charset=utf-8'
  } else if (body instanceof Uint8Array) {
    if (!COMPRESSIBLE.test(String(res.getHeader('content-type') ?? ''))) return
    raw = Buffer.from(body.buffer, body.byteOffset, body.byteLength)
    type = ''
  } else if (plainObject(body)) {
    raw = Buffer.from(JSON.stringify(body))
    type = 'application/json'
  } else {
    return
  }
  res.setHeader('Vary', withVary(res.getHeader('vary') as string | undefined))
  const encoding = chooseEncoding(req.headers['accept-encoding'] as string | undefined)
  if (!encoding || raw.length < MIN_COMPRESS_BYTES) return
  const compressed = encode(raw, encoding)
  if (type && !res.getHeader('content-type')) res.setHeader('Content-Type', type)
  res.setHeader('Content-Encoding', encoding)
  res.setHeader('Content-Length', compressed.length)
  response.body = compressed
}
