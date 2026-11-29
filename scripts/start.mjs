#!/usr/bin/env node
// One-command starts for a fresh clone (docs/quickstart.md). No Docker needed; the database is PGlite.
//
//   pnpm demo    The synthetic demo dataset in the dev server, on http://localhost:3000.
//                Own storage (data/demo), so it never mixes with anything else.
//   pnpm local   Your own data: the production build in single-user local mode (AUTH_MODE=local),
//                bound to 127.0.0.1, empty database in data/local. Builds the app first if needed.
//
// Environment variables you set yourself win (PORT, HOST, WATCHFLOOR_ORIGINS, WATCHFLOOR_BASE_CURRENCY,
// WATCHFLOOR_TIMEZONE, ...), except the auth mode and demo flag that define each command.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const mode = process.argv[2]
// pnpm is a .cmd shim on Windows, which only a shell can start. Node itself is started directly.
const shell = process.platform === 'win32'

function run(command, args, env) {
  const child = spawn(command, args, { cwd: root, env, stdio: 'inherit', shell: shell && command === 'pnpm' })
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
  child.on('exit', (code, signal) => process.exit(signal ? 1 : code ?? 1))
}

/** The archive key for a local instance: WATCHFLOOR_MASTER_KEY if set, else one generated once into a file. */
function localKey(file) {
  if (process.env.WATCHFLOOR_MASTER_KEY?.trim()) return process.env.WATCHFLOOR_MASTER_KEY
  if (!existsSync(file)) {
    writeFileSync(file, `v1:${randomBytes(32).toString('base64')}\n`, { mode: 0o600, flag: 'wx' })
    try { chmodSync(file, 0o600) } catch { /* not supported on every filesystem */ }
    console.log(`Generated the archive key ${file}. Keep a copy with your backups: without it the archived`)
    console.log('original files cannot be read (imported rows in the database are unaffected).')
  }
  return readFileSync(file, 'utf8').trim()
}

if (mode === 'demo') {
  const dir = process.env.WATCHFLOOR_DEMO_DIR || join(root, 'data', 'demo')
  mkdirSync(dir, { recursive: true })
  console.log(`Watchfloor demo (synthetic data) on http://localhost:${process.env.PORT || 3000} once the dev server is up.`)
  run('pnpm', ['--filter', '@watchfloor/web', 'dev'], {
    ...process.env,
    AUTH_MODE: 'dev',
    WATCHFLOOR_DEMO: '1',
    WATCHFLOOR_PGLITE_DIR: join(dir, 'pglite'),
  })
} else if (mode === 'local') {
  const dir = process.env.WATCHFLOOR_LOCAL_DIR || join(root, 'data', 'local')
  mkdirSync(dir, { recursive: true })
  // `pnpm backup` / `pnpm restore` hold this while they have the database open (PGlite allows one process).
  const lock = join(dir, 'backup.lock')
  if (existsSync(lock)) {
    const pid = Number.parseInt(readFileSync(lock, 'utf8'), 10)
    let alive = false
    try { process.kill(pid, 0); alive = true } catch (error) { alive = error.code === 'EPERM' }
    if (Number.isInteger(pid) && pid > 0 && alive) {
      console.error(`A backup or restore is running (process ${pid}); start pnpm local when it has finished.`)
      process.exit(1)
    }
  }
  const server = join(root, 'apps', 'web', '.output', 'server', 'index.mjs')
  if (!existsSync(server) || process.argv.includes('--build')) {
    console.log('Building the app (once; run `pnpm build` again after updating) ...')
    const build = spawnSync('pnpm', ['build'], { cwd: root, stdio: 'inherit', shell })
    if (build.status !== 0) process.exit(build.status ?? 1)
  }
  const port = process.env.PORT || '3000'
  const host = process.env.HOST || '127.0.0.1'
  const origins = process.env.WATCHFLOOR_ORIGINS || `http://localhost:${port},http://127.0.0.1:${port}`
  console.log(`Watchfloor (your data in ${dir}) on ${origins.split(',')[0]}`)
  run(process.execPath, [server], {
    ...process.env,
    NODE_ENV: 'production',
    HOST: host,
    PORT: port,
    AUTH_MODE: 'local',
    WATCHFLOOR_DEMO: '0',
    WATCHFLOOR_ORIGINS: origins,
    WATCHFLOOR_PGLITE_DIR: process.env.WATCHFLOOR_PGLITE_DIR || join(dir, 'pglite'),
    WATCHFLOOR_ARCHIVE_DIR: process.env.WATCHFLOOR_ARCHIVE_DIR || join(dir, 'archive'),
    WATCHFLOOR_MIGRATIONS_DIR: process.env.WATCHFLOOR_MIGRATIONS_DIR || join(root, 'packages', 'db', 'migrations'),
    WATCHFLOOR_MASTER_KEY: localKey(join(dir, 'master.key')),
  })
} else {
  console.error('Usage: node scripts/start.mjs demo|local [--build]   (pnpm demo, pnpm local)')
  process.exit(2)
}
