# Server: API contract and request gate

## API routes

Read routes are listed here. Response types live in
[`shared/types/dashboard.ts`](../shared/types/dashboard.ts) and are the contract
between UI and server.

| Route | Type | Page |
|---|---|---|
| `/api/meta` | `MetaResponse` | top bar (demo badge, timezone) |
| `/api/overview` | `OverviewResponse` | `/` |
| `/api/accounts` | `AccountsResponse` | `/accounts` |
| `/api/accounts/:ref` | `AccountDetail` (union by `kind`): one account, named by its slug or its id | `/accounts/:slug` |
| `/api/assets/:class` | `ClassDetail`: an asset class (`cash`, `brokerage`, `companies`, `p2p`, `physical`, `crypto`, `liabilities`) | `/assets/:class` |
| `/api/assets/:class/history` | `ClassHistory`: an asset class's month-ends split by account, each month adding up to the class's value on the Overview (no `liabilities`) | `/?class=:class` |
| `/api/cashflow` | `CashflowResponse` | `/cashflow` |
| `/api/planning` | `PlanningResponse` (404 only while there are no accounts) | `/planning` |
| `/api/planning/projection` | `Record<ProjectionCase, ProjectionPath>` (cases `base`, `part`, `low`, `high`) (`services/simulate.ts`); query overrides any `PlanningInputs` key, 400 on invalid input | `/planning` |
| `/api/data` | `DataResponse` | `/data` |

Addresses (decision D-0025): an account lives at `/accounts/<slug>`, where the
slug is its name in lowercase ASCII (`Demo Bank · Savings` → `demo-bank-savings`,
`-2` on a clash; `packages/db/src/slug.ts`). An asset class lives at
`/assets/<class>`. `/api/accounts/:ref` also answers what older links carry: the
account id, a slug the account had before a rename, the class ids that used to
be served under `/accounts/`, and the short `bank`, `broker` (the ISK, else the
largest brokerage account) and `company` (the company with the most revenue in
its latest year). Every detail names the page's address in `path`; the page at
`/accounts/[slug]` redirects there with a 301 when it was asked by another one.
`/api/assets/:class` takes class ids only. The write routes under
`/api/accounts/:id` take a slug or an id as well.

The Overview keeps its drill-down in the query: `/?class=brokerage` shows that
class alone in the History chart (`app/utils/drilldown.ts`).

Contract rules:

- **Money is a decimal string** (`Amount`), in the reporting currency unless a
  `currency` field says otherwise. The UI converts to numbers only to draw and
  format. Never send floats for money.
- Months are 1-based; month keys are `YYYY-MM`; rates and shares are numbers
  (`0.123` = 12.3%); timestamps are ISO 8601 with an offset.
- A missing value is `null` or an explicit state (`unknown`, `incomplete`),
  never zero.
- Accrued interest (D-0030) is inside every value and total. Where part of a figure is accrued and not paid
  out, the response says so beside it: `BankDetail.accrued` (`amount`, `available`, `paidOn`) and `accrued` on its
  history months, `AccountRow.accrued`, `ClassAccount.accrued`, `ClassDetail.accrued`, `OverviewKpis.accrued`.
  `OverviewKpis.liquid`, `cash` and `runwayMonths` leave it out. The fields are absent (`"0"` for the KPI) when
  nothing is accrued.
- `AccountDetail.kind` selects the page layout: `broker`, `crypto`, `p2p`,
  `physical`, `bank`, `company`, `class`. Unknown ids return 404.
- Broker and crypto details split their history by holding (`series`, and
  `values` per month that add up to the month's value): the largest holdings,
  `Other (n)`, `Cash` (only from a cash balance on record), the remainder that the holdings at their prices
  do not explain (`Price change and cash`, or `Price change` beside a cash balance; `hollow` on its series),
  and `Total only` for a month without recorded holdings. The holdings table rows carry the colour of their
  series.
- A detail has a part only when there is data for it (D-0037): `P2PDetail.book` and `recovery` are null without
  a loan-book statement or event, `PhysicalDetail.comps` is null without listings, `CryptoDetail.unrealised` and
  a coin's `averageCost` are null without a purchase on record, `BrokerDetail.year` is null for an account that
  held nothing in the last twelve months. `MoneyFlow` rows (broker `flows`, P2P `flows`) are deposits,
  withdrawals and payouts in the reporting currency, one day's payouts as one row, and never have a zero amount;
  `BrokerDetail.flowsOmitted` counts those that moved nothing.

## Where the data comes from

Every GET route calls one function in [`services/index.ts`](services/index.ts)
and nothing else:

```
server/api/*.get.ts ─▶ services/index.ts ─▶ services/{dashboard,details,flows,forecast}.ts
                                         ─▶ services/model.ts (read model, one per data version)
                                         ─▶ @watchfloor/db (rows, close revisions) + @watchfloor/domain (engine)
```

| File | Does |
|---|---|
| `db.ts` | Client lifecycle: open, migrate, seed the demo when empty; `/_ready` asks it whether the DB answers |
| `model.ts` | Loads all rows (`loadSnapshot`), maps them with `loadValuationData` and `valuationPolicy` (`write/close.ts`; the same mapping and policy the close routes use), memoises `valueMonth` per month; month totals, account values, gap resolution |
| `dashboard.ts` | Overview, Accounts, Cash flow, Planning, Data, Meta |
| `details.ts` | `AccountDetail` per kind: class pages (the sum, each account's history, the accounts) and one account in the layout of its class (holdings, currencies, loan book, register via `valueAsset`, statements, P2P income via `buildWaterfall`) |
| `flows.ts` | `cashFlow` per finished month (closed, or not closed yet and so provisional), averages over the last 12, `tagCostSeries` tags, milestones |
| `forecast.ts` | Overview forecast and scenario range on the engine's `project` |
| `simulate.ts` | Planning projection (pure; also imported by `app/utils/projection.ts` so inputs respond instantly) |
| `assumptions.ts`, `sources.ts`, `clock.ts` | Versioned plan rows, source health per institution, "now" |

Where each number comes from:

- **Closed months** show the latest close revision's published results
  (`results.classes`, `liabilities`, `state`, `gaps`; both the demo seed and the
  engine closes store that summary). `revised` = revision number > 1.
- **Months that are not closed** (the open month, finished months waiting to be
  closed, and every month while nothing is closed) and every **per-account
  figure** come from `valueMonth` over the live rows. The history starts at the
  first close or the first value, whichever is earlier. Pages mark such months
  as provisional: cash flow includes them (`FlowMonth.state: 'open'`,
  `CashflowResponse.open`), and Planning starts from the month in progress
  until every finished month is closed (`PlanningResponse.opening.state`),
  with built-in assumptions when no plan is stored (`defaultAssumptions`). Each month gets only the rows that can still win selection
  (latest per account component, the newest complete snapshot sets, latest price
  and FX per series, transfer groups that straddle the cutoff): the same result,
  about 50× faster, because the engine resolves dates through `Intl` on every
  comparison.
- **Scale** (a real instance: ~60k movements, ~20k daily FX rates). Never scan
  every movement or every FX rate inside a per-month or per-movement loop: one
  P2P page (twelve waterfalls, one full FX scan per foreign movement) once
  pinned the server for over 25 minutes. The engine memoises day starts
  (`effectiveMs`) and indexes FX rates per pair (`resolveFx`, keyed by the
  rate list's identity); the services index movements per account, transfer
  group and month (`details.ts`, `flows.ts`). `test/detail-scale.test.ts` and
  `packages/domain/test/scale.test.ts` hold every page to a time budget at
  that scale.
- **Forecast**: the engine's `project` from the open month with the stored base,
  downside and upside assumptions. State-dependent rules (April dividend capped
  at half of equity with 80 % after tax, P2P wind-down, amortisation from the
  surplus) are pre-computed as dated events. Amortisation and wind-down are the
  averages of the last 12 closed months' flows.
- **Cash flow** (D-0027): personal cash accounts. A month needs a complete
  `coverage_interval` for every cash account open in it: then it is complete;
  with only some it is partial (`partial` names the accounts without one, the
  spending is what their rows add up to); with none, or an amount without an FX
  rate, `spending: null` and `state: 'incomplete'`. Partial months count in the
  averages; the basis row says how many. Income shown is disposable income (a
  tax refund counts).
- **Company statements**: `company_statement_line` uses natural signs (balance
  lines positive in their normal direction; P&L revenue positive, costs
  negative). Statement rows keep those signs, so expenses show negative and the
  P&L rows add up to the result. In `results`, `revenue` is revenue plus positive
  non-revenue P&L lines (e.g. a holding's securities result) and `costs` is the
  negative lines as a positive figure. The bridge's dividends are the equity
  change not explained by result and paid-in capital.
- **Physical register**: `loadValuationData` maps the register for the month
  valuation, closes and the Physical page alike (whole-lot events → engine
  events: valuation amounts become unit values for the quantity held; comps
  multiply by `unitsPerRig`). A physical account with register items is valued
  from the register, not its observations. Cost is the engine's FIFO
  acquisition basis × owner share.
- **Owner shares**: the policy counts the household only, i.e. the person
  entities that hold accounts (`reportingOwners`); a co-owner's half of a
  jointly owned asset is not counted.
- **Company accounts** are linked to their company by `account.company_entity_id`
  and valued at book equity × ownership from the latest of the company's
  monthly statements (equity lines; bridge from the previous month) and the
  account's equity observations. An unlinked company account has no statements
  on its page.

The read model is rebuilt when the database fingerprint changes (row counts and
latest recorded-at, `dataFingerprint`), after a successful non-GET request in
this process that may have written (`plugins/db.ts`; previews, inspections and a
dry archive-coverage run are listed in `KEEPS_READ_MODEL` and keep it), or when
the month turns. After a write the new model is built and every month valued in
the background straight away (`warmReadModel`). `monthInputs` indexes the rows
recorded by the cutoff once per model (prices and FX sorted per key, transfer
spans), so a month is a binary search per key, not a scan of ~20k FX rates.

Responses: pages and API JSON are compressed per response (brotli, else gzip;
`utils/compress.ts`, skipped for in-process calls and bodies under 1 kB); the
built `/_nuxt` files are stored pre-compressed (`nitro.compressPublicAssets`).

Environment:

| Variable | Default | Effect |
|---|---|---|
| `DATABASE_URL` | unset | Postgres connection string |
| `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` | unset | Postgres from separate variables (what the Compose stack sets); used when `DATABASE_URL` is unset and `PGHOST` is set. Neither set: PGlite |
| `WATCHFLOOR_PGLITE_DIR` | `<workspace>/.pglite` | PGlite data directory |
| `WATCHFLOOR_MIGRATIONS_DIR` | `packages/db/migrations` in the workspace, else `./migrate/migrations` | SQL migrations folder (the bundled server cannot find the package's own) |
| `WATCHFLOOR_MIGRATE_ON_START` | on for PGlite and outside production | `1`/`0`; in production the migrate job owns the schema |
| `WATCHFLOOR_DEMO` | `1` unless `NODE_ENV=production` | Seed the synthetic demo dataset into an empty database; `MetaResponse.demo` |
| `WATCHFLOOR_NOW` | demo: `2026-11-27T14:32:00+01:00`; else the clock | "Now" for the open month, ages and input cutoffs |

Still local to the browser: the monthly-close checklist state on the Data page.

## Request gate

[`plugins/00-security.ts`](plugins/00-security.ts) registers the first layer of
the server, ahead of Nitro's static handler, so it sees every request. The
decision itself is the pure function `authorize` in
[`utils/access.ts`](utils/access.ts), tested in `test/access.test.ts`.

| `AUTH_MODE` | Behaviour |
|---|---|
| `cloudflare` | Verify `Cf-Access-Jwt-Assertion`: RS256 only, issuer `https://<CF_ACCESS_TEAM_DOMAIN>`, audience in `CF_ACCESS_AUD`, keys from `/cdn-cgi/access/certs` (cached). Missing token or bad token → 401. Missing configuration or unreachable keys → 503 |
| `local` | Single user, no identity check (identity `{ subject: 'local' }`), allowed in production. Needs at least one origin in `WATCHFLOOR_ORIGINS` (http allowed), else 503 for every request. The `Host` header must be the host of one of those origins, else 403 (DNS rebinding). For `pnpm local`, `deploy/compose.local.yml` and authenticating reverse proxies |
| `dev` | No identity. Only for a loopback client with a local `Host`, and never when `NODE_ENV=production` (403). `NODE_ENV` is inlined at build time, so a production build cannot be switched |
| anything else, or unset | 503 for every request |

After identity, any non-GET request needs an `Origin` header listed in
`WATCHFLOOR_ORIGINS` (comma-separated, bare origins; https only in `cloudflare`
mode) or gets 403. At startup the plugin logs one `[access]` line when the
configuration denies (`configProblem`), or the served origins in local mode.

Other behaviour:

- `/_ready` is the container healthcheck. It answers only a direct loopback
  client without proxy headers, and is a 404 for everyone else. It returns 200
  only when the database answers a query, else 503.
- Server-side rendering calls API routes in-process. Those calls are admitted
  because they carry the context of an already-admitted request, not because of
  any header.
- Headers on every response: `Cache-Control: no-store` (except content-hashed
  files under `/_nuxt/`), a Content Security Policy with a per-request script
  nonce (`plugins/csp-nonce.ts` stamps it on Nuxt's inline scripts), HSTS in
  production, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`,
  COOP/CORP `same-origin`, and a restrictive `Permissions-Policy`.
- Denials are logged as status, method and path. Never log tokens or amounts.
- The verified identity is on `event.context.identity` (`{ subject, email }`)
  for audit events.
