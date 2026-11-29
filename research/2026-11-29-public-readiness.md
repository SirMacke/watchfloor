# Public readiness audit (2026-11-29)

Question: what blocks or slows a stranger from cloning Watchfloor, running it and filling it with their own
accounts in under 15 minutes, and what must happen before the repository goes public? Branch
`feat/public-onboarding` implements the non-visual fixes; this file lists what was found, what changed, and
what is left.

## Owner decisions

| # | Decision | Recommendation |
|---|---|---|
| D1 | **Licence.** AGPL-3.0 was decided in D-0006 and declared in `package.json`, but no `LICENSE` file existed. This branch adds the standard AGPL-3.0 text. | Keep AGPL-3.0. No copyright header per file is needed |
| D2 | **Git history before going public.** Content is clean (gitleaks finds nothing in any commit; no personal data in any file version found by the scans below). The exposure is metadata: 56 of 59 commits carry the owner's personal e-mail address as author and committer (not the GitHub noreply address); the 3 merge commits use the noreply address with the owner's full name. Options: (a) publish as is; (b) rewrite author and committer to the noreply address (`git filter-repo --mailmap`) in a fresh clone and publish that as the public repository (SHAs change; no force-push to the existing remote); (c) squash to one initial commit. | (b): it keeps the history and the decision trail while removing the address. Also turn on GitHub's "Keep my email addresses private" and "Block command line pushes that expose my email" |
| D3 | **Owner-instance narrative in tracked docs.** `STATUS.md` describes the owner's live instance (deployed on a home server behind Access, which kinds of exports were collected in a login session, the homelab deploy script, owner actions such as authorising a mail connector for marketplace sale e-mails and creating a bookkeeping-system API key). `AGENTS.md` names the private repo's local path and the owner's model/provider budget preferences. `00-PLAN.md`, `02-DECISIONS.md` and `design/concept.md` quote owner feedback. None of it is a secret, but together it says which institutions and tools one identifiable person uses. | Before publishing, move the owner-instance sections of `STATUS.md` (Deployed, Real data, Owner actions) and the local path in `AGENTS.md` to `watchfloor-private`; keep the plan, decision log and design history (they explain the product) |
| D4 | **Repository description, topics, home.** | Description: "Self-hosted control room for your personal wealth: monthly net-worth history across banks, brokers, crypto, P2P loans, companies and physical assets." Topics: `self-hosted`, `personal-finance`, `net-worth`, `wealth-management`, `portfolio-tracker`, `nuxt`, `postgresql`, `docker-compose`, `sie4`, `sweden`. Keep it under the current account unless an organisation is planned (the README clone URL and the image label in `deploy/build-image.sh` name the current owner/repo) |
| D5 | **Public demo instance.** Possible with `WATCHFLOOR_DEMO=1`, but every visitor could change the data (no read-only mode) and the demo clock is pinned to 2026-11-27. | Not now. The README screenshots and `pnpm demo` cover it. Revisit once a read-only demo mode with a periodic reset exists |
| D6 | **Local mode has no sign-in.** The new `AUTH_MODE=local` trusts whoever reaches the port, relying on loopback binding, a VPN/SSH tunnel or an authenticating reverse proxy. The 2026-11-26 architecture research recommended a real local-auth mode (sessions, one-time owner bootstrap, OIDC or passkeys) as the second production mode. | Accept local mode as the documented non-Cloudflare path now (recorded as D-0024); keep a built-in passkey/OIDC login on the backlog for users who expose the app without a proxy |
| D7 | **GitHub settings.** `SECURITY.md` points to GitHub's private vulnerability reporting, which must be switched on. | Enable private vulnerability reporting and Dependabot security updates; protect `main` (require CI) |
| D8 | **Stale branches.** Remote: `ci-check/deploy-hardening`, `feat/importers-p2p-broker-revolut`, `ui/logo-favicon`, `ui/ownership-own-names` (the last three are merged). | Delete the merged ones and the CI check branch before publishing |
| D9 | **Name check.** D-0013 left a trademark register check open before logo work; the logo is now live. | Run the EUIPO/PRV/USPTO search for "Watchfloor" before the repository is public |
| D10 | **When to publish.** The plan puts the public release at M6; `STATUS.md` says private until then. | Publish after D2, D3, D7 and D8; the onboarding in this branch is enough for early adopters |

## Method

- Read `AGENTS.md`, `STATUS.md`, `00-PLAN.md`, `02-DECISIONS.md`, every README, the Compose stack, CI, the
  request gate, the database bootstrap and the import write path.
- Followed a new user's path in code: install → start → empty database → first holder, account, value,
  import → FX → close. Ran it for real with the new `pnpm local` (`apps/web/test/local-smoke.mjs`).
- Searched tracked files for owner names, handles, local paths, private hosts, homelab and personal
  references; listed every e-mail address in the full history (`git log --all -p`).
- **gitleaks 8.21.2** (the version CI pins; release binary verified against its published SHA-256):
  - `gitleaks detect --source . --log-opts=--all --config .gitleaks.toml`: 56 commits scanned (the 3 merge
    commits add no content), **no leaks**.
  - The same with only the built-in rules: **no leaks**.
  - `--no-git` over the working tree: 19 hits, all in ignored, untracked paths (`node_modules/` package
    READMEs and test keys, the generated `apps/web/.nuxt/`, the vitest cache). None in tracked files.

## Findings

### Blockers (fixed on this branch)

| Finding | Fix |
|---|---|
| **Cloudflare was mandatory in production.** Compose fixed `AUTH_MODE=cloudflare`, required both `CF_ACCESS_*` values and an external tunnel network at `docker compose` time, and the only other mode (`dev`) is loopback-only and refused by a production build. Someone without Cloudflare could not run a real instance at all | New `AUTH_MODE=local` (explicit opt-in, single user, production allowed): requires `WATCHFLOOR_ORIGINS`, serves only those hosts (DNS-rebinding defence), keeps the Origin check on changes; fails closed (503) without origins. Compose takes `AUTH_MODE` from `.env` (default still `cloudflare`), the `CF_ACCESS_*` values are optional at Compose level (the app still denies everything if they are missing in cloudflare mode), the tunnel network has a default name, and `deploy/compose.local.yml` publishes `127.0.0.1:3000` in local mode on a network of its own |
| **No path for own data without Docker.** `pnpm dev` is dev-only and seeds the demo into `.pglite/`, the same directory a user would put real data in; a production build needs a master key and archive directory the user must invent | `pnpm local`: builds once, runs the production server in local mode on `127.0.0.1:3000` with an empty PGlite database, archive and generated key in `data/local/` (ignored) |
| **No one-command demo** | `pnpm demo`: the demo persona in the dev server on its own storage (`data/demo/`), so it never mixes with real data |
| **No `LICENSE` file** (D-0006 decided AGPL-3.0) | Added (D1) |
| **README out of date** ("Status: research and planning"), developer-only, no screenshots, no quickstart | Rewritten: what it does, synthetic screenshots from `design/app-screenshots/`, a three-command quickstart, documentation map, status, development |

### Slowdowns (fixed on this branch)

| Finding | Fix |
|---|---|
| Three secrets to generate by hand, and an env file shaped around Cloudflare | `deploy/init-env.sh [--local]` writes `.env` from the example with generated passwords and archive key, never overwrites, mode 600 |
| `WATCHFLOOR_BASE_CURRENCY` and `WATCHFLOOR_TIMEZONE` were not passed by Compose (only `TZ`), so a non-SEK instance needed an edited Compose file; `WATCHFLOOR_DEMO`, `WATCHFLOOR_SCHEDULER`, `WATCHFLOOR_FX_REFRESH_AT` were undocumented outside package READMEs | Passed through with the old defaults; `.env.example` and `docs/configuration.md` list every variable |
| A misconfigured instance answered 503 to everything with no hint | One `[access] ...` log line at startup naming the missing setting (`configProblem`, tested) |
| No user docs (`docs/` was planned in §4 but did not exist); importer knowledge lived in a technical package README | `docs/`: quickstart, self-hosting (local port, any reverse proxy, Cloudflare as optional hardening), configuration reference, security notes, one guide per import format, contributor guide for importers with a compiled example; `SECURITY.md`, `CONTRIBUTING.md` |
| `deploy/README.md` said the app serves the demo dataset and that running without Cloudflare is unsupported; its configuration table was split by a stray paragraph | Updated |

### First-run experience (empty database)

What a new user sees, checked in code and with `smoke:local`:

1. The Overview shows a ghost chart, net worth 0, and two actions: **Add account**, **Import**
   (`design/app-screenshots/overview-empty-1440.png`). Accounts, Cash flow, Planning and Data show empty states
   with the same actions.
2. **Add account** lets the user create the holder inline (person or company), so no separate setup step is
   needed. Works end to end through the API in `smoke:local`.
3. **Add value** (a balance per month) and **Import** (named formats, generic CSV, SIE4) follow.

Gaps left for the UI (not changed here: `.vue` files are reserved for the design agent):

- The import page says "Avanza, SaveLend, Wise, PayPal and eToro are recognised"; Montrose, Kameo,
  FundingPartner and Revolut are recognised too (already noted in `STATUS.md`).
- The SIE4 import needs an existing *person* as owner, but the form does not offer to create one. A user who
  starts with company books must first add any account to create themselves.
- FX backfill and Kraken price imports have no button (API only; documented with `curl` in the quickstart
  and the Kraken guide). The daily scheduler backfills FX from the earliest evidence on its first run in
  production, so an instance left running overnight catches up by itself.
- There is no settings page: base currency and timezone are environment variables and must be set before the
  first close (documented).

### Demo mode

- `WATCHFLOOR_DEMO` defaults to on outside production and seeds only an empty database. A production instance
  starts empty unless `WATCHFLOOR_DEMO=1`.
- Plan §8 wants the demo on isolated storage. `pnpm demo` now uses `data/demo/`; `pnpm dev` still seeds
  `.pglite/` when empty (developer convenience, documented in the README).
- The demo pins "now" to 2026-11-27 so the dataset's open month stays consistent.
- Seed checks already in CI: demo seed twice on Postgres 17 (second run inserts nothing), month-end checker
  (`packages/db/src/demo/verify.ts`), the production smoke renders every page on the demo.

### Owner-specific content

| Where | What | Action |
|---|---|---|
| Git metadata | Personal e-mail as author/committer on 56 commits | D2 |
| `STATUS.md`, `AGENTS.md` | Owner instance status and actions, private repo local path, delegation preferences | D3 |
| `00-PLAN.md`, `02-DECISIONS.md`, `design/concept.md` | Owner feedback and preferences as design history; subdomain names (no domain) in D-0013 | Keep (D3) |
| `design/*.html`, `design/src/base.js` | Planning inputs commented "owner's planning figure" (monthly spend 30 000, dividend 150 000) in the synthetic mockups | Owner to confirm these are invented; if so, reword the comment to "demo persona" |
| `deploy/build-image.sh`, README clone URL | The canonical repository URL | Correct for the public repo (D4) |
| Defaults | SEK, `Europe/Stockholm`, Riksbank first | Product choice (D-0014: Swedish-first features on a neutral core); now configurable through Compose and documented |
| Scripts | No script in this repository assumes the owner's machine; the owner's deploy script lives in the homelab repo | None |

### Smaller findings and follow-ups (not done)

- `apps/web/test/production-smoke.mjs` "local Host does not bypass the token" sets `Host` through `fetch`,
  which silently replaces it, so that check does not test what it says. The new `local-smoke.mjs` uses
  `node:http` for this reason; the same helper would fix the old check.
- `packages/importers/test/named/run.test.ts` detects only the first five formats' fixtures; Montrose,
  Kameo, FundingPartner and Revolut detection is covered only in their own tests.
- `docs/importers/montrose.md` gives no exact menu path (not confirmed); the other paths were last checked in
  late 2026.
- No issue or pull-request templates; optional.
- Node: `.node-version` pins 22.22.1, `engines` allows 22.13+, and Nuxt warns below 22.21; consider raising
  `engines` to `>=22.21`.

## Verification on this branch

- `pnpm -r typecheck`, `pnpm test`, `pnpm --filter @watchfloor/web test`, `pnpm build`: see the pull request.
- `pnpm --filter @watchfloor/web smoke:local` on Windows: 14 checks pass (empty instance, no demo data,
  foreign Host refused, Origin required, first holder, account and value, key and database in the data
  folder).
- `deploy/init-env.sh` run in a scratch copy: both modes, refuses to overwrite.
- Not run locally (no Docker on the workstation): the Compose stack and `compose.local.yml`. CI's
  "Container stack" job now brings the overlay up and checks loopback-only publishing, the network, host and
  origin checks.
