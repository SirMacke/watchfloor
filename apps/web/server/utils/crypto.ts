/**
 * Envelope encryption for the raw-file archive (plan §8). Each payload gets its own random 256-bit data key;
 * the data key is wrapped with the master key (AES-256-GCM both times) and stored in the file header together
 * with the master key's version, so a file names the key it needs and a rotated key ring can still open it.
 *
 * Master key: `WATCHFLOOR_MASTER_KEY` = 32 bytes as base64 or hex, optionally a ring `v2:<key>,v1:<key>` whose
 * first entry encrypts new files (version defaults to `WATCHFLOOR_MASTER_KEY_VERSION`, else `v1`). Production
 * refuses to archive without it. Outside production a generated key is kept in `<workspace>/.data/master.key`.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export class ArchiveKeyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ArchiveKeyError'
  }
}

export interface KeyRing {
  /** Version that encrypts new payloads. */
  current: string
  keys: Map<string, Buffer>
  source: 'env' | 'dev-file'
}

const MAGIC = Buffer.from('WFA1')
const IV = 12, TAG = 16, KEY = 32
const VERSION = /^[A-Za-z0-9._-]{1,32}$/

/** Local state for development: `<workspace>/.data` (gitignored); a temp folder under Vitest so tests leave no files behind. */
export const localDataDir = () => process.env.VITEST ? join(tmpdir(), 'watchfloor-vitest') : join(workspaceRoot(), '.data')

/** Nearest ancestor of the working directory with `pnpm-workspace.yaml` (the repo root in dev), else the cwd. */
export function workspaceRoot(): string {
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir
    if (dirname(dir) === dir) return process.cwd()
  }
}

function decodeKey(text: string, label: string): Buffer {
  const value = text.trim()
  const key = /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, 'hex') : Buffer.from(value, 'base64')
  if (key.length !== KEY) throw new ArchiveKeyError(`${label} must be 32 bytes as base64 or hex (e.g. \`openssl rand -base64 32\`)`)
  return key
}

/** Parses `key`, or a ring `version:key,version:key` (first = current). */
export function parseKeyRing(value: string, defaultVersion = 'v1', source: KeyRing['source'] = 'env'): KeyRing {
  const keys = new Map<string, Buffer>()
  let current = ''
  for (const part of value.split(',').map(p => p.trim()).filter(Boolean)) {
    const at = part.indexOf(':')
    const version = at > 0 && VERSION.test(part.slice(0, at)) ? part.slice(0, at) : defaultVersion
    const key = decodeKey(at > 0 && VERSION.test(part.slice(0, at)) ? part.slice(at + 1) : part, 'WATCHFLOOR_MASTER_KEY')
    if (keys.has(version)) throw new ArchiveKeyError(`Master key version ${version} is listed twice`)
    keys.set(version, key)
    current ||= version
  }
  if (!current) throw new ArchiveKeyError('WATCHFLOOR_MASTER_KEY is empty')
  return { current, keys, source }
}

export interface KeyRingOptions {
  env?: Record<string, string | undefined>
  /** Where a development key is kept; default `<workspace>/.data/master.key`. */
  devKeyFile?: string
  production?: boolean
}

/**
 * The master key ring. In production a missing key is an error (archiving is refused, imports with it);
 * elsewhere a key is generated once into a gitignored file so local archives survive restarts.
 */
export function loadKeyRing(options: KeyRingOptions = {}): KeyRing {
  const env = options.env ?? process.env
  const production = options.production ?? process.env.NODE_ENV === 'production'
  const defaultVersion = env.WATCHFLOOR_MASTER_KEY_VERSION?.trim() || 'v1'
  if (!VERSION.test(defaultVersion)) throw new ArchiveKeyError('WATCHFLOOR_MASTER_KEY_VERSION may only use letters, digits, ".", "_" and "-"')
  if (env.WATCHFLOOR_MASTER_KEY?.trim()) return parseKeyRing(env.WATCHFLOOR_MASTER_KEY, defaultVersion)
  if (production) {
    throw new ArchiveKeyError('WATCHFLOOR_MASTER_KEY is not set, so raw files cannot be archived and imports are refused. '
      + 'Set it to 32 random bytes (`openssl rand -base64 32`) and keep a copy with the backups.')
  }
  const file = options.devKeyFile ?? join(localDataDir(), 'master.key')
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true })
    try {
      writeFileSync(file, `dev:${randomBytes(KEY).toString('base64')}\n`, { mode: 0o600, flag: 'wx' })
    } catch (error) {
      if ((error as { code?: string }).code !== 'EEXIST') throw error // another process created it first
    }
    try { chmodSync(file, 0o600) } catch { /* not supported on every filesystem */ }
  }
  return parseKeyRing(readFileSync(file, 'utf8'), 'dev', 'dev-file')
}

function seal(key: Buffer, plaintext: Buffer, aad: Buffer) {
  const iv = randomBytes(IV)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(aad)
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()])
  return { iv, tag: cipher.getAuthTag(), body }
}

function open(key: Buffer, iv: Buffer, tag: Buffer, body: Buffer, aad: Buffer) {
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAAD(aad)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(body), decipher.final()])
}

/**
 * `WFA1 | len | keyVersion | wrapIv | wrapTag | wrappedKey | iv | tag | ciphertext`. `context` (e.g. the file
 * checksum) is bound as associated data, so a payload cannot be swapped in for another one.
 */
export function encryptEnvelope(plaintext: Uint8Array, ring: KeyRing, context: string): Buffer {
  const master = ring.keys.get(ring.current)!
  const version = Buffer.from(ring.current, 'utf8')
  const header = Buffer.concat([MAGIC, Buffer.from([version.length]), version])
  const dataKey = randomBytes(KEY)
  const wrap = seal(master, dataKey, header)
  const data = seal(dataKey, Buffer.from(plaintext), Buffer.concat([header, Buffer.from(context, 'utf8')]))
  dataKey.fill(0)
  return Buffer.concat([header, wrap.iv, wrap.tag, wrap.body, data.iv, data.tag, data.body])
}

/** Key version named in an envelope header. */
export function envelopeKeyVersion(envelope: Uint8Array): string {
  const buf = Buffer.from(envelope)
  if (buf.length < 5 || !buf.subarray(0, 4).equals(MAGIC)) throw new ArchiveKeyError('Not a Watchfloor archive file')
  return buf.subarray(5, 5 + buf[4]!).toString('utf8')
}

export function decryptEnvelope(envelope: Uint8Array, ring: KeyRing, context: string): Buffer {
  const buf = Buffer.from(envelope)
  const version = envelopeKeyVersion(buf)
  const master = ring.keys.get(version)
  if (!master) throw new ArchiveKeyError(`Archive file needs master key version ${version}, which is not configured`)
  let at = 5 + buf[4]!
  const header = buf.subarray(0, at)
  const take = (n: number) => buf.subarray(at, (at += n))
  const wrapIv = take(IV), wrapTag = take(TAG), wrapped = take(KEY), iv = take(IV), tag = take(TAG)
  const body = buf.subarray(at)
  try {
    const dataKey = open(master, wrapIv, wrapTag, wrapped, header)
    const plain = open(dataKey, iv, tag, body, Buffer.concat([header, Buffer.from(context, 'utf8')]))
    dataKey.fill(0)
    return plain
  } catch {
    throw new ArchiveKeyError('Archive file failed authentication (wrong key, wrong file or tampered)')
  }
}
