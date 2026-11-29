/**
 * Minimal POSIX ustar writer and reader for the local backup (`pnpm backup`). Only what the archive directory
 * holds: directories and regular files. The output is a standard tar, readable by `tar -tf` and `tar -xf`, and
 * the entry names match `tar -C <dir> -cf - .` (`./`, `./aa/`, `./aa/<file>`), as in the Compose backup.
 *
 * Node has no tar of its own, and an external `tar` is not reliable on Windows (Git Bash's GNU tar reads `C:` as a
 * remote host), so the few lines are kept here.
 */
import { lstatSync, mkdirSync, openSync, readdirSync, readFileSync, closeSync, writeSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

const BLOCK = 512

export interface TarEntry { name: string, type: 'file' | 'directory', size: number, data?: Buffer }

function octal(value: number, width: number) {
  return value.toString(8).padStart(width - 1, '0') + '\0'
}

/** Splits a name into ustar's prefix (155 bytes) and name (100 bytes) fields. */
function splitName(name: string): [string, string] {
  if (Buffer.byteLength(name) <= 100) return ['', name]
  for (let i = name.indexOf('/'); i > 0; i = name.indexOf('/', i + 1)) {
    const prefix = name.slice(0, i), rest = name.slice(i + 1)
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(rest) <= 100 && rest) return [prefix, rest]
  }
  throw new Error(`path too long for a tar entry: ${name}`)
}

function header(entry: { name: string, type: 'file' | 'directory', size: number, mtime: number }): Buffer {
  const block = Buffer.alloc(BLOCK)
  const [prefix, name] = splitName(entry.name)
  block.write(name, 0, 100, 'utf8')
  block.write(octal(entry.type === 'directory' ? 0o755 : 0o644, 8), 100, 'ascii')
  block.write(octal(0, 8), 108, 'ascii')
  block.write(octal(0, 8), 116, 'ascii')
  block.write(octal(entry.size, 12), 124, 'ascii')
  block.write(octal(Math.max(0, Math.floor(entry.mtime)), 12), 136, 'ascii')
  block.write('        ', 148, 'ascii')
  block.write(entry.type === 'directory' ? '5' : '0', 156, 'ascii')
  block.write('ustar\0', 257, 'ascii')
  block.write('00', 263, 'ascii')
  block.write(prefix, 345, 155, 'utf8')
  let sum = 0
  for (const byte of block) sum += byte
  block.write(octal(sum, 7) + ' ', 148, 'ascii')
  return block
}

const padding = (size: number) => Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK)

/**
 * The tar stream of `dir`, one entry at a time (files are read one by one, never all at once). Entries are
 * sorted, so the same directory gives the same stream. Anything that is not a directory or a regular file
 * (a symlink, a socket) is refused rather than silently left out.
 */
export function* packDirectory(dir: string): Generator<Buffer> {
  const root = resolve(dir)
  function* walk(relative: string): Generator<Buffer> {
    const names = readdirSync(join(root, relative)).sort()
    for (const name of names) {
      const path = relative ? `${relative}/${name}` : name
      const full = join(root, path)
      const stat = lstatSync(full)
      const mtime = stat.mtimeMs / 1000
      if (stat.isDirectory()) {
        yield header({ name: `./${path}/`, type: 'directory', size: 0, mtime })
        yield* walk(path)
      } else if (stat.isFile()) {
        const data = readFileSync(full)
        yield header({ name: `./${path}`, type: 'file', size: data.length, mtime })
        yield data
        yield padding(data.length)
      } else {
        throw new Error(`not a regular file or directory, refusing to back it up: ${full}`)
      }
    }
  }
  yield header({ name: './', type: 'directory', size: 0, mtime: lstatSync(root).mtimeMs / 1000 })
  yield* walk('')
  yield Buffer.alloc(BLOCK * 2)
}

/** Number of regular files below `dir`, as `find <dir> -type f | wc -l` counts them. */
export function countFiles(dir: string): number {
  let count = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) count += countFiles(join(dir, entry.name))
    else if (entry.isFile()) count++
  }
  return count
}

function field(block: Buffer, start: number, length: number) {
  const raw = block.subarray(start, start + length)
  const end = raw.indexOf(0)
  return raw.subarray(0, end < 0 ? length : end).toString('utf8')
}

/** Parses a tar stream held in memory. Accepts directories and regular files only; checks each header's checksum. */
export function unpack(buffer: Buffer): TarEntry[] {
  const entries: TarEntry[] = []
  let offset = 0
  while (offset + BLOCK <= buffer.length) {
    const block = buffer.subarray(offset, offset + BLOCK)
    if (block.every(b => b === 0)) break
    let sum = 0
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : block[i]!
    if (Number.parseInt(field(block, 148, 8).trim(), 8) !== sum) throw new Error(`tar header checksum mismatch at byte ${offset}`)
    const prefix = field(block, 345, 155)
    const name = prefix ? `${prefix}/${field(block, 0, 100)}` : field(block, 0, 100)
    const size = Number.parseInt(field(block, 124, 12).trim() || '0', 8)
    const flag = String.fromCharCode(block[156]!)
    offset += BLOCK
    if (flag === '5') entries.push({ name, type: 'directory', size: 0 })
    else if (flag === '0' || flag === '\0') {
      if (offset + size > buffer.length) throw new Error(`tar entry ${name} is truncated`)
      entries.push({ name, type: 'file', size, data: buffer.subarray(offset, offset + size) })
    } else throw new Error(`unsupported tar entry type ${JSON.stringify(flag)} for ${name}`)
    offset += size + ((BLOCK - (size % BLOCK)) % BLOCK)
  }
  return entries
}

/** Writes unpacked entries below `dir`, refusing any name that would land outside it. */
export function extract(entries: TarEntry[], dir: string) {
  const root = resolve(dir)
  mkdirSync(root, { recursive: true })
  for (const entry of entries) {
    const target = resolve(root, entry.name)
    if (target !== root && !target.startsWith(root + sep)) throw new Error(`tar entry escapes the target: ${entry.name}`)
    if (entry.type === 'directory') {
      mkdirSync(target, { recursive: true })
      continue
    }
    mkdirSync(dirname(target), { recursive: true })
    const fd = openSync(target, 'wx', 0o600)
    try {
      writeSync(fd, entry.data ?? Buffer.alloc(0))
    } finally {
      closeSync(fd)
    }
  }
}
