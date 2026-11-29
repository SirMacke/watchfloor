// Backups of a `pnpm local` instance (docs/quickstart.md, "Back up"). Run from the repository root:
//
//   pnpm backup                         encrypted set of data/local into data/backups (stop the app first)
//   pnpm restore-test [<set>]           verify a set (default: the newest) without touching data/local
//   pnpm restore <set>                  restore a set into an empty data/local
//
// Environment: AGE_RECIPIENTS or data/age-recipients.txt (public keys, for pnpm backup), AGE_IDENTITY_FILE (the
// private key, for restore-test and restore), BACKUP_ROOT, BACKUP_RETENTION (14), BACKUP_LABEL (local),
// BACKUP_KEY_VERSION (v1), AGE_BIN, and the WATCHFLOOR_LOCAL_DIR / _PGLITE_DIR / _ARCHIVE_DIR that pnpm local reads.
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { backupLocal, BackupError, localConfig, restoreLocal, verifyLocalSet } from './local'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const [command, setName] = process.argv.slice(2)
const config = localConfig(root)

async function main() {
  if (command === 'backup') {
    const say = (line: string) => console.log(`backup: ${line}`)
    const result = await backupLocal(config, say)
    say(`done: ${result.name}. Copy ${config.backupRoot} to another disk or device.`)
    say('Keep the age private key and data/local/master.key apart from the copies (a password manager).')
  } else if (command === 'restore-test') {
    const { evidence } = await verifyLocalSet(config, setName)
    for (const [key, value] of Object.entries(evidence)) console.log(`${key}=${value}`)
    console.log(`restore-test: PASSED (${evidence.set})`)
  } else if (command === 'restore') {
    const say = (line: string) => console.log(`restore: ${line}`)
    const evidence = await restoreLocal(config, setName ?? '', say)
    const key = join(config.localDir, 'master.key')
    if (evidence.archives !== 'none' && !process.env.WATCHFLOOR_MASTER_KEY && !existsSync(key)) {
      say(`put your archive key back at ${key} (or set WATCHFLOOR_MASTER_KEY) BEFORE starting pnpm local:`)
      say('without it, pnpm local generates a new key and the restored original files cannot be read.')
    }
    say(`done: ${evidence.set}. Start the app with pnpm local.`)
  } else {
    console.error('usage: pnpm backup | pnpm restore-test [<set>] | pnpm restore <set>')
    process.exit(2)
  }
}

main().catch((error: unknown) => {
  if (error instanceof BackupError) {
    console.error(`${command}: ${error.message}`)
    process.exit(error.exitCode)
  }
  console.error(error)
  process.exit(1)
})
