# Security notes

Watchfloor holds a complete picture of someone's finances. It is built to be run by that person, on hardware
they control, and to fail closed. This page says what it protects, what it does not, and what you must do.
To report a vulnerability, see [`SECURITY.md`](../SECURITY.md).

## What the app does

- **Fail-closed request gate.** Every request, including static files, passes one check before anything else
  runs ([`apps/web/server/utils/access.ts`](../apps/web/server/utils/access.ts)). An unset or unknown
  `AUTH_MODE`, or a half-configured one, refuses everything. Modes: [configuration](configuration.md#authentication).
- **Changes need a known origin and JSON.** Non-GET requests must carry an `Origin` from `WATCHFLOOR_ORIGINS`
  and `Content-Type: application/json`, so a page on another site cannot submit changes.
- **Local mode serves only its own host names.** A request whose `Host` is not one of the configured origins
  is refused, so another website cannot reach a no-sign-in instance by pointing its own domain at your machine
  (DNS rebinding).
- **Nothing private is cached.** Pages and API responses are `Cache-Control: no-store`; only content-hashed
  build files are cacheable. A strict Content Security Policy with a per-request nonce, `frame-ancestors
  'none'` and `no-referrer` are set on every response, and pages ask search engines not to index them.
- **Read-only by design.** The app never needs credentials that can move money. Imports are files you
  download yourself; future connectors are admitted only when the provider itself limits the key to reading.
- **Encrypted originals.** Imported files are archived with AES-256-GCM under a master key you hold. Logs and
  the audit trail record what happened (type, actor, target), never amounts, tokens or file contents.
- **Database roles.** In the Compose stack the app connects as a role that can read and write rows but cannot
  change the schema; migrations run in a separate one-shot job with the owner role.
- **Hardened containers.** Non-root, read-only root filesystem, all capabilities dropped,
  `no-new-privileges`, memory and process limits, database on an internal network, images pinned by digest,
  no published ports unless you add `compose.local.yml`.

## What it does not do

- **No login of its own.** In `local` mode anyone who can reach the port has full access. Keep it on
  loopback, behind a VPN or SSH tunnel, or behind a reverse proxy that authenticates.
  `cloudflare` mode is the only mode in which the app itself verifies an identity.
- **One user.** There are no roles or per-user permissions. Everyone admitted sees everything.
- **No encryption at rest for the database.** Use an encrypted disk or volume on the host.
- **Not an investment or tax adviser.** Projections and tax estimates are labelled estimates.

## What you must do

1. **Choose the exposure deliberately** ([self-hosting](self-hosting.md#pick-a-path)). Never publish a
   `local`-mode port to the internet without an authenticating proxy in front.
2. **Keep secrets out of git.** `deploy/.env` and `data/` are ignored; keep it that way. Generate secrets with
   `deploy/init-env.sh` or `openssl rand`.
3. **Back up, and test the restore.** Compose: turn on the nightly `backup` service
   ([self-hosting](self-hosting.md#backups)). `pnpm local`: `pnpm backup` and `pnpm restore-test`
   ([quickstart](quickstart.md#7-back-up)). Both write age-encrypted sets and need only the public key.
   Copy the sets off the machine. Store the age private key and the master key apart from the backups they
   unlock and never on the server (a password manager works).
4. **Update.** Pull new releases; the CI builds and scans every commit.

## Backups

| Setup | What to back up |
|---|---|
| Compose | The `backup` service or `deploy/backup/backup.sh` (encrypted `pg_dump` + archive + manifest) into `deploy/backups/`, copied off the server; `WATCHFLOOR_MASTER_KEY` and the age private key in a password manager |
| `pnpm local` | `pnpm backup` (encrypted PGlite data directory + archive + manifest) into `data/backups/`, copied elsewhere; `data/local/master.key` and the age private key in a password manager |

## For contributors: the repository is public-safe

No real names, account numbers, balances, wallet addresses, organisation numbers, e-mail addresses, API keys,
real exports or screenshots of real data, ever, including in tests and commit history. Fixtures and demo data
are synthetic and obviously fake. Secrets in tests are generated at run time, never written as literals.
CI runs [gitleaks](https://github.com/gitleaks/gitleaks) over the full history with
[`.gitleaks.toml`](../.gitleaks.toml) (including rules for Swedish personal identity numbers and IBANs);
run it before you push:

```sh
gitleaks detect --source . --config .gitleaks.toml --redact
```
