# Self-hosting with Docker Compose

The Compose stack in [`deploy/`](../deploy) runs three containers: Postgres 17, a one-shot migration job and
the web app. It publishes no port by itself; you choose how the app is reached. Operational details (what the
stack guarantees, backups and restore tests, prebuilt images) are in [`deploy/README.md`](../deploy/README.md).

Requirements: Docker Engine with Compose v2, `openssl`, about 1.5 GB of RAM for the three containers.

## Pick a path

| Path | Who signs you in | Use when |
|---|---|---|
| **A. Local port** (`compose.local.yml`) | Nobody: local single-user mode | The app runs on the machine you use, or a home server you reach over SSH or a private VPN |
| **B. Your reverse proxy** (Caddy, Traefik, nginx, ...) | Your proxy (basic auth, forward auth, OIDC) | You already run a proxy with TLS, or want access from other devices |
| **C. Cloudflare Tunnel + Access** | Cloudflare Access, and the app verifies its token on every request | You want remote access with no open ports and an identity check inside the app ([hardening](#c-cloudflare-tunnel-and-access-optional-hardening)) |

All three use the same images, database and backups. You can switch paths later by changing `.env`.

## A. Local port

```sh
cd deploy
./init-env.sh --local          # writes .env with generated passwords and archive key
docker compose -f docker-compose.yml -f compose.local.yml up -d --build
docker compose -f docker-compose.yml -f compose.local.yml ps -a   # migrate: Exited (0); db, web: healthy
```

Open <http://localhost:3000>. The overlay publishes the app on `127.0.0.1:3000` only and sets
`AUTH_MODE=local`: there is no sign-in, so anyone who can reach that port can read and change everything.
To reach it from another device, prefer an SSH tunnel (`ssh -L 3000:localhost:3000 server`) or a private VPN
over binding to a LAN address. If you do change `WATCHFLOOR_BIND` or `WATCHFLOOR_PORT`, list the exact address
you type in the browser in `WATCHFLOOR_ORIGINS` (e.g. `http://192.168.1.20:3000`); requests for any other
host name are refused, which keeps other websites from reaching the app through DNS tricks.

Requires Compose v2 (the overlay replaces the external tunnel network with one of its own).

## B. Behind your own reverse proxy

Run the base stack without the overlay. The web container joins one external Docker network that your proxy
container also joins, under the alias `watchfloor`:

```sh
cd deploy
./init-env.sh --local
docker network create proxy        # or use your proxy's existing network
```

Then edit `.env`:

```sh
AUTH_MODE=local
WATCHFLOOR_ORIGINS=https://wealth.example.com
TUNNEL_NETWORK=proxy               # the network your proxy container is on
```

```sh
docker compose up -d --build
```

Point the proxy at `http://watchfloor:3000`, **pass the original `Host` header** (the app serves only the
hosts in `WATCHFLOOR_ORIGINS`), and require authentication in the proxy. The app compresses its own pages, API
responses and built files (brotli or gzip), so the proxy need not. In local mode the app does not sign
anyone in; the proxy is the only gate. Examples:

**Caddy** (passes `Host` by default):

```caddyfile
wealth.example.com {
	basic_auth {
		# caddy hash-password
		you <bcrypt hash>
	}
	reverse_proxy watchfloor:3000
}
```

**nginx:**

```nginx
location / {
    auth_basic           "Watchfloor";
    auth_basic_user_file /etc/nginx/watchfloor.htpasswd;
    proxy_set_header     Host $host;
    proxy_pass           http://watchfloor:3000;
}
```

**Traefik** (labels on the `web` service in a `compose.override.yml`): a router for the host with a
`basicauth` or `forwardauth` middleware (Authelia, Authentik, oauth2-proxy) and the service port `3000`;
Traefik passes `Host` by default.

Forward-auth and single sign-on are better than basic auth for anything exposed to the internet. Serve the
site over HTTPS only: local mode accepts plain-http origins (for `localhost`), so the app will not stop a
plain-http proxy from sending your data unencrypted.

## C. Cloudflare Tunnel and Access (optional hardening)

With `AUTH_MODE=cloudflare` (the default in `docker-compose.yml`) the app trusts nobody on the network: every
request, including static files, must carry a Cloudflare Access token for your team and application, which the
app verifies itself (RS256, issuer, audience, keys from your team's certificate endpoint). A missing or bad
token is refused, and a half-configured instance refuses everything and says why in its log. The host needs no
open port: `cloudflared` makes outbound connections only.

```sh
cd deploy
./init-env.sh                       # then set CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD, WATCHFLOOR_ORIGINS
docker network create cloudflare-tunnel
docker compose up -d --build
```

Step-by-step Cloudflare setup (tunnel, Access application, the two values to copy, script rewriting to turn
off) and the checks to run before loading real data: [`deploy/README.md`](../deploy/README.md#1-cloudflare).

## After it runs

- **Back up before real data.** Nightly encrypted backups and a restore test:
  [`deploy/README.md`](../deploy/README.md#backups). Keep `WATCHFLOOR_MASTER_KEY` with them.
- **Update:** `git pull`, then the same `docker compose ... up -d --build`. The migration job runs before the
  new web container starts. Take a backup first; migrations are forward-only.
- **Logs:** `docker compose logs -f web`. The first lines say which auth mode is active and, if the
  configuration is incomplete, why requests are refused.
- **Demo instance:** set `WATCHFLOOR_DEMO=1` on a fresh database to serve the synthetic dataset, e.g. for a
  public demo behind path A or B.
