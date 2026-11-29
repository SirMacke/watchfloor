# Self-hosting Watchfloor

Operations reference for the Docker Compose stack, written for the hardened
path: reachable only through a Cloudflare Tunnel, with Cloudflare Access in
front and verified again by the app. Nothing here is specific to one person's
setup; substitute your own domain and names.

Cloudflare is optional. To run the same stack on a local port or behind your
own reverse proxy (`AUTH_MODE=local`), start with
[`docs/self-hosting.md`](../docs/self-hosting.md); the backup, update and
image sections below apply to every path.

```
browser ─▶ Cloudflare Access ─▶ Cloudflare Tunnel ─▶ web (Nuxt, :3000) ─▶ db (Postgres 17)
              sign-in + MFA        outbound only        tunnel network       internal network
                                                                     migrate (one-shot) ─┘
```

A new instance starts with an empty database (`WATCHFLOOR_DEMO=1` serves the
synthetic demo instead). Do not load real financial data before the checks in
[Verify](#4-verify) pass and a restore test has succeeded.

| File | Purpose |
|---|---|
| `docker-compose.yml` | `db` (Postgres 17, pinned by digest), `migrate` (one-shot), `web` |
| `.env.example` | Every variable the stack reads ([reference](../docs/configuration.md)) |
| `init-env.sh` | Writes `.env` from the example with generated passwords and archive key (`--local` for local mode) |
| `compose.local.yml` | Overlay without Cloudflare: local mode, published on `127.0.0.1:3000` |
| `Dockerfile` | The one image for `web` and `migrate` (build context: repository root) |
| `migrate/migrate.mjs` | Applies `packages/db/migrations`, provisions the app's database role |
| `build-image.sh` | Builds release images and saves them for transfer (CI runs it on every push to `main`) |
| `backup/backup.sh` | Nightly encrypted backup set with a restore manifest |
| `backup/restore-test.sh` | Restores a set into an isolated container and verifies it |
| `backup/age.Dockerfile` | `age` as a container, for hosts that cannot install it |

## What the stack guarantees

- **No published ports.** The host exposes nothing. The tunnel makes outbound
  connections only, and reaches the app over a Docker network.
- **Identity is checked twice.** Access authenticates at the edge. The app then
  verifies the `Cf-Access-Jwt-Assertion` header on every request, including
  static files: RS256 only, your team as issuer, your application's audience,
  keys from `https://<team>/cdn-cgi/access/certs` (cached in memory). Any
  failure denies the request, including missing configuration or unreachable
  keys.
- **Changes need a known origin.** Every non-GET request must carry an `Origin`
  header from `WATCHFLOOR_ORIGINS`.
- **Nothing private is cached.** Pages and API responses are `no-store`. Only
  the content-hashed build files are cacheable.
- **Two database roles.** `POSTGRES_USER` owns the schema and is used only by
  the `migrate` job (and by backups). The web app connects as
  `WATCHFLOOR_APP_DB_USER`, which can read and write rows but cannot create or
  alter objects and cannot see the migration history.
- **No passwords in connection strings.** Each service gets its role as separate
  libpq variables (`PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`),
  which the app and the migrator read directly. Passwords live only in the env
  file. (`DATABASE_URL` still works for development, but the stack never builds one.)
- **Hardened containers.** Fixed non-root UIDs (web and migrate 1000, Postgres
  999), read-only root filesystems with `tmpfs` scratch space, all capabilities
  dropped, `no-new-privileges`, an init process, memory and process limits, log
  rotation (10 MiB × 5). The database network is `internal`. Base images are
  pinned by digest.
- **Health without a hole.** The healthcheck calls `/_ready`, which answers only
  a client on the container's own loopback interface and returns 404 to
  everything else, so it needs no token and is not reachable through the tunnel.

## 1. Cloudflare

You need a domain on Cloudflare and a Zero Trust organisation (the free plan is
enough for one person).

1. **Tunnel.** Zero Trust → Networks → Tunnels → create a tunnel and run
   `cloudflared` as a container on the same host. Attach it to a dedicated
   Docker network:

   ```sh
   docker network create cloudflare-tunnel
   ```

2. **Access application first.** Zero Trust → Access → Applications → add a
   *self-hosted* application covering every hostname you will use (one
   application can hold several). Create it **before** any hostname serves
   anything.
   - Policy: *Allow*, include only your own email address(es).
   - Require a second factor in the policy or at your identity provider.
   - Session duration: your choice; the app re-checks the token on every request.
3. **Public hostname.** In the tunnel, add a public hostname (for example
   `wf.example.com`) with service `http://watchfloor:3000`. `watchfloor` is the
   app's alias on the tunnel network. Add a second hostname the same way if you
   want a longer alias.
4. **Collect two values.** The team domain (`<team>.cloudflareaccess.com`) and
   the application's **Audience (AUD) tag** from the application's overview.
5. **Turn off script rewriting for the hostname.** Rocket Loader (Speed →
   Optimization → Content Optimization) rewrites script tags and replays them
   later, which stops the app from hydrating (pages render, but buttons and
   file inputs do nothing). Turn it off for the zone, or add a Configuration
   Rule for the Watchfloor hostname(s) with Rocket Loader off. The app also marks
   every script `data-cfasync="false"` so Rocket Loader skips them, but do not
   rely on that alone. Leave Auto Minify and Email Obfuscation off for the
   hostname too: both alter the HTML that the Content Security Policy nonce covers.

## 2. Configure

```sh
cd deploy
./init-env.sh        # .env with generated secrets; or cp .env.example .env and fill it in
```

| Variable | Meaning |
|---|---|
| `AUTH_MODE` | `cloudflare` (default) for this guide |
| `CF_ACCESS_TEAM_DOMAIN` | `<team>.cloudflareaccess.com` |
| `CF_ACCESS_AUD` | Audience tag. Comma-separated if each hostname has its own application |
| `WATCHFLOOR_ORIGINS` | Public origins, comma-separated, e.g. `https://wf.example.com,https://watchfloor.example.com` |
| `TUNNEL_NETWORK` | Name of the Docker network shared with `cloudflared` |
| `POSTGRES_PASSWORD` | Schema owner / migration role password (`openssl rand -hex 32`) |
| `WATCHFLOOR_APP_DB_PASSWORD` | App runtime role password, different from the above |
| `POSTGRES_USER`, `POSTGRES_DB`, `WATCHFLOOR_APP_DB_USER` | Role and database names (defaults `watchfloor`, `watchfloor`, `watchfloor_app`) |
| `WATCHFLOOR_MASTER_KEY` | Archive key for imported files (`openssl rand -base64 32`); keep a copy with the backups |
| `WATCHFLOOR_BASE_CURRENCY`, `WATCHFLOOR_TIMEZONE` | Reporting currency and month-end timezone (defaults `SEK`, `Europe/Stockholm`) |
| `WATCHFLOOR_PGDATA` | Optional bind-mount path for the database instead of the named volume |

Compose hands the database roles to the containers as `PGUSER`/`PGPASSWORD`/`PGDATABASE`
with `PGHOST=db`: the migration role to `migrate`, the app role to `web`.

With `AUTH_MODE=cloudflare` and either `CF_ACCESS_*` value missing, the app
denies every request (503) and logs which value is missing. The `dev` mode is
refused by a production build, so it cannot be enabled here by mistake. All
variables: [`docs/configuration.md`](../docs/configuration.md).

## 3. Start

```sh
docker compose up -d --build
docker compose ps -a     # migrate: Exited (0); db and web: healthy
docker compose logs migrate
```

Start order is enforced by Compose: `db` becomes healthy, `migrate` applies
the migrations and exits 0, then `web` starts. If `migrate` fails, `web` does
not start. `docker compose run --rm migrate` re-runs it by hand; it is
idempotent and prints only the schema revision.

### Prebuilt image

For a host without a registry or build tools. The archive holds
`watchfloor:<sha>` (web and migrate) and `watchfloor-age:<sha>` (backups),
`<sha>` being the commit's 12-character short SHA; next to it are
`watchfloor-<sha>.tar.gz.sha256` and `watchfloor-<sha>.txt` (commit and both
image IDs).

**From CI (no Docker needed on the workstation).** Every push to `main` runs
`build-image.sh` in the CI job "Image build" and uploads the three files as the
workflow artifact `watchfloor-image-<sha>`, kept for 7 days (re-run the
workflow by hand, *Run workflow* on `main`, to build it again):

```sh
gh run list -R <owner>/watchfloor -w CI -b main -L 5      # pick the run of the commit to deploy
gh run download <run-id> -R <owner>/watchfloor -n watchfloor-image-<sha> -D watchfloor-<sha>
sha256sum -c watchfloor-<sha>/watchfloor-<sha>.tar.gz.sha256
```

Check that the commit in the `.txt` file is the one you reviewed. The image is
built by GitHub's runner from that commit, so trusting it means trusting the
repository's workflow and GitHub Actions.

**On a workstation.** Build it yourself from a clean checkout:

```sh
deploy/build-image.sh                 # needs Docker with buildx (e.g. Docker Desktop)
# → deploy/dist/watchfloor-<sha>.tar.gz, .sha256 and .txt; prints both image IDs
```

**On the host:** check the SHA-256, `gunzip -c watchfloor-<sha>.tar.gz | docker
load`, compare `docker image inspect -f '{{.Id}}' watchfloor:<sha>` with the ID
in the `.txt` file, set `WATCHFLOOR_VERSION=<sha>` and run `docker compose up
-d` (without `--build`).

## 4. Verify

Run these before trusting the instance with anything real.

| Check | Expected |
|---|---|
| Open the hostname in a private window | Cloudflare Access sign-in, then the Overview |
| On the Overview, open the `+` menu | It opens (the app hydrated). DevTools: no `rocket-loader` script and no `type="…-module"` rewrites in the page source |
| Sign in with an address that is not in the policy | Refused by Access |
| `docker compose ps` | No entries in the PORTS column for the host |
| From another container on the tunnel network: `curl -i http://watchfloor:3000/` | `401 Unauthorized` (no assertion) |
| Same, `curl -i http://watchfloor:3000/_ready` | `404` (readiness is loopback-only) |
| `docker compose exec web node -e "fetch('http://127.0.0.1:3000/_ready').then(r=>console.log(r.status))"` | `200` |
| Second hostname, if configured | Loads, and saving a change works from both |
| A backup and a restore test ([Backups](#backups)) | `restore-test: PASSED` |

The CI workflow runs the network, hardening, role and backup/restore checks
against this Compose file on every change (`.github/workflows/ci.yml`, job
"Container stack").

## Backups

Volume or filesystem snapshots alone are not a tested backup. `backup/`
produces portable, encrypted sets and tests them.

**Keys.** Create an [age](https://age-encryption.org) key pair *off* the
server: `age-keygen -o watchfloor-backup.key`. Keep the private file in your
password manager or another offline place. The server only gets the public
key (`age1...`). Record a key version label (`BACKUP_KEY_VERSION`, e.g. `v1`)
and bump it when you rotate.

**Nightly set.**

```sh
BACKUP_ROOT=/srv/watchfloor/backups \
AGE_RECIPIENTS=age1... \
ARCHIVE_DIR=/srv/watchfloor/archives \
  deploy/backup/backup.sh
```

- Briefly stops `web` so the database dump and the archive directory are
  consistent with each other, then starts it again (`QUIESCE=0` skips this).
- `pg_dump --format=custom` runs inside the `db` container and is streamed
  straight into `age`; the plaintext never touches disk. Its SHA-256 is taken
  on the way through.
- Pipeline failures abort the run (`pipefail`). A set is written as
  `.<name>.incomplete` and renamed only when complete; failed runs are removed
  and nothing is published.
- Keeps the newest 14 successful sets (`BACKUP_RETENTION`). Nothing that does
  not match the exact set name pattern is ever deleted.
- Without `age` on the host, build `backup/age.Dockerfile` and set
  `AGE_IMAGE=<tag>`.

Each set contains `db.dump.age`, `archives.tar.age` (if `ARCHIVE_DIR` is set),
`manifest.txt` and `SHA256SUMS`. The **restore manifest** records the
plaintext hashes, the database server version and image (ID and digest), the
app image, the schema revision (Drizzle migration count and last hash), login
roles, the archive file count, and the key versions (`BACKUP_KEY_VERSION`,
`APP_KEY_VERSIONS`). It holds no secrets and no amounts.

Copy the sets off the machine (replication, sync to a second site). Schedule
the job with cron or a systemd timer before your snapshot schedule.

**Restore test.** Do it once at setup and after every major upgrade (Postgres
major version, large migrations):

```sh
AGE_IDENTITY_FILE=/path/to/watchfloor-backup.key \
BACKUP_ROOT=/srv/watchfloor/backups \
  deploy/backup/restore-test.sh nightly-YYYYMMDDTHHMMSSZ
```

It verifies the checksums, decrypts with the private key, checks the dump's
hash against the manifest, restores into an isolated Postgres 17 container
with no network and a `tmpfs` data directory, compares the schema revision,
checks the app role's privileges, runs the recorded app image's migrator
(which must find nothing to apply) and verifies the archives. Evidence goes to
`restore-evidence/restore-<id>.txt`. Bring the private key to the host only for
the test, and delete it afterwards. Close replay and an idempotent re-import
are part of a full drill but are not automated yet; record them by hand.

## Operating notes

- **Updating:** `git pull && docker compose up -d --build`. `migrate` runs
  before the new `web` starts. Take a backup first.
- **Rollback:** start the previous image tag. Migrations are forward-only, so
  rolling back across a migration means restoring the backup taken before it.
- **Data location:** the named volume `db-data` unless `WATCHFLOOR_PGDATA` is
  set. Check where Docker stores volumes on your host; on appliance-style
  systems the default location can be a small system disk. A bind mount must
  be an empty directory owned by UID/GID 999, mode 0700.
- **Logs:** `docker compose logs -f web`. Denied requests are logged as
  `[access] denied <status> <method> <path>`, without tokens or amounts.
- **Lost access:** the app has no login of its own. If Access is misconfigured
  it denies everything; fix the Access application or the two `CF_ACCESS_*`
  values and restart.

## Running without Cloudflare

Use `AUTH_MODE=local`: on a loopback port with `compose.local.yml`, or behind
your own authenticating reverse proxy. See
[`docs/self-hosting.md`](../docs/self-hosting.md). Local mode has no sign-in of
its own, so the port or the proxy is the only gate.
