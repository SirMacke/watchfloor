// `pnpm backup` / `pnpm restore-test` / `pnpm restore` for a pnpm local instance (src/backup). Needs the age CLI;
// without it the end-to-end cases are skipped, unless WATCHFLOOR_REQUIRE_AGE=1 (CI) makes that a failure.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { backupLocal, BackupError, listSets, localConfig, restoreLocal, verifyLocalSet } from '../src/backup/local'
import { countFiles, extract, packDirectory, unpack } from '../src/backup/tar'

const hasAge = !spawnSync('age', ['--version']).error && !spawnSync('age-keygen', ['--version']).error
if (!hasAge && process.env.WATCHFLOOR_REQUIRE_AGE === '1') throw new Error('age and age-keygen are required (WATCHFLOOR_REQUIRE_AGE=1)')

// Generated per run: no key-shaped literal in the repository.
const masterKey = randomBytes(32).toString('base64')
const temp = mkdtempSync(join(tmpdir(), 'wf-local-backup-'))
afterAll(() => {
  // Sets are read-only on purpose; make them removable.
  const writable = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) writable(p)
      else chmodSync(p, 0o600)
    }
  }
  writable(temp)
  rmSync(temp, { recursive: true, force: true })
})

describe('tar', () => {
  it('round-trips a directory, including names longer than 100 bytes', () => {
    const src = join(temp, 'tar-src')
    const deep = join(src, 'a'.repeat(60), 'b'.repeat(60))
    mkdirSync(deep, { recursive: true })
    writeFileSync(join(src, 'top.csv'), 'synthetic,1\n')
    writeFileSync(join(deep, 'c'.repeat(40) + '.wfa'), Buffer.from([0, 1, 2, 255]))
    writeFileSync(join(src, 'empty'), '')
    const entries = unpack(Buffer.concat([...packDirectory(src)]))
    expect(entries.filter(e => e.type === 'file')).toHaveLength(3)
    expect(countFiles(src)).toBe(3)
    expect(entries[0]).toMatchObject({ name: './', type: 'directory' })
    const out = join(temp, 'tar-out')
    extract(entries, out)
    expect(readFileSync(join(out, 'top.csv'), 'utf8')).toBe('synthetic,1\n')
    expect([...readFileSync(join(out, 'a'.repeat(60), 'b'.repeat(60), 'c'.repeat(40) + '.wfa'))]).toEqual([0, 1, 2, 255])
    expect(readFileSync(join(out, 'empty')).length).toBe(0)
  })

  it('refuses entries that escape the target and corrupt headers', () => {
    expect(() => extract([{ name: '../evil', type: 'file', size: 1, data: Buffer.from('x') }], join(temp, 'tar-evil'))).toThrow(/escapes/)
    const src = join(temp, 'tar-corrupt')
    mkdirSync(src)
    writeFileSync(join(src, 'f'), 'x')
    const bytes = Buffer.concat([...packDirectory(src)])
    bytes[600] = bytes[600]! ^ 0xff
    expect(() => unpack(bytes)).toThrow(/checksum/)
  })
})

describe('localConfig', () => {
  it('uses pnpm local\'s folders and reads the recipients file, also as UTF-16 from Windows PowerShell', () => {
    const recipient = 'age1' + 'q'.repeat(58)
    const file = join(temp, 'recipients-utf16.txt')
    writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`# backup key\r\n${recipient}\r\n`, 'utf16le')]))
    const config = localConfig(temp, { AGE_RECIPIENTS_FILE: file })
    expect(config.recipients).toEqual([recipient])
    expect(config.pgliteDir).toBe(join(temp, 'data', 'local', 'pglite'))
    expect(config.archiveDir).toBe(join(temp, 'data', 'local', 'archive'))
    expect(config.backupRoot).toBe(join(temp, 'data', 'backups'))
    expect(localConfig(temp, { AGE_RECIPIENTS: `${recipient}  ${recipient}`, AGE_RECIPIENTS_FILE: file }).recipients).toHaveLength(2)
  })
})

describe.skipIf(!hasAge)('pnpm local backups', () => {
  const local = join(temp, 'local')
  const backups = join(temp, 'backups')
  const keyFile = join(temp, 'backup.key')
  let env: Record<string, string>

  beforeAll(async () => {
    mkdirSync(local, { recursive: true })
    // PGlite directly, as pnpm local uses it (createClient would pick the CI job's Postgres server via PGHOST).
    const pglite = new PGlite(join(local, 'pglite'), { extensions: { btree_gist } })
    await migrate(drizzle(pglite), { migrationsFolder: fileURLToPath(new URL('../migrations/', import.meta.url)) })
    await pglite.close()
    mkdirSync(join(local, 'archive', 'ab'), { recursive: true })
    writeFileSync(join(local, 'archive', 'ab', 'synthetic-a.wfa'), 'synthetic archive payload a')
    writeFileSync(join(local, 'archive', 'synthetic-b.wfa'), 'synthetic archive payload b')
    writeFileSync(join(local, 'master.key'), `v1:${masterKey}\n`)
    expect(spawnSync('age-keygen', ['-o', keyFile]).status).toBe(0)
    const recipient = spawnSync('age-keygen', ['-y', keyFile], { encoding: 'utf8' }).stdout.trim()
    env = { WATCHFLOOR_LOCAL_DIR: local, BACKUP_ROOT: backups, AGE_RECIPIENTS: recipient, AGE_IDENTITY_FILE: keyFile, BACKUP_RETENTION: '1' }
  })

  it('writes an encrypted set, verifies it, and keeps the newest BACKUP_RETENTION sets', async () => {
    const config = localConfig(temp, env)
    const first = await backupLocal(config)
    await new Promise(done => setTimeout(done, 1100))
    const second = await backupLocal(config)
    expect(second.pruned).toEqual([first.name])
    expect(listSets(backups)).toEqual([second.name])
    expect(readdirSync(second.dir).sort()).toEqual(['SHA256SUMS', 'archives.tar.age', 'db.pglite.tgz.age', 'manifest.txt'])
    expect(readdirSync(backups).filter(n => n.includes('incomplete'))).toEqual([])
    for (const f of readdirSync(second.dir)) {
      expect(readFileSync(join(second.dir, f), 'latin1')).not.toContain('synthetic archive payload')
    }
    const manifest = readFileSync(join(second.dir, 'manifest.txt'), 'utf8')
    expect(manifest).toContain('format=watchfloor-local-backup/1')
    expect(manifest).toContain('archives.file_count=2')
    expect(manifest).toContain('app.key_versions=v1')
    expect(manifest).not.toContain(masterKey)
    expect(existsSync(join(local, 'backup.lock'))).toBe(false)
    expect(existsSync(join(local, 'pglite', 'postmaster.pid'))).toBe(false)

    const { evidence } = await verifyLocalSet(config, undefined)
    expect(evidence).toMatchObject({ set: second.name, checksums: 'passed', archives: 'passed (2 files)' })
    expect(Number(evidence.schema_migrations)).toBeGreaterThan(0)
    expect(Number(evidence.public_tables)).toBeGreaterThan(0)
  })

  it('restores into an empty data folder and refuses a non-empty one', async () => {
    const [set] = listSets(backups)
    const target = join(temp, 'restored')
    const config = localConfig(temp, { ...env, WATCHFLOOR_LOCAL_DIR: target })
    await restoreLocal(config, set!)
    expect(readFileSync(join(target, 'archive', 'ab', 'synthetic-a.wfa'), 'utf8')).toBe('synthetic archive payload a')
    const db = new PGlite(join(target, 'pglite'), { extensions: { btree_gist } })
    const { rows } = await db.query<{ n: number }>("select count(*)::int as n from pg_tables where schemaname = 'public'")
    await db.close()
    expect(rows[0]!.n).toBeGreaterThan(0)
    await expect(restoreLocal(config, set!)).rejects.toThrow(/not empty/)
  })

  it('fails the restore test of a tampered set', async () => {
    const [set] = listSets(backups)
    const copy = 'local-20000101T000000Z'
    cpSync(join(backups, set!), join(backups, copy), { recursive: true })
    chmodSync(join(backups, copy, 'db.pglite.tgz.age'), 0o600)
    appendFileSync(join(backups, copy, 'db.pglite.tgz.age'), 'x')
    await expect(verifyLocalSet(localConfig(temp, env), copy)).rejects.toThrow(/checksum mismatch/)
  })

  it('never writes an unencrypted copy: refuses without age, without a key, and while the app runs', async () => {
    const before = readdirSync(backups).sort()
    await expect(backupLocal(localConfig(temp, { ...env, AGE_BIN: join(temp, 'no-such-age') }))).rejects.toThrow(/age is not installed/)
    await expect(backupLocal(localConfig(temp, { ...env, AGE_RECIPIENTS: '', AGE_RECIPIENTS_FILE: join(temp, 'none.txt') })))
      .rejects.toThrow(/no age public key/)
    await expect(backupLocal(localConfig(temp, { ...env, AGE_RECIPIENTS: 'age1notakey' }))).rejects.toBeInstanceOf(BackupError)
    const running = new PGlite(join(local, 'pglite'), { extensions: { btree_gist } })
    await running.query('select 1')
    try {
      await expect(backupLocal(localConfig(temp, env))).rejects.toThrow(/is open/)
    } finally {
      await running.close()
    }
    expect(readdirSync(backups).sort()).toEqual(before)
    expect(existsSync(join(local, 'backup.lock'))).toBe(false)
  })
})
