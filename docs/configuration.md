# Configuration reference

Everything is configured through environment variables, read at start (the auth settings on every request).
With Compose they go in `deploy/.env` ([`.env.example`](../deploy/.env.example) lists them with comments);
`pnpm local` and `pnpm demo` set sensible values and let you override most of them.

## Authentication

`AUTH_MODE` decides how the app checks who is asking. An unset or unknown value refuses every request (503).

| `AUTH_MODE` | Identity | Requirements | Use for |
|---|---|---|---|
| `cloudflare` | Verifies the Cloudflare Access token (`Cf-Access-Jwt-Assertion`) on every request: RS256, issuer `https://<CF_ACCESS_TEAM_DOMAIN>`, audience in `CF_ACCESS_AUD` | `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`; `WATCHFLOOR_ORIGINS` (https) for changes | Remote access through a Cloudflare Tunnel |
| `local` | None: one user, no sign-in | `WATCHFLOOR_ORIGINS` (http or https). Requests whose `Host` is not one of those origins' hosts are refused (403), which blocks DNS rebinding | `pnpm local`, `compose.local.yml`, or behind a reverse proxy that authenticates |
| `dev` | None | Loopback client with a local `Host`; refused by a production build | `pnpm dev`, `pnpm demo` |

In every mode a change (any method other than GET, HEAD, OPTIONS) needs an `Origin` header listed in
`WATCHFLOOR_ORIGINS` and a JSON body, so another website cannot submit forms to the app. A misconfigured
instance logs one `[access] ...` line at start that names the missing setting.

| Variable | Default | Meaning |
|---|---|---|
| `AUTH_MODE` | none (Compose: `cloudflare`) | See above |
| `WATCHFLOOR_ORIGINS` | none (`dev`: the request's own host) | Comma-separated bare origins as the browser sees them, e.g. `https://wf.example.com` or `http://localhost:3000` |
| `CF_ACCESS_TEAM_DOMAIN` | none | `<team>.cloudflareaccess.com` |
| `CF_ACCESS_AUD` | none | Audience tag of the Access application; comma-separated for several applications |

## Instance

| Variable | Default | Meaning |
|---|---|---|
| `WATCHFLOOR_BASE_CURRENCY` | `SEK` | Reporting currency (ISO 4217). Set it before closing months: closes record it |
| `WATCHFLOOR_TIMEZONE` | `Europe/Stockholm` | Month-ends are the last day of the month, 23:59:59 in this IANA timezone |
| `WATCHFLOOR_DEMO` | `1` outside production, else `0` | `1` seeds the synthetic demo dataset into an empty database and pins "now" to the demo's date |
| `WATCHFLOOR_DEMO_CLOSES` | `1` | `0` seeds the demo without its month closes: how an instance looks before its first close (for screenshots and tests) |
| `WATCHFLOOR_NOW` | demo: `2026-11-27T14:32:00+01:00`; else the clock | ISO 8601 instant used as "now" (tests, screenshots) |
| `TZ` | `Europe/Stockholm` (Compose) | Container clock and log timestamps only |

Exchange rates come from the Riksbank (SEK crosses), falling back to Frankfurter and the ECB, which cover
other base currencies. SEK is the base the project is tested with most; other bases work through the ECB
reference rates.

## Database

| Variable | Default | Meaning |
|---|---|---|
| `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` | unset | Postgres connection as separate libpq variables (Compose sets these) |
| `DATABASE_URL` | unset | Alternative for development; avoid in production (it puts the password in one string) |
| `WATCHFLOOR_PGLITE_DIR` | `<repo>/.pglite`; `pnpm local`: `data/local/pglite`; `pnpm demo`: `data/demo/pglite` | PGlite data directory when no Postgres is configured |
| `WATCHFLOOR_MIGRATE_ON_START` | on for PGlite and outside production | `1`/`0`. In the Compose stack the `migrate` job owns the schema |
| `WATCHFLOOR_MIGRATIONS_DIR` | found from the workspace or image layout | SQL migrations folder |

Compose only: `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD` (schema owner, used by `migrate` and
backups), `WATCHFLOOR_APP_DB_USER`, `WATCHFLOOR_APP_DB_PASSWORD` (the app's runtime role, rows only),
`WATCHFLOOR_PGDATA` (bind mount instead of the named volume). Generate passwords with `openssl rand -hex 32`;
`deploy/init-env.sh` does it for you.

## Archive of imported files

Every import keeps the original file, encrypted (AES-256-GCM per file, data keys wrapped by the master key).

| Variable | Default | Meaning |
|---|---|---|
| `WATCHFLOOR_MASTER_KEY` | required in production; `pnpm local` generates `data/local/master.key`; dev generates `.data/master.key` | 32 random bytes as base64 or hex (`openssl rand -base64 32`), or a ring `v2:<key>,v1:<key>` (first encrypts, all decrypt). Without it, production imports are refused |
| `WATCHFLOOR_MASTER_KEY_VERSION` | `v1` | Label of a single key |
| `WATCHFLOOR_ARCHIVE_DIR` | required in production; dev `.data/archive` | Where the encrypted files go (Compose mounts a volume, `WATCHFLOOR_ARCHIVE` picks a host path) |

Losing the key makes the archived originals unreadable; imported rows in the database are unaffected.

## Market data jobs

| Variable | Default | Meaning |
|---|---|---|
| `WATCHFLOOR_SCHEDULER` | on in production unless the demo is served | `1`/`0`: daily FX refresh inside the web process |
| `WATCHFLOOR_FX_REFRESH_AT` | `17:30` | Local time after which the daily refresh runs |
| `WATCHFLOOR_RIKSBANK_API_KEY` | unset | Riksbank API key: 200 calls per minute instead of the anonymous limit |
| `WATCHFLOOR_PRICE_PROVIDERS` | unset (off) | Daily prices for held funds and ETPs by ISIN, from the providers named, in order: `dnb-am` (a fund company's own NAV file), `avanza` (the unofficial JSON Avanza's pages load; may change without notice, no published terms). Without it, enter prices by hand (`POST /api/instruments/:id/prices`); trade prices from broker imports are the fallback either way |

These jobs are the app's only outgoing requests besides Cloudflare's key endpoint in `cloudflare` mode.

## Backups

Compose's optional `backup` service and `pnpm backup` ([self-hosting](self-hosting.md#backups),
[quickstart](quickstart.md#7-back-up)). Only public keys are configured; the private key stays off the machine.

| Variable | Where | Meaning |
|---|---|---|
| `COMPOSE_PROFILES` | Compose `.env` | `backup` turns the service on |
| `AGE_RECIPIENTS` | both | age public key(s) (`age1...`), space-separated. `pnpm backup` also reads `data/age-recipients.txt` (`AGE_RECIPIENTS_FILE`) |
| `BACKUP_AT` | Compose | Daily time, 24-hour, local time in `TZ` (default `03:30`) |
| `BACKUP_RETENTION` | both | Sets to keep (default `14`) |
| `BACKUP_KEY_VERSION` | both | Label of the key pair, recorded in each manifest (default `v1`) |
| `WATCHFLOOR_BACKUPS` | Compose | Host folder for the sets (default `deploy/backups`), writable by UID 1000 |
| `BACKUP_ON_START` | Compose | `1` also takes a set when the service starts |
| `BACKUP_ROOT` | `pnpm backup` | Folder for the sets (default `data/backups`) |
| `AGE_IDENTITY_FILE` | restore tests, restore | The age private key file, only while testing or restoring |
| `AGE_BIN` | `pnpm backup` | The age executable (default `age` on the `PATH`) |

`deploy/backup/backup.sh` run from the host reads its own variables, listed at the top of the script.

## Compose and local scripts

| Variable | Where | Meaning |
|---|---|---|
| `TUNNEL_NETWORK` | Compose | External Docker network shared with `cloudflared` or your proxy (default `cloudflare-tunnel`) |
| `WATCHFLOOR_BIND`, `WATCHFLOOR_PORT` | `compose.local.yml` | Host address and port to publish on (default `127.0.0.1`, `3000`) |
| `WATCHFLOOR_IMAGE`, `WATCHFLOOR_VERSION` | Compose | Image name and tag (prebuilt images, `deploy/README.md`) |
| `PORT`, `HOST` | `pnpm local` | Listen port (default `3000`) and address (default `127.0.0.1`) |
| `WATCHFLOOR_LOCAL_DIR` | `pnpm local` | Data folder (default `data/local`) |
| `WATCHFLOOR_DEMO_DIR` | `pnpm demo` | Data folder (default `data/demo`) |
