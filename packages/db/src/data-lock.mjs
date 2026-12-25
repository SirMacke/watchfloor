/**
 * One process per PGlite data directory. PGlite has no lock of its own: two processes that open the same directory
 * overwrite each other's changes without an error. Everything that opens one on disk takes this lock first: the app
 * (`createClient`), `pnpm backup` and `pnpm restore`. `scripts/start.mjs` asks for it before it starts anything,
 * which is why this file is plain JavaScript.
 *
 * The lock is one the operating system holds on `<directory>.lock`, through Node's own SQLite (Node has no file
 * locks). It ends with the process that took it, however that ends, so there is no stale lock to clean up, no
 * process number to misread, and removing a leftover is never needed. The file stays; deleting it while the app runs
 * lets a second copy in.
 * `<directory>.owner` says who took the lock last; it is only read for the message when the lock is held.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** How long to wait for a lock: a copy that is closing, or `start.mjs` having a look. */
const WAIT_MS = 1500
const SQLITE_BUSY = 5
/** An open connection is the lock, so it must not be garbage collected. */
const held = new Set()

export class DataFolderInUse extends Error {
  constructor(directory, owner) {
    super(`The data in ${directory} is already in use by ${owner}. Two copies on the same data would lose changes: `
      + 'stop that one first (Ctrl+C in its terminal), or wait until it has finished.')
    this.name = 'DataFolderInUse'
  }
}

function sqlite() {
  // Node 22 and 24 call the module experimental on stderr; that is no use to somebody starting the app.
  const { emitWarning } = process
  process.emitWarning = () => {}
  try {
    return process.getBuiltinModule('node:sqlite')
  } finally {
    process.emitWarning = emitWarning
  }
}

function ownerOf(directory) {
  try {
    return readFileSync(`${directory}.owner`, 'utf8').trim() || 'another process'
  } catch {
    return 'another process'
  }
}

/**
 * SQLite also says "busy" when the drive refuses every lock (NFS without a lock service). A new file that no other
 * process knows cannot be in use, so when that one is "busy" too, it is the drive.
 */
function driveRefusesLocks(DatabaseSync, directory) {
  const file = `${directory}.lock-test-${randomUUID()}`
  let connection
  try {
    connection = new DatabaseSync(file)
    connection.exec('BEGIN IMMEDIATE')
    return false
  } catch (error) {
    return error.errcode === SQLITE_BUSY
  } finally {
    connection?.close()
    rmSync(file, { force: true })
  }
}

/**
 * Takes the lock on a PGlite data directory and returns the function that releases it. Throws `DataFolderInUse`
 * when another process (or this one) has it. Without a `holder` it leaves no name behind, for a short look.
 * Where no lock can be made (a folder that is not writable, a network drive without locks) it warns and goes on,
 * so that an instance that ran there before still starts.
 */
export function lockDataFolder(dataDir, holder) {
  mkdirSync(resolve(dataDir), { recursive: true })
  // The real path, so that a link to the same directory meets the same lock.
  const directory = realpathSync(resolve(dataDir))
  let DatabaseSync, connection
  try {
    DatabaseSync = sqlite().DatabaseSync
    connection = new DatabaseSync(`${directory}.lock`)
    connection.exec(`PRAGMA busy_timeout = ${WAIT_MS}`)
    connection.exec('BEGIN IMMEDIATE')
  } catch (error) {
    connection?.close()
    if (error.errcode === SQLITE_BUSY && !driveRefusesLocks(DatabaseSync, directory)) {
      throw new DataFolderInUse(directory, ownerOf(directory))
    }
    console.warn(`[watchfloor] could not lock ${directory} (${error.message}). Make sure only one copy of Watchfloor uses it.`)
    return () => {}
  }
  held.add(connection)
  if (holder) {
    try {
      writeFileSync(`${directory}.owner`, `process ${process.pid} (${holder}, since ${new Date().toLocaleString('sv-SE')})\n`, { mode: 0o600 })
    } catch { /* only the name in the message is lost */ }
  }
  return () => {
    if (held.delete(connection)) connection.close()
  }
}
