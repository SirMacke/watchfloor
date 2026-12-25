// `pnpm local` never starts a build of other code than there is now (scripts/start.mjs, scripts/build-stamp.mjs): an
// older build runs the newer migrations on the data and then fails to save. The real scripts run in a made-up
// repository, with a stand-in for pnpm whose "build" is a server that says which code it was made from.
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const repo = join(import.meta.dirname, '../../..')
const root = mkdtempSync(join(tmpdir(), 'wf-stale-build-'))
const migration = 'packages/db/migrations/0000_first.sql'
const put = (file: string, text: string) => {
  mkdirSync(dirname(join(root, file)), { recursive: true })
  writeFileSync(join(root, file), text)
}
const env = { ...process.env, PORT: '0', HOST: '127.0.0.1', PATH: `${join(root, 'bin')}${delimiter}${process.env.PATH}` }
for (const name of ['WATCHFLOOR_LOCAL_DIR', 'WATCHFLOOR_PGLITE_DIR', 'WATCHFLOOR_MASTER_KEY']) delete (env as Record<string, unknown>)[name]
const run = (script: string, ...args: string[]) => {
  const result = spawnSync(process.execPath, [join(root, 'scripts', script), ...args], { env, encoding: 'utf8' })
  return { status: result.status, out: result.stdout + result.stderr }
}
const local = (...args: string[]) => run('start.mjs', 'local', ...args)

describe.skipIf(process.platform === 'win32')('pnpm local after an update', () => {
  beforeAll(() => {
    cpSync(join(repo, 'scripts'), join(root, 'scripts'), { recursive: true })
    mkdirSync(join(root, 'packages/db/src'), { recursive: true })
    cpSync(join(repo, 'packages/db/src/data-lock.mjs'), join(root, 'packages/db/src/data-lock.mjs'))
    put(migration, 'one')
    put('apps/web/app/app.vue', 'one')
    put('apps/web/test/some.test.ts', 'one')
    put('bin/pnpm', `#!/bin/sh
[ -f "${root}/broken" ] && exit 1
mkdir -p "${root}/apps/web/.output/server"
echo "console.log('serving', '$(cat "${root}/${migration}")')" > "${root}/apps/web/.output/server/index.mjs"
echo "stand-in build"
`)
    chmodSync(join(root, 'bin/pnpm'), 0o755)
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('builds once, and again when the code has changed', () => {
    expect(local().out).toMatch(/Building the app;[^]*stand-in build[^]*serving one/)
    const again = local()
    expect(again.out).toContain('serving one')
    expect(again.out).not.toContain('stand-in build')

    put(migration, 'two')
    expect(local().out).toMatch(/built from other code[^]*stand-in build[^]*serving two/)
    put('packages/db/migrations/0001_second.sql', 'three')
    expect(local().out).toContain('stand-in build')
    // Tests are not part of the build; --build always builds.
    put('apps/web/test/some.test.ts', 'two')
    expect(local().out).not.toContain('stand-in build')
    expect(local('--build').out).toContain('stand-in build')
  })

  it('builds again when other dependencies are installed', () => {
    put('node_modules/.pnpm/lock.yaml', 'one')
    expect(local().out).toContain('stand-in build')
    expect(local().out).not.toContain('stand-in build')
    put('node_modules/.pnpm/lock.yaml', 'two')
    expect(local().out).toMatch(/built from other code[^]*stand-in build/)
  })

  it('takes a build of pnpm build as it is, and one without a stamp as old', () => {
    expect(run('build.mjs').status).toBe(0)
    expect(local().out).not.toContain('stand-in build')
    rmSync(join(root, 'apps/web/.output/watchfloor-code.txt'))
    expect(local().out).toMatch(/built from other code[^]*stand-in build/)
  })

  it('does not start the old build when the new one fails', () => {
    put(migration, 'four')
    put('broken', '')
    for (let i = 0; i < 2; i++) {
      const failed = local()
      expect(failed.status).toBe(1)
      expect(failed.out).toMatch(/The build failed[^]*pnpm install/)
      expect(failed.out).not.toContain('serving')
    }
    rmSync(join(root, 'broken'))
    expect(local().out).toContain('serving four')
    expect(existsSync(join(root, 'data/local/master.key'))).toBe(true)
  })
})
