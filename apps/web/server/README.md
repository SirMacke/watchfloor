# Server: API contract and request gate

## API routes

All routes are read-only `GET`s today. Response types live in
[`shared/types/dashboard.ts`](../shared/types/dashboard.ts) and are the contract
between UI and server.

| Route | Type | Page |
|---|---|---|
| `/api/meta` | `MetaResponse` | top bar (demo badge, timezone) |
| `/api/overview` | `OverviewResponse` | `/` |
| `/api/accounts` | `AccountsResponse` | `/accounts` |
| `/api/accounts/:id` | `AccountDetail` (union by `kind`) | `/accounts/:id` |
| `/api/cashflow` | `CashflowResponse` | `/cashflow` |
| `/api/planning` | `PlanningResponse` | `/planning` |
| `/api/data` | `DataResponse` | `/data` |

Contract rules:

- **Money is a decimal string** (`Amount`), in the reporting currency unless a
  `currency` field says otherwise. The UI converts to numbers only to draw and
  format. Never send floats for money.
- Months are 1-based; month keys are `YYYY-MM`; rates and shares are numbers
  (`0.123` = 12.3%); timestamps are ISO 8601 with an offset.
- A missing value is `null` or an explicit state (`unknown`, `incomplete`),
  never zero.
- `AccountDetail.kind` selects the page layout: `broker`, `crypto`, `p2p`,
  `physical`, `bank`, `company`. Unknown ids return 404.

## Where the data comes from

Routes call the functions in [`fixtures/index.ts`](fixtures/index.ts) and
nothing else. That file is the seam:

```
server/api/*.get.ts  ─▶  fixtures/index.ts  ─▶  fixtures/{persona,dashboard,details}.ts   (today)
                                             ─▶  @watchfloor/db + @watchfloor/domain       (next)
```

Everything under `fixtures/` is one invented person (60 month-ends, fixed
seed), ported from the approved design mockups so the pages agree with each
other. It contains no real data.

To switch a route to real storage, re-implement its function in
`fixtures/index.ts` (then rename the folder) with the same return type:

| Function | Replace with |
|---|---|
| `getOverview` | latest close revisions per month, projection and scenario paths from the domain engine, milestones, tags, source health |
| `getAccounts` | accounts grouped by reporting group with twelve month-end values each |
| `getAccountDetail` | per-kind queries: holdings, pockets, loan book, asset register and events, company statements |
| `getCashflow` | classified movements aggregated per month, coverage intervals |
| `getPlanning` | last complete close and versioned assumptions |
| `getData` | connections, coverage map, open-month checklist |
| `getMeta` | `demo` from instance configuration |

Still computed in the browser and due to move behind the API with M5:
the Planning projection (`app/utils/projection.ts`) and the monthly-close
checklist state on the Data page (no write routes exist yet).

## Request gate

[`plugins/00-security.ts`](plugins/00-security.ts) registers the first layer of
the server, ahead of Nitro's static handler, so it sees every request. The
decision itself is the pure function `authorize` in
[`utils/access.ts`](utils/access.ts), tested in `test/access.test.ts`.

| `AUTH_MODE` | Behaviour |
|---|---|
| `cloudflare` | Verify `Cf-Access-Jwt-Assertion`: RS256 only, issuer `https://<CF_ACCESS_TEAM_DOMAIN>`, audience in `CF_ACCESS_AUD`, keys from `/cdn-cgi/access/certs` (cached). Missing token or bad token → 401. Missing configuration or unreachable keys → 503 |
| `dev` | No identity. Only for a loopback client with a local `Host`, and never when `NODE_ENV=production` (403). `NODE_ENV` is inlined at build time, so a production build cannot be switched |
| anything else, or unset | 503 for every request |

After identity, any non-GET request needs an `Origin` header listed in
`WATCHFLOOR_ORIGINS` (comma-separated, bare origins) or gets 403.

Other behaviour:

- `/_ready` is the container healthcheck. It answers only a direct loopback
  client without proxy headers, and is a 404 for everyone else. When the API
  moves to Postgres, check database connectivity there.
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
