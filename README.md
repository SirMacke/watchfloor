# Watchfloor

A self-hosted control room for your personal wealth: every bank, broker, crypto wallet, P2P loan, company you
own and physical asset you hold, on one screen, with monthly history going back years and planning on top.
Your data stays on your own machine.

![Overview with synthetic history, change per class over 1 month, 12 months and 5 years, milestones, the forecast after "Today" and the allocation](design/app-screenshots/overview-1440.png)

<sub>All screenshots show the built-in synthetic demo persona.</sub>

## What it does

- **Monthly net worth you can trust.** Each month closes into a figure with full provenance: every number
  traces to a statement, an import or a value you entered. Missing data shows as *unknown*, never as zero, and
  a correction creates a new revision instead of rewriting history.
- **The whole balance sheet.** Cash, brokerage (holdings and trades), companies you own (valued from their
  books, month by month), P2P loan books, physical assets and crypto, across currencies; liabilities
  subtracted once.
- **Imports, not logins.** Read the exports you download yourself: a generic CSV mapper for any bank, SIE4 for
  Swedish bookkeeping, and named importers for Avanza, Montrose, SaveLend, Kameo, FundingPartner, Wise, PayPal,
  Revolut and eToro. Previews before anything is stored; re-importing is a no-op.
- **Cash flow and planning.** Income, spending and savings rate from imported movements; runway, goals and a
  projection with a scenario range; milestones and spending tags on the chart.
- **Built to be run by you.** Docker Compose or a single `pnpm` command, Postgres or embedded PGlite,
  encrypted archive of the original files, fail-closed access checks, and encrypted backups that work out of
  the box: a nightly backup service in Compose or `pnpm backup`, with a tested restore.

| Accounts | Cash flow | Planning |
|---|---|---|
| ![Accounts list](design/app-screenshots/accounts-1440.png) | ![Cash flow](design/app-screenshots/cashflow-1440.png) | ![Planning](design/app-screenshots/planning-1440.png) |
| **Broker account** | **Data** | **Phone** |
| ![A broker account page with holdings and ISK tax](design/app-screenshots/account-broker-1440.png) | ![Data: the month to close, missing values and import](design/app-screenshots/data-1440.png) | ![Overview at phone width](design/app-screenshots/overview-390.png) |

## Quickstart

Requirements: Node 22.13+ and pnpm 10 (`corepack enable`). No Docker needed to try it.

```sh
git clone https://github.com/SirMacke/watchfloor.git && cd watchfloor
pnpm install --frozen-lockfile
pnpm demo      # synthetic demo on http://localhost:3000
pnpm local     # your own, empty instance on http://localhost:3000 (data in ./data/local)
```

A new instance starts empty and asks for a first account or import:

![An empty instance: a three-step getting-started guide over a ghost chart](design/app-screenshots/overview-empty-1440.png)

Full walkthrough, from install to a first import and a closed month: [docs/quickstart.md](docs/quickstart.md).

## Documentation

| | |
|---|---|
| [Quickstart](docs/quickstart.md) | Demo, a local instance, first accounts and first import |
| [Self-hosting](docs/self-hosting.md) | Docker Compose on a server: local port, behind your reverse proxy, or Cloudflare Tunnel + Access |
| [Configuration](docs/configuration.md) | Every environment variable, auth modes |
| [Importer guides](docs/importers/README.md) | Which file to download from each provider, options, quirks |
| [Security](docs/security.md) | What the app protects, what it leaves to you, backups |
| [Adding an importer](docs/contributing-importers.md) | The parser contract and a worked example |
| [Operations](deploy/README.md) | Stack guarantees, backups and restore tests, prebuilt images |

## Status

Pre-1.0, in active development, and running on its author's own data. The data model, imports, monthly close, company books and the main
pages are in place; API connectors (PSD2 banks, exchanges) and a separate worker are next. Expect schema
migrations between versions (they run automatically) and take a backup before updating. Roadmap:
[`00-PLAN.md`](00-PLAN.md); current state: [`STATUS.md`](STATUS.md); decisions: [`02-DECISIONS.md`](02-DECISIONS.md).

Swedish specifics (SIE4, ISK/KF, Riksbank rates) sit on a country-neutral core; the UI is English.

## Development

```sh
pnpm install --frozen-lockfile
AUTH_MODE=dev pnpm dev          # dev server on http://127.0.0.1:3000 (PowerShell: $env:AUTH_MODE='dev'; pnpm dev)
```

`AUTH_MODE=dev` admits loopback clients only and is refused by a production build. `pnpm dev` uses
`.pglite/` and seeds the demo into it when empty; use `pnpm local` for real data.

| Command | What it does |
|---|---|
| `pnpm test` | Unit tests for the workspace packages (PGlite, no services needed) |
| `pnpm --filter @watchfloor/web test` | Web tests: request gate, write path, imports, jobs |
| `pnpm typecheck` | Typecheck every package |
| `pnpm build` | Production build of the web app (`apps/web/.output`) |
| `pnpm --filter @watchfloor/web smoke` | Built server in Cloudflare mode: unauthenticated requests rejected, every page renders under the CSP |
| `pnpm --filter @watchfloor/web smoke:local` | `pnpm local` on an empty database: host and origin checks, first holder, account and value |
| `node apps/web/test/touch-check.mjs` | With `pnpm demo` running: control and field sizes on touch, overlap from 320 to 1440 px, charts and drill-down by touch |

| Path | Contents |
|---|---|
| `apps/web` | Nuxt 4 app: UI in `app/`, API routes and request gate in `server/` ([contract](apps/web/server/README.md)) |
| `packages/domain` | Pure valuation engine: month-end resolution, closes, waterfall, projections |
| `packages/db` | Drizzle schema, migrations, repository, synthetic demo dataset |
| `packages/importers` | File importers ([contract](packages/importers/README.md)) |
| `packages/market` | FX rates (Riksbank, ECB) and crypto prices |
| `deploy` | Dockerfile, Compose stack, backups |
| `design` | Design system and mockups (synthetic data) |

Contributions: [CONTRIBUTING.md](CONTRIBUTING.md). The repository is public-safe by rule: synthetic data only,
and CI scans the full history with gitleaks.

## License

[AGPL-3.0](LICENSE). You can run, change and self-host it freely; if you offer a modified version as a
service to others, you must share its source with them.
