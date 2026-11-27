/**
 * Encrypted raw-file archive (plan §6, §8). Every committed import stores its uploaded files, the parser and the
 * options it was approved with, as one envelope-encrypted payload under `WATCHFLOOR_ARCHIVE_DIR`
 * (`<aa>/<checksum>.wfa`, content-addressed). `import_file` records the relative path and the master key version;
 * the checksum and parser version are already on it. Re-parsing reads the payload back and runs the parser again.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { ArchiveKeyError, decryptEnvelope, encryptEnvelope, loadKeyRing, localDataDir, type KeyRing } from '../utils/crypto'
import { WriteError } from './errors'

export interface ArchivedFile { fileName: string, sha256: string, content: string }
export interface ArchivePayload {
  format: 'watchfloor-archive-1'
  /** `csv`, `sie4` or `named`. */
  parser: string
  parserId: string
  parserVersion: string
  /** Options the import was approved with (no file bytes). */
  options: unknown
  files: ArchivedFile[]
}

const PATH = /^[0-9a-f]{2}\/[0-9a-f]{64}\.wfa$/

/** `WATCHFLOOR_ARCHIVE_DIR`; required in production, else `<workspace>/.data/archive` (gitignored). */
export function archiveDir(env: Record<string, string | undefined> = process.env): string {
  const dir = env.WATCHFLOOR_ARCHIVE_DIR?.trim()
  if (dir) return resolve(dir)
  if (process.env.NODE_ENV === 'production') {
    throw new ArchiveKeyError('WATCHFLOOR_ARCHIVE_DIR is not set, so raw files cannot be archived and imports are refused')
  }
  return join(localDataDir(), 'archive')
}

let cached: { ring: KeyRing, dir: string } | undefined
/** Key ring and directory, checked once per process; a configuration error becomes a clear 409 on the import. */
export function archiveConfig(): { ring: KeyRing, dir: string } {
  try {
    cached ??= { ring: loadKeyRing(), dir: archiveDir() }
    return cached
  } catch (error) {
    if (error instanceof ArchiveKeyError) throw new WriteError(409, 'archive_unavailable', error.message)
    throw error
  }
}
/** Tests switch the environment between cases. */
export const resetArchiveConfig = () => { cached = undefined }

export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const relativePath = (checksum: string) => `${checksum.slice(0, 2)}/${checksum}.wfa`

/**
 * Writes the payload unless the archive already holds this checksum (content-addressed, so a re-import keeps
 * the first copy). Returns the relative path and the key version that wrapped it.
 */
export function storeArchive(checksum: string, payload: ArchivePayload, config = archiveConfig()) {
  if (!/^[0-9a-f]{64}$/.test(checksum)) throw new Error('invalid checksum')
  const path = relativePath(checksum)
  const target = join(config.dir, path)
  if (existsSync(target)) return { path, keyVersion: readKeyVersion(target), created: false }
  mkdirSync(dirname(target), { recursive: true })
  const envelope = encryptEnvelope(Buffer.from(JSON.stringify(payload), 'utf8'), config.ring, checksum)
  const temp = `${target}.${process.pid}.tmp`
  writeFileSync(temp, envelope, { mode: 0o600 })
  renameSync(temp, target)
  return { path, keyVersion: config.ring.current, created: true }
}

function readKeyVersion(file: string) {
  const head = readFileSync(file).subarray(0, 40)
  return head.subarray(5, 5 + head[4]!).toString('utf8')
}

/** Decrypts an archived payload and checks every file against its recorded checksum. */
export function loadArchive(path: string, checksum: string, config = archiveConfig()): ArchivePayload {
  if (!PATH.test(path)) throw new WriteError(404, 'not_found', 'Archived file not found')
  const file = join(config.dir, path)
  if (!existsSync(file)) throw new WriteError(404, 'not_found', 'Archived file not found')
  let payload: ArchivePayload
  try {
    payload = JSON.parse(decryptEnvelope(readFileSync(file), config.ring, checksum).toString('utf8')) as ArchivePayload
  } catch (error) {
    if (error instanceof ArchiveKeyError) throw new WriteError(409, 'archive_unavailable', error.message)
    throw new WriteError(409, 'archive_unavailable', 'Archived file is unreadable')
  }
  if (payload.format !== 'watchfloor-archive-1') throw new WriteError(409, 'archive_unavailable', 'Unknown archive format')
  for (const f of payload.files) {
    if (sha256(Buffer.from(f.content, 'base64')) !== f.sha256) throw new WriteError(409, 'archive_unavailable', 'Archived file does not match its checksum')
  }
  return payload
}

export const archivedFiles = (files: { fileName: string, bytes: Uint8Array }[]): ArchivedFile[] =>
  files.map(f => ({ fileName: f.fileName, sha256: sha256(f.bytes), content: Buffer.from(f.bytes).toString('base64') }))
