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

## PDF bank statements and spending categories (2026-11-29, branch `feat/bank-pdf-statements`, draft PR)

- Named importers for PDF account statements (`packages/importers/src/named/pdf.ts`, `bank-pdf.ts`): Skandia,
  Northmill (Personkonto, Rörligt sparkonto), Länsförsäkringar (Kontoutdrag and the internet bank's
  Transaktionshistorik), Froda and Fedelta. Text through `unpdf` (pure JS). Rows are read from the end of each
  line (amount, running balance), settled against the balance chain, fingerprinted by booking date, amount and
  balance, so overlapping statements and both LF layouts import once. Synthetic PDFs from
  `test/named/fixtures/generate-pdf.ts`; also checked locally against real statements of each layout (nothing
  from them is committed): every transaction statement detected, no balance breaks.
- A committed PDF statement records coverage (`coverage_interval`, whole months inside its period and not after
  its print date). Without coverage Cash flow marks every month incomplete, so before this no import could fill
  spending or the categories table.
- Spending categories: `packages/domain/src/spending-rules.json` (generic Swedish merchants) and
  `classifyImported`; categories restaurants, subscriptions, shopping, utilities, travel and fees added
  (migration 0003). Applied at import and again at read time for imported rows; tax, own transfers,
  investments and salary never count as spending. Salary on Cash flow is found by the same rules (`Lön`, CSN).
- Follow-ups: the import picker's `accept` list lacks `.pdf` (drag and drop works; UI file, for the design
  agent); the month-end balance step in the preview asks for a starting balance even when the file has running
  balances (as for Wise and Revolut); an `Överföring` to another person reads as an own transfer until changed.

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

Open from the audit: C (U29–U35), and the parts of B listed under "Owner round 2" below.

## Owner round 2: Overview and Accounts (2026-11-29, branch `ui/round-2`, draft PR stacked on `ui/fix-before-public`)

The owner listed nine points on the live Overview and one on Accounts. Built (owner reviews before merge):

- History chart: about a third taller (the KPI rail's height), a labelled value grid at round steps
  (`niceScale`, labels `200k`, `2M`), columns that fill the width at every range, closed months as one quiet
  strip under the baseline (open months have none), month or year labels chosen by the room there is.
  A range too long for one column per month is drawn from quarter-, half-year- or year-ends
  (`StackedColumns` `stride`) and says so.
- Ranges follow the data span: each of 1Y, 3Y, 5Y, 10Y, 20Y, 30Y that the history is longer than, then All
  (`?range=all`). The default stays 5Y when there is that much history.
- Tooltip: a colour square per class in stack order (top segment first); classes and liabilities that hold
  nothing that month are left out. `fmt` and friends never print a signed zero.
- Beside the net worth: change over 1 month, 12 months and 5 years, in total and per class. Liquid sits on the
  Allocation line. Runway and Independence are gone from the Overview; Financial independence stays on
  Planning. The API still returns the unused KPI fields.
- The forecast is a legend toggle named "Forecast" (`?forecast=0`), its band edges are named. The tag control
  reads "Show the cost of…", explains the hatched caps, and is hidden when there are no tags. Milestone flags
  nearest to today are named on the chart.
- Accounts: accounts at 0 (closed or emptied) fold into one line per group; a closed account reads
  "Closed · Jun 2019" (`AccountRow.closed`), never "Stale". Closed accounts no longer make a source stale,
  are left out of the source lists and class pages, and are not waited for by the month close. Statuses say
  "Login needed" / "1 d ago" with a hint; ages roll over to months and years; "Add account" is on the page.
- Audit B items done on the way: U13 (one number style: space thousands, decimal point, `k`/`M`), U19, parts
  of U15, U16, U23 and U24 on these two pages.
- Demo seed: 107 earlier month-ends (Jan 2013 to Nov 2021, `packages/db/src/demo/prelude.ts`) and seven
  closed or emptied accounts, so long ranges and the fold can be shown. `apps/web/test/overview-captures.mjs`
  captures the states for review.

Owner choices still open (each shown side by side in the review image; the first is what is built):
O2 KPI row (a none · b a row with Liquid, month, 12 months, 5 years), O6 spending tags (a renamed with help ·
b only on Cash flow), O8 forecast (a named toggle · b Planning only), O9 space beside the net worth
(a change breakdown · b allocation · c key figures). Log the answers in `02-DECISIONS.md`.

Left for later: negative net worth is not drawn (columns need a value above zero); Planning inputs still show ungrouped figures with a decimal comma (U13 remainder);
U14 dates, U17, U18, U20–U22, U25–U28 and the rest of U15/U16/U23/U24 on other pages; the README screenshots in
`design/app-screenshots/` predate this round (retake after the choices); `Metric`/`MetricRow` are unused
unless O2b or O9c is picked.

## Owner round 3: account pages, background, provisional months, Data (2026-11-29, branch `ui/round-3`, draft PR stacked on `ui/round-2`)

The owner's eight points (brief kept outside the repo with the review image). Built (owner reviews before merge):

- Account pages: every account has its own page (`/accounts/<account id>`, loans and closed accounts too) with its
  value history, transactions or holdings, source status and links to Enter value and Import file. Every class has a
  page (`/accounts/cash`, `brokerage`, `companies`, `p2p`, `physical`, `crypto`, `liabilities`): the sum, the history
  of each account stacked into it (`ClassDetail`, the six largest plus "Other accounts") and the accounts as links.
  The old short links `bank`, `broker`, `company` still answer. Group names on Accounts link to the class page.
- Only currencies that held something are shown: in the chart for the months on screen, in the table for today
  (`BankDetail.series`, `pockets`). The demo has a GBP balance that never held anything to prove it.
- Tables sit in a column of readable width; the breadcrumb lists only the pages above (`Breadcrumb` has no
  "current" entry any more); account charts take their ranges from the data and thin long ranges
  (`useHistoryRange`).
- Background: the dot grid stays fixed, three clouds of light drift and fade on slow CSS loops (transform and
  opacity only, stepped; no script). Reduced motion keeps it still; a switch in the top bar turns it off, kept in
  localStorage (`useBackdrop`). `apps/web/test/backdrop-check.mjs` checks motion, the fixed grid and main-thread cost.
  This replaces the script-driven mask offsets described in `design/rev5/concept-rev5.md`.
- Months that are not closed are provisional instead of missing: cash flow covers every finished month from the
  first transaction (`flowMonths`), Planning starts from the month in progress until every finished month is closed
  and uses built-in assumptions when no plan is stored (`defaultAssumptions`; the Overview forecast still needs a
  stored plan). The history starts at the first close or the first value, whichever is earlier, so a first close
  no longer hides the months before it. `WATCHFLOOR_DEMO_CLOSES=0` seeds the demo without closes.
- Data: opens on the month to close and the accounts that lack a value, then the four tasks (add an account,
  import a file, enter a value, close a month), sources and a month-by-month table whose empty boxes link to Enter
  value. Accounts are listed only for the years they were open (`CoverageState` `idle`). The importer guides of
  `docs/importers/` are bundled and shown at `/help/import` (`app/utils/guides.ts`; the Docker context allowlist
  includes `docs/importers`). UI copy avoids internal terms; the guides were reworded to match.
- `apps/web/test/pages-captures.mjs` captures the pages for review (`UNCLOSED=1` for the instance without closes).

Owner choice still open: R3-1 class history as stacked columns (a, built) or one line per account (b, kept as a
patch with the review image). Round 2's O2, O6, O8 and O9 are still open too.

Left for later: closing many past months is one month at a time (no "close everything up to" yet); the Overview
forecast does not use the built-in assumptions; a plan cannot be created or edited in the UI (Planning's inputs
are not saved); Planning's P2P wind-down is a fixed figure; the cash class page does not list transfers in
transit; entry tables for tags and the CSV column step were not restyled; audit items U14, U17, U18, U20–U22 and
U25–U28 remain.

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
