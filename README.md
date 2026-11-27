# Watchfloor

A self-hosted control room for your personal wealth: every bank, broker, crypto
wallet, P2P loan, company you own and physical asset you hold, on one big
screen, with monthly history going back years and planning on top.

**Status:** research and planning. See [`STATUS.md`](STATUS.md). Agents and
contributors: start with [`AGENTS.md`](AGENTS.md).

## Development

Requirements: Node 22 (see `.node-version`) and pnpm 10. No Docker is needed
locally; tests use an in-process Postgres (PGlite).

```sh
pnpm install --frozen-lockfile
AUTH_MODE=dev pnpm dev          # http://127.0.0.1:3000 with the synthetic demo persona
```

`AUTH_MODE=dev` skips sign-in for loopback clients only and is refused by a
production build. Without it every request is denied (fail closed). In
PowerShell: `$env:AUTH_MODE = 'dev'; pnpm dev`.

| Command | What it does |
|---|---|
| `pnpm test` | Unit tests for the workspace packages |
| `pnpm --filter @watchfloor/web test` | Web tests: request gate and fixture consistency |
| `pnpm typecheck` | Typecheck every package |
| `pnpm build` | Production build of the web app (`apps/web/.output`) |
| `pnpm --filter @watchfloor/web smoke` | Starts the built server in Cloudflare mode with a synthetic key set and checks that unauthenticated requests are rejected and every page renders |
| `pnpm --filter @watchfloor/web screenshots` | Captures the pages at 1440×900 into `apps/web/test/screenshots/` (set `BASE_URL` to the running app) |

Layout:

| Path | Contents |
|---|---|
| `apps/web` | Nuxt 4 app: UI in `app/`, API routes and request gate in `server/` ([contract](apps/web/server/README.md)), shared types in `shared/` |
| `packages/domain` | Pure valuation engine |
| `packages/db` | Schema, migrations, demo seed |
| `packages/importers` | File importers |
| `deploy` | Dockerfile, Compose stack and the [self-hosting guide](deploy/README.md) |
| `design/rev5` | Approved design mockups the UI is ported from |

The repository is public-safe by rule: synthetic data only, and CI scans every
commit with gitleaks (`.gitleaks.toml`). See [`AGENTS.md`](AGENTS.md).
