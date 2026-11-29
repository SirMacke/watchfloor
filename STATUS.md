# Status

**Phase:** BUILD started 2026-11-27 (design approved, D-0022). Previous phase line kept below for history.

**Previous phase:** Plan v3 ready for owner sign-off (2026-11-26). Plan v2 approved
(D-0004); v3 adds the cash-flow layer, company statements, drill-downs,
projections and life milestones (`00-PLAN.md` §15) and design revision 2
(`design/`). No code yet. M0 starts after the decisions below.

## Done

- Agent rules (`AGENTS.md`), decision log (`02-DECISIONS.md`, D-0001 to D-0012).
- Private companion repo `watchfloor-private` (local only): data inventory,
  backfill/connector map, company-books instance notes.
- Research (`research/`): prior art, data sources, architecture and security,
  planning domain, plan review, naming, company books, cash flow and
  projections.
- Design revision 2: calmer Overview with projection and milestones; account,
  company, cash-flow and planning mockups (`design/`, sources in `design/src/`,
  build with `node design/build.mjs`).
- `00-PLAN.md` v3.

Repos (both private until M6): `github.com/SirMacke/watchfloor`,
`github.com/SirMacke/watchfloor-private`.

Decided since: name Watchfloor (D-0013), English only (D-0014), wealth-first
with cash-flow layer (D-0015), own-company money rules (D-0016), darker/calmer
design picked from variants (D-0017), merge of B and C (D-0018),
milestones plus spending tags with cost on the chart (D-0019).

## Build (2026-11-27)

Round 1 done and committed: `packages/domain` (engine, 40 tests),
`packages/db` (schema, migrations, demo seed, 9 tests), `packages/importers`
(CSV mapper, SIE4, 72 tests), `apps/web` (Nuxt app on rev5, fixture-backed
API, Access JWT gate, 26 tests), CI with gitleaks, `deploy/`. TypeScript is
pinned to 5.9 workspace-wide (vue-tsc does not support TS 7).

Round 2 done and committed (72cfd79): GET routes on DB + engine (fixtures
removed), write path (accounts, manual values, CSV/SIE import wizard, monthly
close + corrections, tags, milestones), named importers (Avanza, SaveLend,
Wise, PayPal, eToro) and `packages/market` (Riksbank/ECB FX, Kraken prices),
deploy hardening (migrator role, backups + restore drill, CI image build),
homelab draft on local branch `watchfloor-stack`. 217 tests pass.

Round 3 done and committed (f645d23): named-format imports (Avanza,
SaveLend, Wise, PayPal, eToro xlsx) with remembered account mapping, encrypted
raw archive (WATCHFLOOR_MASTER_KEY), FX/price jobs, reconstruction; UI polish
(server-side planning, empty state, entry screens, + menu, smaller KPIs);
PG* credentials (GitGuardian false positive removed), CI db tests on Postgres 17,
image artifact on main, company-account link, closes include assets and
companies; policy version watchfloor-2. 244 tests pass. App screenshots in
`design/app-screenshots/`.

## Deployed (M1.5 done, 2026-11-27)

The owner's instance runs on the home server behind Cloudflare Access (owner
only) at commit fcd5ae6. Exposure checks passed (unauthenticated and forged
tokens rejected, readiness loopback-only), nightly encrypted backups,
snapshots and off-site replication are scheduled, and a restore test passed.
Instance details: the owner's homelab repo and `watchfloor-private/deploy/`.

## Real data (M2), in progress (2026-11-28)

- Owner instance has accounts, company books (SIE4), bank/broker/P2P imports
  and statement anchors loaded; no months closed yet. Fixes found during the
  backfill shipped (Rocket Loader, eToro xlsx, SIE prior-year, company totals,
  ownership UI); logo and favicon live. Deploys use the owner's
  `deploy-from-ci.sh` (homelab repo).
- Crypto: on-chain monthly history rebuilt from public data for all known
  wallets (private repo). Exchange history (Binance, Bybit) and the remaining
  bank/broker/P2P exports come from a login session with the owner
  (private collection playbook).
- Owner login session done (2026-11-29): exports collected for every personal
  bank, broker, P2P and exchange source (private backfill log). Exchange exports
  with a preparation delay are downloaded in a follow-up session.
- Named importers added for Montrose (broker transactions, multi-account,
  positions), Kameo (P2P, sub-ledgers, Latin-1 tolerant), FundingPartner (P2P
  xlsx per currency) and Revolut (statement per currency); P2P files give daily
  account totals (cash + loans at cost) when the history is complete. Merged
  (#4) and deployed 2026-11-29; a complete history may dip up to one currency
  unit below zero (per-payment rounding).
- Owner instance (2026-11-29): collected exports loaded. Statement PDFs and
  value series went in as month-end values through the value API (a private,
  re-runnable script); named imports through the wizard; wallet history as
  month-end token holdings (components mode, holdings with SEK price, so no
  separate wallet importer was needed).
- Next: follow-up export downloads with a preparation delay; owner review;
  first month closes. The wizard's "recognised" text and archive labels now
  come from the importer registry (see "UI audit" below).

Known gaps: SaveLend "Forward flow" rows import as other; Avanza AF account
has no CSV rows; "Parts" value entry is plain; detail-page heroes don't
auto-shrink; worker process and PSD2/API connectors are M4.

## Public onboarding (2026-11-29, branch `feat/public-onboarding`, draft PR)

- Audit: `research/2026-11-29-public-readiness.md` (gitleaks over the full history: clean; owner decisions
  D1–D10 at the top, mainly history e-mail metadata and owner-instance text in this file).
- Built: `AUTH_MODE=local` (D-0024), `pnpm demo` and `pnpm local` (no Docker), `deploy/compose.local.yml`
  and `deploy/init-env.sh`, Compose passes base currency and timezone, startup log for a misconfigured
  gate, `LICENSE` (AGPL-3.0), README rewrite, `docs/` (quickstart, self-hosting, configuration, security,
  importer guides, contributor guide), `SECURITY.md`, `CONTRIBUTING.md`; CI runs a local-mode smoke and the
  Compose overlay.
- UI follow-ups for the design agent (the format list is fixed, see "UI audit"): SIE4 owner cannot be
  created in the form; no buttons for FX backfill and Kraken prices; no settings page.

## UI audit (2026-11-29)

An audit of every page at 1440 and 390 px (kept outside the repo with its
screenshots) listed 35 issues: A "fix before public" U1–U12, B U13–U28,
C U29–U35. The A group is fixed on branch `ui/fix-before-public` (draft PR,
owner reviews before merge):

- Data shows server state only: the month to close next and which accounts
  lack a value (`DataResponse.close`), a close button that posts to
  `/api/closes`, source details that link to Enter value and Import. No
  simulated actions or local reconcile ticks.
- Import: recognised formats and archive labels come from the importer
  registry; Windows-1252 files are detected; a file that is not a statement
  stops at step 1; the CSV account is never preselected.
- Phone: import mapping and holdings entry reflow; holdings tables keep Value;
  statements and coverage open on the latest month with an edge cue
  (`useScrollCue`).
- The tax tile shows only on ISK and KF accounts (`BrokerDetail.tax` is null
  otherwise). Selects have chevrons. Entry forms use plain labels with a line
  of help (`EntryField` `hint`). "Month close" is the page, "Close month" the
  button; the + menu only adds. An empty instance gets a three-step guide
  (`FirstRun.vue`). Navigation shows a progress line; primary buttons name
  what they are doing.

Open from the audit: B (U13–U28) and C (U29–U35), not started.

## Design status (2026-11-27)

Revision 5 (`design/rev5/`, D-0021) is the current design system, with all
pages drawn: overview, accounts, broker/ISK, crypto, P2P, physical assets,
bank, company, cash flow, planning, data. Shared rules in
`design/rev5/concept-rev5.md`; per-page notes and suggested shared-component
changes in `design/rev5/pages-notes/`. Earlier revisions are history.

## Open decisions (owner)

| # | Decision | Recommendation |
|---|---|---|
| D15 | Approve revision 5 plus the remaining pages as the design system for M0 | After screenshots |
| Public release | D1–D10 in `research/2026-11-29-public-readiness.md` (history e-mail rewrite, trim owner-instance text, repo settings, demo instance, name check) | See the file |

## Next

1. Owner approves the design (D15); fold it into `design/concept.md` and plan §7.
2. M0 task breakdown into parallel Codex tasks, then build.

## Owner actions (when the milestone needs them)

- M2 backfill: authorise the Gmail connector (Tradera sale emails); export
  histories listed in the private backfill plan.
- M4: create a read-only Accounted API key (the current MCP key can write),
  register Enable Banking, create read-only exchange keys.

## Hosting target (generic)

Docker Compose on a home server, behind a Cloudflare Tunnel with Cloudflare
Access. The owner's deployment is documented in the owner's infrastructure repo.
