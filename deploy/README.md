# Self-hosting Watchfloor

A generic deployment: Docker Compose on a machine you control, reachable only
through a Cloudflare Tunnel, with Cloudflare Access in front. Nothing here is
specific to one person's setup; substitute your own domain and names.

```
browser ─▶ Cloudflare Access ─▶ Cloudflare Tunnel ─▶ web (Nuxt, :3000) ─▶ db (Postgres 17)
              sign-in + MFA        outbound only        tunnel network       internal network
```

**Status:** the app currently serves a synthetic demo dataset. The database
container is part of the stack but nothing reads it yet. Do not load real
financial data before the checks in [Verify](#4-verify) pass (plan §8).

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
- **Hardened containers.** Non-root users, read-only root filesystems with
  `tmpfs` scratch space, all capabilities dropped, `no-new-privileges`, memory
  and process limits. The database network is `internal`.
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

2. **Public hostname.** In the tunnel, add a public hostname (for example
   `wf.example.com`) with service `http://watchfloor:3000`. `watchfloor` is the
   app's alias on the tunnel network. Add a second hostname the same way if you
   want a longer alias.
3. **Access application.** Zero Trust → Access → Applications → add a
   *self-hosted* application for each hostname (or one application covering
   both). Create it **before** the hostname serves anything.
   - Policy: *Allow*, include only your own email address(es).
   - Require a second factor in the policy or at your identity provider.
   - Session duration: your choice; the app re-checks the token on every request.
4. **Collect two values.** The team domain (`<team>.cloudflareaccess.com`) and
   the application's **Audience (AUD) tag** from the application's overview.

## 2. Configure

```sh
cd deploy
cp .env.example .env
```

| Variable | Meaning |
|---|---|
| `CF_ACCESS_TEAM_DOMAIN` | `<team>.cloudflareaccess.com` |
| `CF_ACCESS_AUD` | Audience tag. Comma-separated if each hostname has its own application |
| `WATCHFLOOR_ORIGINS` | Public origins, comma-separated, e.g. `https://wf.example.com,https://watchfloor.example.com` |
| `TUNNEL_NETWORK` | Name of the Docker network shared with `cloudflared` |
| `POSTGRES_PASSWORD` | Long random password for the database |

`AUTH_MODE` is fixed to `cloudflare` by the Compose file. The other mode,
`dev`, skips identity for loopback clients and is refused by a production
build, so it cannot be enabled here by mistake.

## 3. Start

```sh
docker compose up -d --build
docker compose ps        # both services should become "healthy"
```

The build context is the repository root, so run Compose from this folder
unchanged, or build manually with
`docker build -f deploy/Dockerfile -t watchfloor-web ..`.

## 4. Verify

Run these before trusting the instance with anything real.

| Check | Expected |
|---|---|
| Open the hostname in a private window | Cloudflare Access sign-in, then the Overview |
| Sign in with an address that is not in the policy | Refused by Access |
| `docker compose ps` | No entries in the PORTS column for the host |
| From another container on the tunnel network: `curl -i http://watchfloor:3000/` | `401 Unauthorized` (no assertion) |
| Same, `curl -i http://watchfloor:3000/_ready` | `404` (readiness is loopback-only) |
| `docker compose exec web node -e "fetch('http://127.0.0.1:3000/_ready').then(r=>console.log(r.status))"` | `200` |
| Second hostname, if configured | Loads, and saving a change works from both |

The CI workflow runs the same network checks against this Compose file on
every change (`.github/workflows/ci.yml`, job "Container stack").

## Operating notes

- **Updating:** `git pull && docker compose up -d --build`. The app container
  is stateless.
- **Data location:** the named volume `db-data`. Check where Docker stores
  volumes on your host; on appliance-style systems the default location can be
  a small system disk. Move Docker's data root or switch to a bind mount on your
  data disk (owned by UID/GID 999).
- **Backups:** not automated yet. The plan (§8) is a nightly encrypted
  `pg_dump` with a restore manifest and a tested restore; scripts will land in
  this folder with the first milestone that stores real data. Volume snapshots
  alone are not a tested backup.
- **Migrations:** none are applied by this stack yet. When the app starts using
  the database, the migration step and separate database roles for the app and
  for migrations will be documented here.
- **Logs:** `docker compose logs -f web`. Denied requests are logged as
  `[access] denied <status> <method> <path>`, without tokens or amounts.
- **Lost access:** the app has no login of its own. If Access is misconfigured
  it denies everything; fix the Access application or the two `CF_ACCESS_*`
  values and restart.

## Running without Cloudflare

Not supported for anything but local development (`AUTH_MODE=dev pnpm dev`,
loopback only, synthetic data). A second production auth mode is planned for
later (plan §3).
