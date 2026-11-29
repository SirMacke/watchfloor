/**
 * Encrypted backups of a `pnpm local` instance (PGlite in `data/local/pglite`, archive in `data/local/archive`).
 * `pnpm backup`, `pnpm restore-test` and `pnpm restore` (cli.ts) call these. The Compose stack has its own
 * scripts in `deploy/backup/`; this is the same idea for the embedded database:
 *
 *   <label>-YYYYMMDDTHHMMSSZ/
 *     db.pglite.tgz.age   PGlite's own data-directory dump (gzip tar), straight into age
 *     archives.tar.age    the raw import archive directory, if there is one
 *     manifest.txt        plaintext hashes, schema revision, PGlite version, key versions; no secrets, no amounts
 *     SHA256SUMS          hashes of every file above (`sha256sum -c SHA256SUMS` checks them)
 *
 * Plaintext is only ever piped into `age`; without age the backup is refused and nothing is written. A set is
 * written as `.<name>.incomplete` and renamed when complete. A backup needs the app to be stopped: PGlite is a
 * single-process database, and its `postmaster.pid` marks a data directory that is open.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { countFiles, extract, packDirectory, unpack, type TarEntry } from './tar'

export const LOCAL_FORMAT = 'watchfloor-local-backup/1'
const AGE_RECIPIENT = /^age1[02-9ac-hj-np-z]{58}$/
const SET_NAME = /^[a-z0-9][a-z0-9._-]*-[0-9]{8}T[0-9]{6}Z$/
const DB_FILE = 'db.pglite.tgz.age'
const ARCHIVE_FILE = 'archives.tar.age'

/** A refusal with a message meant for the person running the command (no stack trace). */
export class BackupError extends Error {
  constructor(message: string, readonly exitCode = 1) {
    super(message)
  }
}

export interface LocalConfig {
  /** `data/local`: holds `master.key` and the lock file. */
  localDir: string
  pgliteDir: string
  archiveDir: string
  backupRoot: string
  label: string
  retention: number
  keyVersion: string
  /** The `age` executable. */
  age: string
  /** age public keys (backup), from `AGE_RECIPIENTS` or the recipients file. */
  recipients: string[]
  recipientsFile: string
  /** age private key file (restore and restore test). */
  identityFile: string | undefined
  appKeyVersions: string
}

/** The configuration `pnpm local` uses, from the same environment variables, rooted at the repository. */
export function localConfig(root: string, env: Record<string, string | undefined> = process.env): LocalConfig {
  const localDir = resolve(env.WATCHFLOOR_LOCAL_DIR || join(root, 'data', 'local'))
  const recipientsFile = resolve(env.AGE_RECIPIENTS_FILE || join(root, 'data', 'age-recipients.txt'))
  const recipients = env.AGE_RECIPIENTS?.trim()
    ? env.AGE_RECIPIENTS.trim().split(/\s+/)
    : existsSync(recipientsFile)
      ? readText(recipientsFile).split(/\r?\n/).map(l => l.replace(/#.*/, '').trim()).filter(Boolean)
      : []
  return {
    localDir,
    pgliteDir: resolve(env.WATCHFLOOR_PGLITE_DIR || join(localDir, 'pglite')),
    archiveDir: resolve(env.WATCHFLOOR_ARCHIVE_DIR || join(localDir, 'archive')),
    backupRoot: resolve(env.BACKUP_ROOT || join(root, 'data', 'backups')),
    label: env.BACKUP_LABEL || 'local',
    retention: Number(env.BACKUP_RETENTION || 14),
    keyVersion: env.BACKUP_KEY_VERSION || 'v1',
    age: env.AGE_BIN || 'age',
    recipients,
    recipientsFile,
    identityFile: env.AGE_IDENTITY_FILE ? resolve(env.AGE_IDENTITY_FILE) : undefined,
    appKeyVersions: masterKeyVersions(env, localDir),
  }
}

/** A small text file as UTF-8, or UTF-16 with a byte order mark (what `echo age1... > file` writes in Windows PowerShell 5). */
function readText(file: string): string {
  const bytes = readFileSync(file)
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString('utf16le')
  return bytes.toString('utf8').replace(/^﻿/, '')
}

/** Versions in the archive key ring (`v2:<key>,v1:<key>`), never the keys themselves. */
function masterKeyVersions(env: Record<string, string | undefined>, localDir: string): string {
  const file = join(localDir, 'master.key')
  const ring = env.WATCHFLOOR_MASTER_KEY?.trim() || (existsSync(file) ? readFileSync(file, 'utf8').trim() : '')
  if (!ring) return 'none'
  const fallback = env.WATCHFLOOR_MASTER_KEY_VERSION || 'v1'
  return ring.split(',').map(part => /^([A-Za-z0-9._-]{1,32}):/.exec(part.trim())?.[1] ?? fallback).join(',')
}

/** `age --version`, or a refusal that says how to get it. */
export function ageVersion(age: string): string {
  const result = spawnSync(age, ['--version'], { encoding: 'utf8' })
  if (result.error || result.status !== 0) {
    throw new BackupError(
      'age is not installed (or AGE_BIN does not point at it), so no backup was written: Watchfloor never writes an '
      + 'unencrypted copy. Install age (https://age-encryption.org: `brew install age`, `apt install age`, '
      + '`winget install FiloSottile.age`) and run the command again.', 2)
  }
  return result.stdout.trim().split(/\r?\n/)[0] ?? 'unknown'
}

function recipientsOrRefuse(config: LocalConfig): string[] {
  if (config.recipients.length === 0) {
    throw new BackupError(
      `no age public key configured. Create a key pair somewhere that is not this data folder (better: another `
      + `device), e.g. \`age-keygen -o watchfloor-backup.key\`; keep that file in your password manager. Put the `
      + `public key it prints (age1...) in ${config.recipientsFile} or in AGE_RECIPIENTS, then run pnpm backup again.`, 2)
  }
  for (const r of config.recipients) {
    if (!AGE_RECIPIENT.test(r)) throw new BackupError(`not an age X25519 public key: ${r}`, 2)
  }
  return config.recipients
}

export function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * `data/local/backup.lock` while a backup or restore runs; `pnpm local` refuses to start while it is held.
 * A lock left by a process that no longer exists is taken over.
 */
function lock(localDir: string): () => void {
  mkdirSync(localDir, { recursive: true })
  const file = join(localDir, 'backup.lock')
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(file, `${process.pid}\n`, { flag: 'wx', mode: 0o600 })
      return () => rmSync(file, { force: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const pid = Number.parseInt(readFileSync(file, 'utf8'), 10)
      if (processAlive(pid)) throw new BackupError(`another backup or restore is running (process ${pid}; ${file})`)
      rmSync(file, { force: true })
    }
  }
  throw new BackupError(`could not take the lock ${file}`)
}

function refuseIfOpen(pgliteDir: string) {
  if (existsSync(join(pgliteDir, 'postmaster.pid'))) {
    throw new BackupError(
      `the database in ${pgliteDir} is open (postmaster.pid): stop \`pnpm local\` (Ctrl+C) and run this again. `
      + 'If the app is not running, it did not shut down cleanly: start it once, stop it with Ctrl+C, then retry.')
  }
}

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')

/** Pipes chunks into `age -r ... -o out`, hashing the plaintext on the way. Nothing unencrypted reaches disk. */
async function encryptTo(age: string, recipients: string[], out: string, chunks: Iterable<Buffer>): Promise<string> {
  const child = spawn(age, [...recipients.flatMap(r => ['-r', r]), '-o', out], { stdio: ['pipe', 'ignore', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (d: Buffer) => { stderr += d.toString() })
  child.stdin.on('error', () => { /* age exited early; its exit code reports why */ })
  const exited = new Promise<number | null>((done, fail) => {
    child.once('error', fail)
    child.once('close', done)
  })
  const hash = createHash('sha256')
  let closed = false
  void exited.then(() => { closed = true }, () => { closed = true })
  for (const chunk of chunks) {
    if (closed) break
    hash.update(chunk)
    if (!child.stdin.write(chunk)) {
      await new Promise<void>(next => {
        child.stdin.once('drain', next)
        void exited.finally(next)
      })
    }
  }
  child.stdin.end()
  const code = await exited
  if (code !== 0) throw new BackupError(`age failed (exit ${code}): ${stderr.trim()}`)
  if (statSync(out).size === 0) throw new BackupError(`empty output: ${out}`)
  return hash.digest('hex')
}

/** `age -d -i identity file` into memory. */
async function decrypt(age: string, identityFile: string, file: string): Promise<Buffer> {
  const child = spawn(age, ['-d', '-i', identityFile, file], { stdio: ['ignore', 'pipe', 'pipe'] })
  const out: Buffer[] = []
  let stderr = ''
  child.stdout.on('data', (d: Buffer) => out.push(d))
  child.stderr.on('data', (d: Buffer) => { stderr += d.toString() })
  const code = await new Promise<number | null>((done, fail) => {
    child.once('error', fail)
    child.once('close', done)
  })
  if (code !== 0) throw new BackupError(`decryption of ${file} failed: ${stderr.trim() || `exit ${code}`}`)
  return Buffer.concat(out)
}

const open = (dataDir: string, loadDataDir?: Blob) =>
  new PGlite(dataDir, { extensions: { btree_gist }, ...(loadDataDir ? { loadDataDir } : {}) })

async function schemaRevision(db: PGlite) {
  try {
    const { rows } = await db.query<{ n: number, hash: string | null }>(
      'select count(*)::int as n, (select hash from drizzle.__drizzle_migrations order by created_at desc, id desc limit 1) as hash from drizzle.__drizzle_migrations')
    return { migrations: rows[0]?.n ?? 0, lastHash: rows[0]?.hash ?? 'none' }
  } catch {
    return { migrations: 0, lastHash: 'none' }
  }
}

async function tableCount(db: PGlite) {
  const { rows } = await db.query<{ n: number }>("select count(*)::int as n from pg_tables where schemaname = 'public'")
  return rows[0]?.n ?? 0
}

/** The installed PGlite version (its package.json is not exported, so it is found next to the entry point). */
function pgliteVersion(): string {
  try {
    let dir = dirname(fileURLToPath(import.meta.resolve('@electric-sql/pglite')))
    for (let i = 0; i < 4; i++, dir = dirname(dir)) {
      const file = join(dir, 'package.json')
      if (!existsSync(file)) continue
      const pkg = JSON.parse(readFileSync(file, 'utf8')) as { name?: string, version?: string }
      if (pkg.name === '@electric-sql/pglite') return pkg.version ?? 'unknown'
    }
  } catch { /* not resolvable in this runtime */ }
  return 'unknown'
}

const stamp = (date = new Date()) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

export interface BackupResult { name: string, dir: string, pruned: string[], archiveFiles: number | null }

/** Takes one encrypted set of a stopped `pnpm local` instance. */
export async function backupLocal(config: LocalConfig, log: (line: string) => void = () => {}): Promise<BackupResult> {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(config.label)) throw new BackupError('invalid BACKUP_LABEL', 2)
  if (!Number.isInteger(config.retention) || config.retention < 1) throw new BackupError('BACKUP_RETENTION must be a positive integer', 2)
  if (!/^[A-Za-z0-9._-]+$/.test(config.keyVersion)) throw new BackupError('invalid BACKUP_KEY_VERSION', 2)
  const recipients = recipientsOrRefuse(config)
  const ageVer = ageVersion(config.age)
  if (!existsSync(join(config.pgliteDir, 'PG_VERSION'))) {
    throw new BackupError(`no database in ${config.pgliteDir} yet: start \`pnpm local\` once, then back it up`, 2)
  }

  const unlock = lock(config.localDir)
  mkdirSync(config.backupRoot, { recursive: true, mode: 0o700 })
  const root = realpathSync(config.backupRoot)
  const created = stamp()
  const name = `${config.label}-${created}`
  const work = join(root, `.${name}.incomplete`)
  const final = join(root, name)
  let published = false
  try {
    refuseIfOpen(config.pgliteDir)
    if (existsSync(work) || existsSync(final)) throw new BackupError(`destination already exists for ${name}`)
    mkdirSync(work, { mode: 0o700 })

    const db = open(config.pgliteDir)
    let dump: Blob, revision: Awaited<ReturnType<typeof schemaRevision>>, serverVersion: string
    try {
      revision = await schemaRevision(db)
      serverVersion = (await db.query<{ v: string }>("select current_setting('server_version') as v")).rows[0]?.v ?? 'unknown'
      dump = await db.dumpDataDir('gzip')
    } finally {
      await db.close()
    }
    const dbSha = await encryptTo(config.age, recipients, join(work, DB_FILE), [Buffer.from(await dump.arrayBuffer())])
    log(`database dumped and encrypted (${revision.migrations} migrations)`)

    let archive = { file: 'none', sha: 'none', count: 'none' }
    let archiveFiles: number | null = null
    if (existsSync(config.archiveDir)) {
      archiveFiles = countFiles(config.archiveDir)
      const sha = await encryptTo(config.age, recipients, join(work, ARCHIVE_FILE), packDirectory(config.archiveDir))
      archive = { file: ARCHIVE_FILE, sha, count: String(archiveFiles) }
      log(`archive directory encrypted (${archiveFiles} files)`)
    }

    const manifest = [
      `format=${LOCAL_FORMAT}`,
      `set=${name}`,
      `created_utc=${created}`,
      `db.file=${DB_FILE}`,
      `db.plaintext_sha256=${dbSha}`,
      'db.format=pglite-datadir-tgz',
      `db.server_version=${serverVersion}`,
      `db.pglite_version=${pgliteVersion()}`,
      `schema.migrations_applied=${revision.migrations}`,
      `schema.last_migration_hash=${revision.lastHash}`,
      `archives.file=${archive.file}`,
      `archives.plaintext_sha256=${archive.sha}`,
      `archives.file_count=${archive.count}`,
      `app.key_versions=${config.appKeyVersions}`,
      `backup.key_version=${config.keyVersion}`,
      `backup.age_recipients=${recipients.join(' ')}`,
      `backup.age_version=${ageVer}`,
      '',
    ].join('\n')
    writeFileSync(join(work, 'manifest.txt'), manifest, { mode: 0o600 })

    const files = readdirSync(work).filter(f => f.endsWith('.age')).sort().concat('manifest.txt')
    const sums = files.map(f => `${sha256(readFileSync(join(work, f)))}  ${f}\n`).join('')
    writeFileSync(join(work, 'SHA256SUMS'), sums, { mode: 0o600 })
    for (const f of [...files, 'SHA256SUMS']) chmodSync(join(work, f), 0o400)
    renameSync(work, final)
    published = true
    log(`published ${final}`)

    const pruned = prune(root, config.label, config.retention)
    for (const p of pruned) log(`pruned ${p}`)
    return { name, dir: final, pruned, archiveFiles }
  } finally {
    if (!published && existsSync(work)) {
      // Only ciphertext was written; an unfinished set is never published.
      for (const f of readdirSync(work)) chmodSync(join(work, f), 0o600)
      rmSync(work, { recursive: true, force: true })
    }
    unlock()
  }
}

/** Sets of this label, oldest first. Only exact set names that hold a SHA256SUMS count. */
export function listSets(root: string, label?: string): string[] {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter(e => e.isDirectory() && SET_NAME.test(e.name) && (!label || e.name.startsWith(`${label}-`) && /^-\d{8}T\d{6}Z$/.test(e.name.slice(label.length))))
    .filter(e => existsSync(join(root, e.name, 'SHA256SUMS')))
    .map(e => e.name)
    .sort()
}

function prune(root: string, label: string, retention: number): string[] {
  const sets = listSets(root, label)
  const excess = sets.slice(0, Math.max(0, sets.length - retention))
  for (const name of excess) {
    const dir = join(root, name)
    for (const f of readdirSync(dir)) chmodSync(join(dir, f), 0o600)
    rmSync(dir, { recursive: true, force: true })
  }
  return excess
}

export interface Verified {
  evidence: Record<string, string>
  dump: Buffer
  archive: TarEntry[] | null
}

/**
 * Checks one set without touching the instance: SHA256SUMS, decryption with the private key, the plaintext hashes
 * against the manifest, the database opened in memory with the schema revision of the manifest, the archive's file
 * count. Nothing decrypted is written to disk.
 */
export async function verifyLocalSet(config: LocalConfig, name: string | undefined): Promise<Verified> {
  if (!config.identityFile) throw new BackupError('set AGE_IDENTITY_FILE to the age private key file (watchfloor-backup.key)', 2)
  if (!existsSync(config.identityFile)) throw new BackupError(`identity file not found: ${config.identityFile}`, 2)
  ageVersion(config.age)
  // A path or a name with a trailing slash (shell completion) is taken as the set's name.
  const setName = name ? basename(name.replace(/[\\/]+$/, '')) : listSets(config.backupRoot).at(-1)
  if (!setName) throw new BackupError(`no backup sets in ${config.backupRoot}`, 2)
  if (!SET_NAME.test(setName)) throw new BackupError(`not a set name: ${setName}`, 2)
  const dir = join(config.backupRoot, setName)
  if (!existsSync(join(dir, 'SHA256SUMS'))) throw new BackupError(`no set ${setName} in ${config.backupRoot}`, 2)

  const listed = new Map<string, string>()
  for (const line of readFileSync(join(dir, 'SHA256SUMS'), 'utf8').split('\n').filter(Boolean)) {
    const match = /^([0-9a-f]{64}) [ *]([A-Za-z0-9._-]+)$/.exec(line)
    if (!match) throw new BackupError('SHA256SUMS is malformed')
    listed.set(match[2]!, match[1]!)
  }
  for (const [file, hash] of listed) {
    if (!existsSync(join(dir, file)) || sha256(readFileSync(join(dir, file))) !== hash) throw new BackupError(`checksum mismatch: ${file}`)
  }
  if (!listed.has('manifest.txt')) throw new BackupError('SHA256SUMS does not cover manifest.txt')

  const manifest = new Map(readFileSync(join(dir, 'manifest.txt'), 'utf8').split('\n').filter(l => l.includes('='))
    .map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)] as const))
  const m = (key: string) => {
    const value = manifest.get(key)
    if (!value) throw new BackupError(`manifest lacks ${key}`)
    return value
  }
  if (m('format') !== LOCAL_FORMAT) {
    throw new BackupError(`${setName} is not a pnpm local set (format ${m('format')}); a Compose set is tested with deploy/backup/restore-test.sh`)
  }
  if (!listed.has(m('db.file'))) throw new BackupError('SHA256SUMS does not cover the database file')

  const dump = await decrypt(config.age, config.identityFile, join(dir, m('db.file')))
  if (sha256(dump) !== m('db.plaintext_sha256')) throw new BackupError('decrypted database hash differs from the manifest')
  const db = open('memory://', new Blob([new Uint8Array(dump)]))
  let revision, tables
  try {
    revision = await schemaRevision(db)
    tables = await tableCount(db)
  } finally {
    await db.close()
  }
  if (String(revision.migrations) !== m('schema.migrations_applied')) throw new BackupError(`migration count ${revision.migrations} differs from the manifest`)
  if (revision.lastHash !== m('schema.last_migration_hash')) throw new BackupError('last migration hash differs from the manifest')
  if (revision.migrations > 0 && tables === 0) throw new BackupError('no tables restored')

  let archive: TarEntry[] | null = null
  let archives = 'none'
  if (m('archives.file') !== 'none') {
    if (!listed.has(m('archives.file'))) throw new BackupError('SHA256SUMS does not cover the archive file')
    const tar = await decrypt(config.age, config.identityFile, join(dir, m('archives.file')))
    if (sha256(tar) !== m('archives.plaintext_sha256')) throw new BackupError('decrypted archive hash differs from the manifest')
    archive = unpack(tar)
    const count = archive.filter(e => e.type === 'file').length
    if (String(count) !== m('archives.file_count')) throw new BackupError(`archive holds ${count} files, manifest says ${m('archives.file_count')}`)
    archives = `passed (${count} files)`
  }
  const runningPglite = pgliteVersion()
  return {
    dump,
    archive,
    evidence: {
      set: setName,
      set_created_utc: m('created_utc'),
      checksums: 'passed',
      decryption: 'passed',
      backup_key_version: m('backup.key_version'),
      db_plaintext_sha256: 'passed',
      db_open: `passed (PGlite ${runningPglite}${runningPglite === manifest.get('db.pglite_version') ? '' : `; the set was taken with ${manifest.get('db.pglite_version')}`})`,
      schema_migrations: String(revision.migrations),
      schema_last_hash: revision.lastHash,
      public_tables: String(tables),
      archives,
      app_key_versions: m('app.key_versions'),
    },
  }
}

const isEmptyDir = (dir: string) => !existsSync(dir) || readdirSync(dir).length === 0

/**
 * Restores a verified set into the configured (empty) data directories. Refuses to overwrite anything: move the
 * current `data/local/pglite` and `data/local/archive` aside first.
 */
export async function restoreLocal(config: LocalConfig, name: string, log: (line: string) => void = () => {}) {
  if (!name) throw new BackupError('name the set to restore (pnpm restore <set>); `pnpm restore-test` checks the newest', 2)
  const unlock = lock(config.localDir)
  try {
    for (const dir of [config.pgliteDir, config.archiveDir]) {
      if (!isEmptyDir(dir)) throw new BackupError(`${dir} is not empty; move it aside first (nothing was changed)`)
    }
    const verified = await verifyLocalSet(config, name)
    log('set verified')
    mkdirSync(config.pgliteDir, { recursive: true })
    const db = open(config.pgliteDir, new Blob([new Uint8Array(verified.dump)]))
    try {
      await schemaRevision(db)
    } finally {
      await db.close()
    }
    log(`database restored into ${config.pgliteDir}`)
    if (verified.archive) {
      extract(verified.archive, config.archiveDir)
      log(`archive restored into ${config.archiveDir} (${verified.archive.filter(e => e.type === 'file').length} files)`)
    }
    return verified.evidence
  } finally {
    unlock()
  }
}
