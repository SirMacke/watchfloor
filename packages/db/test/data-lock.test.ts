// One process per PGlite directory (src/data-lock.mjs). The other copies are real processes, because the lock is
// the operating system's.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { restoreLocal, localConfig } from '../src/backup/local'
import { createClient } from '../src/client'
import { DataFolderInUse, lockDataFolder } from '../src/data-lock.mjs'

const temp = mkdtempSync(join(tmpdir(), 'wf-data-lock-'))
const children: ChildProcess[] = []
afterEach(() => { for (const c of children.splice(0)) c.kill('SIGKILL') })
afterAll(() => rmSync(temp, { recursive: true, force: true }))
let n = 0
const folder = () => join(temp, `data-${++n}`, 'pglite')

const module = new URL('../src/data-lock.mjs', import.meta.url).href
const script = `
  const { lockDataFolder } = await import(process.argv[1])
  try { lockDataFolder(process.argv[2], 'another copy'); process.stdout.write('held\\n'); setInterval(() => {}, 1000) }
  catch (error) { process.stdout.write(error.name + '\\n'); process.exit(1) }`
/** Another process that takes the lock and keeps it; resolves to what it says. */
async function other(dir: string) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, module, dir], { stdio: ['ignore', 'pipe', 'inherit'] })
  children.push(child)
  const exited = new Promise<void>(done => child.once('exit', () => done()))
  const says = await new Promise<string>(done => child.stdout!.once('data', (d: Buffer) => done(d.toString().trim())))
  return { child, says, exited }
}

describe('the lock on a data folder', () => {
  it('refuses a second process and names the first; a killed process leaves nothing to clean up', async () => {
    const dir = folder()
    const { child, says, exited } = await other(dir)
    expect(says).toBe('held')
    expect(() => lockDataFolder(dir, 'this test')).toThrow(DataFolderInUse)
    expect(() => lockDataFolder(dir)).toThrow(new RegExp(`process ${child.pid} \\(another copy, since `))
    child.kill('SIGKILL')
    await exited
    expect(existsSync(`${dir}.lock`)).toBe(true)
    lockDataFolder(dir, 'this test')()
  })

  it('does not take a live process number for a running copy', () => {
    const dir = folder()
    mkdirSync(dir, { recursive: true })
    // What a crash leaves behind, with the number since given to some other process (here: this one's parent).
    writeFileSync(`${dir}.lock`, '')
    writeFileSync(`${dir}.owner`, `process ${process.ppid} (Watchfloor on port 3000)\n`)
    lockDataFolder(dir, 'this test')()
  })

  it('lets exactly one of several simultaneous starts through', async () => {
    const dir = folder()
    const all = await Promise.all(Array.from({ length: 6 }, () => other(dir)))
    expect(all.map(o => o.says).sort()).toEqual([...Array(5).fill('DataFolderInUse'), 'held'])
    const winner = all.find(o => o.says === 'held')!
    expect(readFileSync(`${dir}.owner`, 'utf8')).toContain(`process ${winner.child.pid} `)
  })

  it('is released by its holder only, once', async () => {
    const dir = folder()
    const release = lockDataFolder(dir, 'first')
    expect(() => lockDataFolder(dir, 'second')).toThrow(DataFolderInUse)
    release()
    const { says } = await other(dir)
    expect(says).toBe('held')
    release()
    expect(() => lockDataFolder(dir, 'third')).toThrow(DataFolderInUse)
  })

  it.skipIf(process.platform === 'win32')('is the same lock through a link to the folder', () => {
    const dir = folder()
    const release = lockDataFolder(dir, 'first')
    symlinkSync(dir, join(temp, 'link'))
    expect(() => lockDataFolder(join(temp, 'link'), 'second')).toThrow(DataFolderInUse)
    release()
  })

  it('warns and goes on where the drive refuses every lock', () => {
    // SQLite reports that (ENOLCK) with the same code as a lock somebody else has.
    class NoLocks {
      exec(sql: string) {
        if (sql.startsWith('BEGIN')) throw Object.assign(new Error('database is locked'), { errcode: 5 })
      }
      close() {}
    }
    const builtin = vi.spyOn(process, 'getBuiltinModule').mockReturnValue({ DatabaseSync: NoLocks } as never)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      lockDataFolder(folder(), 'this test')()
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/could not lock/))
    } finally {
      builtin.mockRestore()
      warn.mockRestore()
    }
  })

  it('warns and goes on where no lock can be made', () => {
    const dir = folder()
    mkdirSync(`${dir}.lock`, { recursive: true })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      lockDataFolder(dir, 'this test')()
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/could not lock/))
    } finally {
      warn.mockRestore()
    }
  })
})

// With a Postgres server configured (the database job in CI) createClient does not use PGlite.
describe.skipIf(Boolean(process.env.DATABASE_URL || process.env.PGHOST))('createClient', () => {
  it('opens a directory once at a time, and again after close', async () => {
    const dir = folder()
    const first = createClient({ dataDir: dir })
    await first.migrate()
    expect(() => createClient({ dataDir: dir })).toThrow(DataFolderInUse)
    await first.close()
    const second = createClient({ dataDir: dir })
    await second.migrate()
    await second.close()
  })
})

describe('pnpm restore', () => {
  it('refuses while the app has the data folder', async () => {
    const localDir = join(temp, 'restore')
    const { says } = await other(join(localDir, 'pglite'))
    expect(says).toBe('held')
    await expect(restoreLocal(localConfig(temp, { WATCHFLOOR_LOCAL_DIR: localDir }), 'local-20000101T000000Z'))
      .rejects.toThrow(/already in use by process \d+ \(another copy/)
  })
})
