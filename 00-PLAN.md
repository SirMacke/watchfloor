# Watchfloor plan

**Status:** DRAFT v3, 2026-11-26. v2 was approved (D-0004) and incorporated the
adversarial review in `research/2026-11-26-plan-review.md` (§14). v3 adds the
owner's scope additions: a cash-flow layer, projections, drill-down pages, full
company statements and life milestones (§15), from
`research/2026-11-26-cashflow-projections.md` and
`research/2026-11-26-company-books.md`. Open decisions are in `STATUS.md`.

Sources: `research/2026-11-26-*.md` and `design/concept.md`. Instance-specific
details (the owner's accounts, backfill sources, deployment, acceptance data)
live in the private companion repo (`01-BACKFILL-PLAN.md` there).

---

## 1. Product in one paragraph

A self-hosted control room for one person's (later: one household's) whole
balance sheet. Every bank, broker, crypto wallet, P2P loan book, wholly-owned
company and physical asset is tracked as dated observations; each month closes
into a reproducible net-worth figure with full provenance; the main screen shows
years of monthly columns with big numbers around them, the way an ops floor
shows a power grid. Planning (runway, goals, FIRE, scenarios, Swedish wrapper
tax) sits on top. It runs in Docker on a home server behind Cloudflare Access,
and is published as open source that anyone can self-host.

## 2. Principles

1. **History you can trust beats live data you can't.** Every number traces to
   an observation. Missing is shown as missing, never zero; a missing FX rate
   makes a total incomplete, never `rate = 1`.
2. **Sync will break; the app must not.** Manual entry and file import are
   first-class. The monthly close works with whatever is available and flags
   the rest.
3. **Snapshot-first, flows optional.** Balances are the source of truth;
   transactions and flows enrich them when present. Where flows are thin, the
   waterfall shows an explicit "unexplained" residual.
4. **The whole balance sheet.** Companies via their books, hardware via an asset
   register, P2P via loan books.
5. **Public-safe by construction.** No personal data in the repo; demo mode runs
   on isolated synthetic storage; privacy blur is a core feature.
6. **Read-only, enforced by the provider.** A credential is admitted only if the
   provider itself limits it to reading. Otherwise that source stays on file
   import.
7. **Generic core, local flavour as modules.** Swedish specifics (ISK/KF, SIE,
   BankID, 3:12) are modules others can mirror for their country.

## 3. Scope

| Release | Contents |
|---|---|
| **MVP (M0–M3)** | Accounts, manual entry, generic CSV import, monthly close with immutable revisions, FX, month-end engine with provenance, Overview dashboard, basic waterfall and liquidity view, protected deployment with tested restore, evidence-driven backfill, company valuation from SIE, physical asset register, demo mode |
| **v1 (M4–M6)** | Read-only connectors that pass the provider-enforced gate, PSD2 via Enable Banking, crypto exchanges and wallets, re-auth inbox, planning MVP (runway, goals, deterministic FIRE, scenarios, ISK/KF estimate), wall mode, public release |
| **Later** | Monte Carlo and historical backtests, flow-aware TWR/XIRR, look-through allocation, concentration drilldowns, actuals-vs-plan tracking, tax-aware drawdown, K10 extraction planning, opt-in browser collectors, household multi-person, notifications, connector SDK for third parties, second production auth mode |

Out of scope: envelope budgeting, category limits and rollovers (Actual, Firefly
do it), trading, tax filing. In scope since v3: a light cash-flow layer (income,
spending by a few categories, savings rate) that feeds projections (§15).

## 4. Architecture

```
browser ─▶ Cloudflare Access ─▶ Tunnel ─▶ web (Nuxt 4 / Nitro) ─▶ Postgres
                                              ▲                     ▲
                                              │ jobs (pg-boss)      │
                                          worker (Node) ────────────┘
                              (later) collector: Playwright, isolated, egress-allowlisted
```

| Concern | Choice | Why |
|---|---|---|
| Web + API | **Nuxt 4, Vue 3, TypeScript**, Nitro server routes | Familiar stack; one release unit |
| Database | **Postgres 17 + Drizzle**, reviewed SQL migrations; PGlite only for fast unit tests | Concurrent web + worker; `numeric` money |
| Jobs | **pg-boss** in a worker process (from M4; M1–M3 run imports in-request with limits) | Durable schedules without Redis |
| Charts | **Apache ECharts** (canvas) + HTML KPI tiles + table views | Dense big-screen look, drilldown |
| Money | `numeric` in Postgres, decimal strings at API edges, `decimal.js` in domain code | No float drift |
| Auth | Verify `Cf-Access-Jwt-Assertion` on every request (JOSE, pinned RS256, issuer, audience), fail closed; dev-only bypass bound to localhost | Defence in depth |
| Secrets | Envelope encryption for stored credentials and archived raw files; master key from a mounted secret | Useless if DB leaks |

**Repo layout** (pnpm workspace; packages added when first needed):

```
apps/web            Nuxt app (UI + API routes)
apps/worker         pg-boss worker (M4)
packages/domain     pure engine: month-end resolution, FX, depreciation, waterfall, tax estimates
packages/db         Drizzle schema, migrations, synthetic demo generator
packages/importers  file importers (CSV mapper, named formats, SIE4)
packages/connectors API connectors (M4)
deploy/             generic docker-compose.yml, .env.example, backup/restore scripts
docs/               user and contributor docs
```

## 5. Data model

### 5.1 Entities

| Entity | Purpose |
|---|---|
| `person` | Owner(s). One in MVP; model allows a household |
| `entity` | Legal holder: person or company. `ownership_interest` (holder, entity or item, share %, effective from/to) is effective-dated and applied once |
| `institution`, `connection` | Provider and a configured link to it (encrypted credentials, auth state, consent expiry, verified read-only flag) |
| `account` | Holder entity, institution, type, reporting group, tags, liquidity tier, **valuation mode** (dated: `total` or `components`), lifecycle events (opened, closed) |
| `pocket` | Canonical currency pocket of an account (multi-currency accounts have several). Cash balances live per pocket |
| `instrument` | Security, fund, token (chain-qualified), P2P claim group; quote unit explicit |
| `observation` | Dated value: scope (account total, pocket, or position), effective date, recorded-at, amount or quantity, unit/currency, source kind, source record ID or fingerprint, import/run reference, parser version, confidence, and **snapshot set ID** with a `complete` flag. An amount may name the part of it that is **accrued** and not paid out yet (interest credited once a year, D-0030): counted in the value, not withdrawable. Status kinds: value, explicit zero, closed. Corrections are new revisions |
| `movement` | Optional dated transaction or flow with stable source ID; transfers link both legs (`transfer_group`), with funds in transit allowed across month-end; fees and FX separated |
| `price`, `fx_rate` | Dated quotes with provider and direction |
| `loan_book` view | P2P: per currency, uninvested cash + outstanding principal, with separately sourced impairment, maturity bands and recovery status; claim-level detail optional |
| `asset`, `asset_event` | Physical register: item, quantity, cost, purchase date, depreciation rule, evidence. Events: buy, valuation, comps, partial or full disposal, write-off (theft/loss), insurance claim (receivable) and settlement (cash). Retired quantities stop carrying |
| `company_statement` | Company balances by period from SIE4 (opening balances + dated postings), annual reports or manual entry; completeness flag; reconciled to adopted annual accounts |
| `close_revision` | Immutable result of closing a month (see 5.3) |
| `plan`, `scenario`, `goal` | Planning layer (M5) |
| `audit_event` | Credential changes, imports, overrides, exports, auth events. No amounts |

**Sign convention:** assets positive, liabilities stored as positive outstanding
amounts on liability accounts and subtracted once in totals. Liabilities keep
dated outstanding principal and known maturity.

**History states per account and month:** before opening (not counted, not a
gap), unknown (a gap, shown), explicit zero, closed (evidenced). An account's
tracked history can start after its opening; earlier months are "unknown", not
zero.

### 5.2 Month-end resolution rules

- **Cutoff:** last calendar day of the month, 23:59:59 in the instance timezone
  (default `Europe/Stockholm`). An observation is eligible if its effective date
  ≤ cutoff and its recorded-at ≤ the close's input cutoff.
- **One scope per account and month:** the account's valuation mode decides
  whether the total or the components (pockets + positions) are used, never both.
- **Complete snapshot sets are atomic:** a newer complete set replaces the
  previous set for its scope; anything missing from it is retired (a sold
  holding stops carrying). Partial observations update only the components they
  name.
- **Selection:** latest effective date wins; ties go to source precedence
  (configurable per account; default manual-override > statement > API/PSD2 >
  import > reconstructed > derived), then latest recorded-at, then ID.
  Overrides require a reason and are audited.
- **Freshness:** carried values beyond the account's freshness limit (default 45
  days for cash, 7 days for listed holdings) are flagged stale, still counted,
  and shown.
- **Prices and FX:** quantity × latest price on or before cutoff, converted with
  the latest Riksbank fix on or before cutoff (ECB/Frankfurter as configured
  fallback; the provider used is recorded). Missing price or FX → that component
  is excluded and the month is marked **incomplete**; comparisons (MoM, YoY)
  against incomplete months are suppressed or labelled.
- **Companies:** in **equity mode** (default) company value = equity × ownership
  share; a personal loan to the company stays a personal asset, and the company's
  matching liability is already inside its equity, so nothing is eliminated. In
  **consolidated mode** (later) the equity line is replaced by company assets and
  liabilities × share and matched internal legs are eliminated. Negative equity
  floors at zero in equity mode unless a personal guarantee is recorded
  (guarantees are shown as contingent exposure).
- **Rounding:** compute in full precision, round only for display after
  aggregation.

### 5.3 Close revisions

Closing a month writes an immutable `close_revision` that pins the input
observation IDs, price and FX IDs, policy version, reporting membership and
results. A later correction never edits a revision: it creates a superseding
revision for every affected month in one atomic publish, with a reason. Any old
revision replays to identical numbers. The dashboard shows the latest revision
and marks months that changed since last viewed.

## 6. Data ingestion

**Order:** manual entry and generic CSV mapping first (M1); named importers
added per evidence (M2–M3); API connectors last (M4).

**Import pipeline:** parse offline (no network, size and time limits) → typed
candidates with stable source IDs or fingerprints → preview with conflicts and
duplicates highlighted → user approves → commit observations/movements and
cursor together. Re-importing the same file is a no-op. Raw files are archived
encrypted with checksum and parser version, under a retention policy, with
authentication material scrubbed.

**Tiers** (`research/2026-11-26-data-sources.md`):

| Tier | Method | Gate |
|---|---|---|
| A | Unattended official API | Provider-enforced read-only scope verified (e.g. exchange "view" keys, public wallet addresses, FX) |
| B | API with periodic user consent | PSD2 via Enable Banking (180-day BankID consent), broker MCP-style connectors |
| C | File import | Always available |
| D | Manual monthly entry (prefilled, interest-accrual helper); opt-in browser collector later | Always available |

A source whose API keys can trade stays on tier C until a read-only key type is
verified.

**Backfill realism:** history is evidence-driven, not assumed continuous.
1. Before the M1 schema freezes, sample each source family (privately, outside
   the repo) and build a coverage map: account × month → evidence type.
2. Reverse reconstruction from transactions runs only with a same-scope anchor
   and continuous movements (including fees and corporate actions).
3. Statement fields are verified to mean total value before being accepted as
   balances; native currency and units reconcile separately against independent
   anchors within tolerance.
4. PDF-only sources enter as manual anchors (e.g. year-end); months without
   evidence stay **unknown** and are shown as such.
5. Forecasts and unverified spreadsheet outputs are never imported as actuals.

**Re-auth inbox (M4):** expired consent appears as an action card; values carry
forward flagged stale until renewed.

**Monthly close workflow (M1):** open month → checklist of accounts prefilled
from latest values → confirm, fill gaps, attach evidence → close (creates a
revision).

## 7. Design

Concept, alternatives and mockups: `design/concept.md`, `design/mockup-overview.html`
(flags `#wall`, `#privacy`, `#light`, `#table`), renders in `design/screenshots/`.

**Recommended direction: "Grid operator".** A power-grid and process-control room
look: blue-black room, flat hairline panels, monochrome chrome, colour used only
for six validated asset-class hues and reserved status colours. Every
control-room cue must carry information (status lamps, clock, "as of" stamps);
scanlines, glows and HUD brackets are rejected as kitsch. IBM Plex Sans, one
hero number. Rejected: "Phosphor console" (mono green, cannot separate six
classes); "Daylight report" kept only as the light theme.

**Main floor:** net-worth hero figure with change vs last close, 12 months and
since start; 60 monthly columns stacked by class (cash, brokerage, companies,
P2P, physical, crypto) with a month-status track (backfilled, closed, open);
left column of figures (liquid/illiquid, this month's contributions vs market,
cash runway, FI progress); right column data-health board (share of value
within freshness target, one line per source with "Log in"/"Import" actions);
lower row of allocation, movers, monthly close action queue; reference strip of
FX and indices. **Wall mode** is a mode of the Overview scaled from one root
size for TVs; **privacy mode** masks amounts at the server (not CSS blur) and
indexes the chart to 100; a **demo dataset** produces README screenshots.

**Revision 2** (`design/concept.md` "Revision 2"; mockups generated from
`design/src/` by `node design/build.mjs`): the Overview drops from 9 default
panels to 4 (hero chart, one figures strip, "Needs attention", allocation);
healthy sources fold into one line; movers, milestones and reference rates move
into a closed drawer. The hero chart gains the projection (future columns in
muted hues after a "Today" line, downside–upside band, three end labels), the
month states backfilled / closed / open / unknown / incomplete plus a "revised"
dot, liabilities below the baseline with a net-worth tick, and a milestone lane
above the plot. Navigation goes from 7 to 5 destinations: Overview, Accounts
(incl. companies and physical assets), Cash flow, Planning, Data (connectors,
imports, monthly close). New mockups: account (broker ISK with holdings and tax
estimate), company (equity bridge, monthly balance sheet and P&L with
drill-to-postings), cash flow, planning. The v2 design follow-ups are done.

Fixed requirements regardless of direction: hero monthly net-worth column chart
spanning full history with liabilities below the baseline; big KPI numbers
around it; data-freshness and connector status visible on the main screen;
incomplete and stale months visibly marked; every column drills down to its
sources; privacy blur on one keystroke; desktop-first, usable on a phone, a
wall/TV mode; chart palettes validated for colour-vision deficiency; light and
dark modes.

## 8. Security and privacy

- **Protected before real data:** no real financial data enters any instance
  until it runs behind Access (or the local-auth mode) with fail-closed identity
  checks, CSRF/origin checks on mutations, `Cache-Control: no-store` on private
  responses, and a passed restore drill (M1.5). Development uses synthetic data
  only.
- Cloudflare Access with owner allowlist and MFA; in-app JWT verification; no
  published host ports; DB on an internal network; tested denial of direct-origin
  requests.
- Read-only credentials only, enforced by the provider; no seed phrases or keys.
- Envelope encryption of credentials and raw archives; encrypted data volume
  where the host supports it.
- Hardened containers: non-root, read-only root fs, `cap_drop: ALL`,
  `no-new-privileges`, memory limits; separate DB roles for app and migrations;
  collector egress default-deny (later).
- Audit log without amounts; operational logs without balances or tokens.
- **Backups:** nightly `pg_dump` encrypted with `age`, plus archived files and
  key versions bound by a **restore manifest**; second off-site copy; restore
  drills verify decryption, a close replay and one re-import in a clean instance.
- **Demo mode** runs against separate synthetic storage and cannot read live data
  (tested).

**Public-repo hygiene:** two repos (D-0002); gitleaks pre-commit and in CI;
ignore rules for common export formats, overrides, traces and browser state;
staged privacy review before commits that touch fixtures or docs; synthetic
fixtures only; full-history scan plus manual review before going public.
Instance-specific deployment and acceptance details stay in private docs.

## 9. Deployment

- **Generic:** `deploy/docker-compose.yml` (web, worker, Postgres), `.env.example`,
  docs for Cloudflare Tunnel + Access.
- **Owner instance:** documented in the owner's infrastructure repo and the
  private companion, not here.

## 10. Milestones

Each ends with its acceptance check run the way the owner uses it, `STATUS.md`
updated and decisions logged. Owner-specific acceptance data is defined in the
private companion.

| # | Milestone | Acceptance check |
|---|---|---|
| **M0** | Foundations: workspace, CI (lint, typecheck, tests, gitleaks), Compose dev stack, design tokens from the approved concept, fail-closed Access JWT middleware, synthetic demo generator on isolated storage | `pnpm dev` shows the seeded demo; CI green; gitleaks blocks a planted fake key; a request without a valid assertion is rejected |
| **M1** | Core vertical slice: entities, pockets, observations, ownership interests, close revisions, manual entry, generic CSV mapper, Riksbank FX, month-end engine, monthly close, Overview v1, basic waterfall with unexplained residual, liquidity tiers, dated manual values for a company and a physical asset, privacy blur. Parallel private task: source sampling and coverage map | Adversarial fixtures pass: multicurrency total vs components, partial update, fully sold position, missing FX → incomplete, late correction → superseding revision with the old one replaying identically, transfer across month-end, pre-opening vs unknown vs zero |
| **M1.5** | Protected owner instance: deploy, Access, backups with restore manifest, restore drill | Direct-origin and unauthenticated requests denied; restore drill passes in a clean instance |
| **M2** | Backfill: named importers chosen from the coverage map, idempotent re-import, anchor-gated reconstruction, reconciliation view, coverage map page | Coverage map published; every reconstructed period reconciles to an anchor within tolerance or has an explained residual; gaps shown as unknown |
| **M3** | Companies and physical assets: SIE4 monthly equity (opening balances + postings, current-year result once), reconciliation to annual accounts, valuation views (book, adjusted, net extractable as labelled estimates); asset register events, depreciation, comps, insurance receivable/settlement; P2P loan-book view | Company equity matches SIE closing balances; a theft write-off and later payout settle once; a P2P default and recovery behave as specified |
| **M4** | Automation: worker, tier A connectors that pass the read-only gate, wallets, Enable Banking PSD2, re-auth inbox, connector health page | A month closes with automated values for all gated accounts and the manual path for the rest; expired consent shows in the inbox |
| **M5** | Planning MVP: dated spending and payout assumptions, runway on unrestricted liquidity, goals, deterministic FIRE (real/nominal), scenario compare; ISK/KF estimates gated on their year-specific inputs (quarter openings, qualifying flows, per-person allowance) | Delaying a payout delays available cash; real vs nominal projections reconcile; tax estimate shows missing inputs instead of guessing |
| **M6** | Wall mode, public release: README with demo screenshots, docs, license, connector contribution guide, full-history scan | Fresh clone + `docker compose up` gives a working demo; scans clean |

Work inside each milestone is split into parallel agent tasks (engine,
importers, UI, review) with a review pass before merge.

## 11. Testing

- `packages/domain`: unit and property tests for the M1 adversarial fixtures and
  identities (opening + changes = closing; a transfer leaves net worth unchanged;
  revision replay is deterministic).
- Importers: golden-file tests on synthetic fixtures shaped like real exports.
- Integration tests on real Postgres in CI (migrations, roles, uniqueness).
- UI: Playwright smoke tests on the demo persona; screenshots at phone, desktop
  and TV sizes; demo-isolation test.

## 12. Risks

| Risk | Mitigation |
|---|---|
| Connectors break or banks block access | Manual and import paths first-class; unofficial access opt-in and isolated, later |
| Personal data leaks into the public repo | Two repos, gitleaks, ignore rules, synthetic fixtures, staged review, pre-publication scan |
| Backfill effort balloons | Coverage map first; generic CSV mapper; named importers only where evidence justifies; unknown is acceptable |
| Double counting (company loans, transfers, co-ownership, insurance) | Valuation boundary rules, linked transfer legs, effective-dated interests, claim/settlement linking, fixtures |
| Home server availability | Deploy only when the host's operational gates allow; encrypted off-box backups |
| Planning scope creep | M5 fixed; Monte Carlo later |

## 13. Deferred from research (explicit)

Savings-rate reporting needs income/consumption categorisation (later);
concentration drilldowns, actuals-vs-plan tracking, flow-aware TWR/XIRR,
historical Monte Carlo and look-through allocation are "Later"; additional
statement formats are added only when the coverage map shows value; the
connector SDK for outside contributors and the second production auth mode
wait until the built-in connectors have stabilised the contract.

## 14. Review resolution

| Review item (v2) | Resolved in |
|---|---|
| 1 Balance scope and sold holdings | §5.1 pockets, valuation mode; §5.2 atomic complete sets |
| 2 Reproducible locked close | §5.2 cutoff and selection; §5.3 revisions |
| 3 Backfill acceptance vs evidence | §6 backfill realism; M2 acceptance |
| 4 Protect real imports | §8 protected-before-real-data; M1.5 before M2 |
| 5 Provider-enforced read-only | §2 principle 6; §6 tier gate |
| 6 Effective dates and ownership | §5.1 history states, ownership interests, asset events |
| 7 Company valuation boundary | §5.2 companies; M3 |
| 8 Loan book meaning | §5.1 loan book; M3 |
| 9 Import and flow identity | §5.1 movement, transfer groups; §6 pipeline |
| 10 Scope and dependency order | §3, §10 vertical slice; deferrals in §13 |
| 11 Planning input contracts | M5 |
| 12 Restore evidence as well as rows | §8 restore manifest |
| 13 Decision gate | `STATUS.md` open decisions |

## 15. v3 additions

### 15.1 Cash-flow layer

Wealth-first: cash flow exists to explain the balance sheet and feed
projections, not to budget.

- **Data:** `movement` gains a flow type (income, spending, transfer, investment
  reallocation, debt principal, interest, fee, tax, dividend, refund), an
  optional category from a small fixed set (housing, groceries, transport,
  health, leisure, other, unclassified), splits, and classification provenance
  (manual > confirmed transfer link > ordered rule). New `rule` (ordered
  payer/payee/description matchers; a manual correction can become a rule) and
  `coverage_interval` (which account-months have complete movements).
- **Transfers:** own-account legs matched by ownership, opposite amounts,
  currency, dates and references; different booking months, FX and fees
  allowed; ambiguous matches queued for review. Card purchases count at the
  merchant; a card repayment settles debt; refunds offset their original
  category.
- **Outputs:** monthly take-home income, consumption, savings amount and
  savings rate = (disposable income − consumption) / disposable income,
  suppressed when income ≤ 0 or coverage is inadequate; debt principal shown
  separately. Missing feeds show as incomplete coverage, never as low spending.
- **Income sources:** salary detected from bank deposits (confirm the payer
  once); Skatteverket income summaries, annual returns and pension forecasts
  (PDF only for individuals) as reconciliation anchors and dated plan inputs;
  own-company salary and dividends matched to company books so each payment
  counts once.

### 15.2 Company books

- **Statements:** monthly balance sheet and P&L derived from the same ledger
  data (SIE4 opening balances + dated postings), grouped into BAS sections with
  account-level drill-down; equity bridge showing opening equity, shareholder
  contributions (aktieägartillskott), result, dividends and closing equity;
  conditional contributions flagged from supporting records; year-end
  balances tied out against adopted annual accounts; uncovered or
  unreconciled months flagged.
- **Sources:** M3 imports SIE4 files from any Swedish bookkeeping system. M4
  adds scheduled pulls: Accounted (gnubok) via its REST API or SIE4 download
  with a dedicated read-only key over a private network; Spiris (Visma
  eEkonomi) and Bokio via their read-only SIE endpoints; Björn Lundén via its
  SIE endpoints. Fortnox's SIE scope also grants writes, so Fortnox stays on
  file export under principle 6. Non-Swedish users import a monthly trial
  balance CSV mapped to a standard chart.

### 15.3 Drill-down pages

Overview → asset class → account → holdings/positions → movements; company →
statement section → account; physical asset → events and evidence. Every page
uses the same month-end engine and close revisions, so numbers agree across
levels.

### 15.4 Projections

- Start from the last complete close. Baseline income and spending from the
  last 12 complete months (median salary, observed recurring bonuses, average
  spending including annual bills; one-offs flagged and excluded only with
  confirmation; coverage and exclusions shown).
- Grow spending with inflation (default 2%, Riksbank target) and pay with a
  chosen growth rate (default flat real; optional career curve from SCB salary
  statistics, labelled as an assumption). Apply returns per underlying asset
  (default preset: Pensions Agency standard, 6.5% global equities, 2.5% long
  bonds, nominal, vintage shown; contractual rates for cash, loans and P2P;
  depreciation for physical assets; labelled flat carry for private equity and
  crypto). Allocate surplus by editable shares; allocations change composition
  only.
- Chart: future columns in lighter steps of the same hues after a "today"
  divider, with a **scenario range** between named downside and upside paths
  (no probabilities until a calibrated model exists). Real/nominal toggle. Each
  run pins its close, flow window, exclusions and assumption versions.

### 15.5 Life milestones and spending tags

Proposal after owner feedback (the separate "investments in yourself" ledger
felt gimmicky; pending D16 in `STATUS.md`):

- **Milestones:** dated flags on the chart's time axis (e.g. a motorcycle
  licence, founding a company, first sale), toggleable, no effect on numbers.
- **Spending tags:** any movement can carry free tags ("motorcycle", "holiday
  2025", "car licence"). A tag shows its total cost over time and can be
  toggled on the cash-flow chart as a highlighted part of spending. A milestone
  can link to a tag, so the flag's tooltip shows what it cost. This is general
  (holidays, renovations, hobbies) rather than a special asset type, and adds
  zero to net worth.
- A scenario may attach a dated effect (pay increase, avoided cost) to a
  milestone, compared against zero benefit (M5).

### 15.7 Conditional shareholder contributions

A conditional contribution (villkorat aktieägartillskott) is recorded on the
company with its repayment right. Repayment moves value from company equity to
personal cash: net worth unchanged, not income, no dividend tax (D-0016). The
company page shows outstanding repayable contributions; projections can
schedule a repayment as a dated event, subject to the company's distributable
equity and liquidity.

### 15.6 Milestone changes

| Milestone | Added in v3 |
|---|---|
| M0 | Synthetic cases for flows, transfers, company ledgers, milestones |
| M1 | `movement` flow type, category, splits, classification provenance; CSV re-import preserves corrections; a cross-month transfer nets to zero |
| M2 | Ordered rules, coverage intervals, monthly income/spending/savings-rate view and Overview card (moved forward from "Later") |
| M3 | Monthly company statements from SIE4, equity bridge, BAS sections; payroll and dividends linked to personal movements |
| M4 | PSD2 transactions through the same import and matching; scheduled company-book pulls from read-only sources; overlapping CSV and PSD2 data yields one payment |
| M5 | Versioned assumptions, allocations, forecast columns with scenario range, milestones and the investments-in-yourself list; checks: real/nominal reconcile, a licence cost counted once |
| Later | Historical trials, Monte Carlo, actuals vs plan, calibrated percentile bands |
