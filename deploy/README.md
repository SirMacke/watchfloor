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
| `docker-compose.yml` | `db` (Postgres 17, pinned by digest), `migrate` (one-shot), `web`, and the optional `backup` service (profile `backup`) |
| `.env.example` | Every variable the stack reads ([reference](../docs/configuration.md)) |
| `init-env.sh` | Writes `.env` from the example with generated passwords and archive key (`--local` for local mode) |
| `compose.local.yml` | Overlay without Cloudflare: local mode, published on `127.0.0.1:3000` |
| `Dockerfile` | The one image for `web` and `migrate` (build context: repository root) |
| `migrate/migrate.mjs` | Applies `packages/db/migrations`, provisions the app's database role |
| `build-image.sh` | Builds release images and saves them for transfer (CI runs it on every push to `main`) |
| `backup/backup.sh` | Nightly encrypted backup set with a restore manifest |
| `backup/backup.Dockerfile`, `backup/schedule.sh` | The `backup` service: `backup.sh` on a daily schedule, inside the stack |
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
`watchfloor:<sha>` (web and migrate), `watchfloor-age:<sha>` (age for
`backup.sh` on the host) and `watchfloor-backup:<sha>` (the `backup` service),
`<sha>` being the commit's 12-character short SHA; next to it are
`watchfloor-<sha>.tar.gz.sha256` and `watchfloor-<sha>.txt` (commit and the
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
# → deploy/dist/watchfloor-<sha>.tar.gz, .sha256 and .txt; prints the image IDs
```

**On the host:** check the SHA-256, `gunzip -c watchfloor-<sha>.tar.gz | docker
load`, compare `docker image inspect -f '{{.Id}}' watchfloor:<sha>` with the ID
in the `.txt` file, set `WATCHFLOOR_VERSION=<sha>` and run `docker compose up
-d` (without `--build`; `WATCHFLOOR_VERSION` also picks the `watchfloor-backup` tag).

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
produces portable, encrypted sets and tests them. Run them one of two ways:
the built-in **`backup` service** (nothing to install on the host), or
**`backup.sh` from the host's own scheduler** (cron, a NAS task, a systemd
timer).

### What to keep where

| What | Where | Why |
|---|---|---|
| Backup sets (`deploy/backups/`) | Copied off the server: another disk, a second machine, cloud storage | They are encrypted; a copy on the same disk dies with it |
| age **private** key (`watchfloor-backup.key`) | Your password manager or another offline place. **Never on the server**, never next to the sets | It is the only way to decrypt the sets |
| `WATCHFLOOR_MASTER_KEY` (in `deploy/.env`) | Your password manager, apart from the sets | The database restores without it, but the archived original files cannot be read |
| `deploy/.env` | Optional copy in your password manager | Saves retyping the settings; its database passwords can be regenerated |

The server only ever holds the age **public** key (`age1...`): it can write
sets but cannot read them.

### Keys

Create the key pair *off* the server, on your own computer, with
[age](https://age-encryption.org) (`brew install age`, `apt install age`,
`winget install FiloSottile.age`):

```sh
age-keygen -o watchfloor-backup.key      # prints: Public key: age1...
```

Keep `watchfloor-backup.key` in your password manager and delete the local
file. The public key goes into `deploy/.env` (`AGE_RECIPIENTS`; several keys
separated by spaces). Label the pair with `BACKUP_KEY_VERSION` (default `v1`)
and bump it when you rotate. `./init-env.sh` asks for the public key when it
writes `.env`, or takes it as `AGE_RECIPIENTS=age1... ./init-env.sh`.

### The `backup` service (built in)

```sh
# deploy/.env
COMPOSE_PROFILES=backup
AGE_RECIPIENTS=age1...
BACKUP_AT=03:30            # daily, 24-hour, local time (TZ)
BACKUP_RETENTION=14
```

```sh
docker compose up -d --build                                  # starts it with the stack
docker compose logs backup                                    # "next set at ..."
docker compose run --rm backup watchfloor-backup once         # take a set now
```

- One set every day at `BACKUP_AT`, into `deploy/backups/` on the host
  (`WATCHFLOOR_BACKUPS` picks another folder). The newest `BACKUP_RETENTION`
  sets are kept.
- Its own small image (`backup/backup.Dockerfile`: Alpine pinned by digest,
  `age`, the Postgres 17 client, `backup.sh` and a daily scheduler). It runs as
  UID 1000, read-only, with every capability dropped, on the internal database
  network only, and has **no Docker socket**.
- It runs `backup.sh` with `DB_ACCESS=libpq`: `pg_dump` connects to `db` as
  the schema owner and stops nothing. The dump is one consistent snapshot, and
  the archive directory is copied after it; the app writes an archive file
  before the row that names it and never deletes one, so every file the dump
  refers to is in the set.
- A failed run leaves nothing behind, shows in the log, and turns the service
  `unhealthy` in `docker compose ps` until the next run succeeds.
- The folder must be writable by UID 1000. `init-env.sh` creates
  `deploy/backups`; on Linux, if your user is not UID 1000, run
  `sudo chown 1000:1000 deploy/backups`. The sets are then readable by UID
  1000 (or with `sudo`) only, as they should be.

**Copy the sets off the machine.** Anything that copies a folder works, for
example from another machine (`rsync -a server:watchfloor/deploy/backups/
./watchfloor-backups/`), `rclone sync` to cloud storage, or Syncthing. The
sets are encrypted, so the destination does not need to be trusted with your
data, only to keep it.

### `backup.sh` from the host

For hosts that already have a scheduler and a backup plan (a NAS, a homelab).

```sh
BACKUP_ROOT=/srv/watchfloor/backups \
AGE_RECIPIENTS=age1... \
ARCHIVE_DIR=/srv/watchfloor/archives \
  deploy/backup/backup.sh
```

- Briefly stops `web` so the database dump and the archive directory are
  consistent with each other, then starts it again (`QUIESCE=0` skips this).
- `pg_dump --format=custom` runs inside the `db` container (`DB_ACCESS=docker`,
  the default) and is streamed straight into `age`; the plaintext never touches
  disk. Its SHA-256 is taken on the way through.
- Without `age` on the host, build `backup/age.Dockerfile` and set
  `AGE_IMAGE=<tag>`.
- Schedule it with cron or a systemd timer before your snapshot schedule.

### Both ways

- Pipeline failures abort the run (`pipefail`). A set is written as
  `.<name>.incomplete` and renamed only when complete; failed runs are removed
  and nothing is published.
- Keeps the newest 14 successful sets (`BACKUP_RETENTION`). Nothing that does
  not match the exact set name pattern is ever deleted.

Each set contains `db.dump.age`, `archives.tar.age` (if there is an archive
directory), `manifest.txt` and `SHA256SUMS`. The **restore manifest** records
the plaintext hashes, the database server version and image, the app image,
the schema revision (Drizzle migration count and last hash), login roles, the
archive file count, and the key versions (`BACKUP_KEY_VERSION`,
`APP_KEY_VERSIONS`). It holds no secrets and no amounts. Sets from the
`backup` service record image references; image IDs need Docker access and
are `none`.

### Restore test

Do it once at setup and after every major upgrade (Postgres major version,
large migrations). It needs Docker, bash and the private key, so the best place
is a workstation with a copy of the sets; on the server, bring the key only for
the test and delete it afterwards.

```sh
AGE_IDENTITY_FILE=/path/to/watchfloor-backup.key \
BACKUP_ROOT=/path/to/backups \
  deploy/backup/restore-test.sh nightly-YYYYMMDDTHHMMSSZ
```

It verifies the checksums, decrypts with the private key, checks the dump's
hash against the manifest, restores into an isolated Postgres 17 container
with no network and a `tmpfs` data directory, compares the schema revision,
checks the app role's privileges, runs the recorded app image's migrator
(which must find nothing to apply) and verifies the archives. Evidence goes to
`restore-evidence/restore-<id>.txt`. For a set of the `backup` service, add
`APP_IMAGE=watchfloor:<tag>` (the image that took it) for the migrator check,
`AGE_IMAGE=watchfloor-backup:<tag>` if the machine has no `age`, and `sudo` if
your user cannot read the sets. Close replay and an idempotent re-import are
part of a full drill but are not automated yet; record them by hand.

### Restore

The same steps as the restore test, into a new stack: the same `deploy/.env`
(or a new one that carries the old `WATCHFLOOR_MASTER_KEY`), empty volumes,
and only `db` running. The app role is created first because roles are not
part of a database dump; `migrate` then gives it its login and the password
from `.env`.

```sh
docker compose up -d db
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "create role watchfloor_app nologin"'
age -d -i watchfloor-backup.key backups/<set>/db.dump.age \
  | docker compose exec -T db sh -c 'pg_restore --exit-on-error --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
age -d -i watchfloor-backup.key backups/<set>/archives.tar.age \
  | docker compose run --rm -T --no-deps web tar -C /data/archive -xf -
docker compose up -d
```

Use your `WATCHFLOOR_APP_DB_USER` if you changed it. To keep the private key
off the server, decrypt on your workstation and pipe over SSH
(`age -d ... | ssh server 'cd watchfloor/deploy && docker compose exec -T db ...'`).

## Operating notes

- **Updating:** `git pull && docker compose up -d --build`. `migrate` runs
  before the new `web` starts. Take a backup first.
- **Rollback:** start the previous image tag. Migrations are forward-only, so
  rolling back across a migration means restoring the backup taken before it.
- **Data location:** the named volume `db-data` unless `WATCHFLOOR_PGDATA` is
  set. Check where Docker stores volumes on your host; on appliance-style
  systems the default location can be a small system disk. A bind mount must
  be an empty directory owned by UID/GID 999, mode 0700.
- **Archive volume created before 2026-11-29:** images until then did not create
  `/data/archive`, so a new `archive-data` volume was root-owned and archiving
  imports failed. Fix an existing one once with
  `docker run --rm -v watchfloor_archive-data:/a alpine chown 1000:1000 /a`.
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
