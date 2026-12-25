#!/usr/bin/env node
// One-command starts for a fresh clone (docs/quickstart.md). No Docker needed; the database is PGlite.
//
//   pnpm demo    The synthetic demo dataset in the dev server, on http://localhost:3000.
//                Own storage (data/demo), so it never mixes with anything else.
//   pnpm local   Your own data: the production build in single-user local mode (AUTH_MODE=local),
//                bound to 127.0.0.1, empty database in data/local. Builds the app first when there is no build
//                or the code has changed since.
//
// Environment variables you set yourself win (PORT, HOST, WATCHFLOOR_ORIGINS, WATCHFLOOR_BASE_CURRENCY,
// WATCHFLOOR_TIMEZONE, ...), except the auth mode and demo flag that define each command.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DataFolderInUse, lockDataFolder } from '../packages/db/src/data-lock.mjs'
import { buildState } from './build-stamp.mjs'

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

/** Says so before a build or a start when another process has the data open. The server takes the lock itself. */
function refuseIfInUse(pglite) {
  try {
    lockDataFolder(pglite)()
  } catch (error) {
    if (!(error instanceof DataFolderInUse)) throw error
    console.error(error.message)
    process.exit(1)
  }
}

/** Before the server opens the database, which it does before it listens. */
async function refuseIfPortTaken(port, host) {
  const error = await new Promise((done) => {
    const probe = createServer().once('error', done).listen({ port, host }, () => probe.close(() => done()))
  })
  if (!error) return
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${port} is already in use, perhaps by another Watchfloor. Stop that one, or set PORT to a free port.`
    : `Cannot listen on ${host}:${port} (${error.message}).`)
  process.exit(1)
}

if (mode === 'demo') {
  const dir = process.env.WATCHFLOOR_DEMO_DIR || join(root, 'data', 'demo')
  mkdirSync(dir, { recursive: true })
  refuseIfInUse(join(dir, 'pglite'))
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
  const pglite = process.env.WATCHFLOOR_PGLITE_DIR || join(dir, 'pglite')
  // The lock is newer than the app: a version from before it does not take it, but does leave this file while it runs.
  if (existsSync(join(pglite, 'postmaster.pid')) && !existsSync(`${resolve(pglite)}.lock`)) {
    console.warn('This data was not closed cleanly last time. If an older copy of Watchfloor may still be running on it,')
    console.warn('stop this one now (Ctrl+C) and then the other: two copies on the same data lose changes.')
  }
  refuseIfInUse(pglite)
  const port = process.env.PORT || '3000'
  const host = process.env.HOST || '127.0.0.1'
  // Before a build, which would replace the files of a copy that runs from here on another data folder.
  await refuseIfPortTaken(port, host)
  const server = join(root, 'apps', 'web', '.output', 'server', 'index.mjs')
  // An older build would run the newer migrations on this data and then fail to save, so it is never started.
  const state = buildState(root)
  if (state !== 'current' || process.argv.includes('--build')) {
    console.log(state === 'stale'
      ? 'The app was built from other code than there is now (an update?). Building it again; this takes a minute or two ...'
      : 'Building the app; this takes a minute or two ...')
    const build = spawnSync(process.execPath, [join(root, 'scripts', 'build.mjs')], { cwd: root, stdio: 'inherit' })
    if (build.status !== 0) {
      console.error('The build failed, so the app was not started and your data was not touched. After an update, run')
      console.error('`pnpm install` and start again.')
      process.exit(build.status ?? 1)
    }
  }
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
    WATCHFLOOR_PGLITE_DIR: pglite,
    WATCHFLOOR_ARCHIVE_DIR: process.env.WATCHFLOOR_ARCHIVE_DIR || join(dir, 'archive'),
    WATCHFLOOR_MIGRATIONS_DIR: process.env.WATCHFLOOR_MIGRATIONS_DIR || join(root, 'packages', 'db', 'migrations'),
    WATCHFLOOR_MASTER_KEY: localKey(join(dir, 'master.key')),
  })
} else {
  console.error('Usage: node scripts/start.mjs demo|local [--build]   (pnpm demo, pnpm local)')
  process.exit(2)
}
