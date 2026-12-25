// Which code a build was made from. `pnpm build` writes a stamp into the build when it is done; `pnpm local`
// compares it with the code that is there now, so that an update is never served by the build from before it.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const PACKAGES = ['db', 'domain', 'importers', 'market']
/** Everything the build reads, without the tests (deploy/Dockerfile.dockerignore lists the repository's part for the image). */
const INPUTS = [
  // What is installed, which is not what the lockfile says between a pull and `pnpm install`.
  'node_modules/.pnpm/lock.yaml',
  'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', 'docs/importers',
  ...['app', 'public', 'server', 'shared', 'nuxt.config.ts', 'package.json', 'tsconfig.json'].map(p => `apps/web/${p}`),
  ...PACKAGES.flatMap(p => ['src', 'migrations', 'package.json'].map(f => `packages/${p}/${f}`)),
]
const stampFile = root => join(root, 'apps', 'web', '.output', 'watchfloor-code.txt')

function* files(root, path) {
  const entries = readdirSync(join(root, path), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
  for (const entry of entries) {
    const inner = `${path}/${entry.name}`
    if (entry.isDirectory()) yield* files(root, inner)
    else if (entry.isFile() && entry.name !== '.DS_Store') yield inner
  }
}

/** A hash over the names and contents of the files the build is made from. Not the commit: a copy may not be a clone. */
export function codeHash(root) {
  const hash = createHash('sha256')
  for (const input of INPUTS) {
    const path = join(root, input)
    if (!existsSync(path)) continue
    for (const file of /\.[a-z]+$/.test(input) ? [input] : files(root, input)) {
      const content = readFileSync(join(root, file))
      hash.update(`${file}\0${content.length}\0`).update(content)
    }
  }
  return hash.digest('hex')
}

export function clearStamp(root) {
  rmSync(stampFile(root), { force: true })
}
export function writeStamp(root, hash) {
  writeFileSync(stampFile(root), `${hash}\n`)
}
/** `current`, `stale` (other code, or a build without a stamp) or `missing`. */
export function buildState(root) {
  if (!existsSync(join(root, 'apps', 'web', '.output', 'server', 'index.mjs'))) return 'missing'
  const stamp = existsSync(stampFile(root)) ? readFileSync(stampFile(root), 'utf8').trim() : ''
  return stamp === codeHash(root) ? 'current' : 'stale'
}
