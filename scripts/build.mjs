#!/usr/bin/env node
// pnpm build: the production build of the web app, with a stamp of the code it was made from (build-stamp.mjs).
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { clearStamp, codeHash, writeStamp } from './build-stamp.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// Taken before the build: a file that changes meanwhile makes the build stale, not wrongly current.
const hash = codeHash(root)
clearStamp(root)
const build = spawnSync('pnpm', ['--filter', '@watchfloor/web', 'build'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
if (build.status !== 0) process.exit(build.status ?? 1)
writeStamp(root, hash)
