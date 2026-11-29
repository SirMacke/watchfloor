#!/bin/sh
# Creates deploy/.env from .env.example with freshly generated secrets (docs/self-hosting.md).
#
#   deploy/init-env.sh            for Cloudflare Access: fill in CF_ACCESS_* and WATCHFLOOR_ORIGINS afterwards
#   deploy/init-env.sh --local    for compose.local.yml: local single-user mode on http://localhost:3000
#
# Never overwrites an existing .env. Needs openssl. The secrets exist only in .env (mode 600, ignored by git).
set -eu

cd "$(dirname "$0")"
mode="${1:-cloudflare}"
case "$mode" in
  cloudflare | --cloudflare) mode=cloudflare ;;
  local | --local) mode=local ;;
  *) echo "usage: $0 [--local]" >&2; exit 2 ;;
esac

if [ -e .env ]; then
  echo "init-env: .env already exists; edit it or move it away first." >&2
  exit 1
fi
command -v openssl >/dev/null 2>&1 || { echo "init-env: openssl is required" >&2; exit 1; }

owner_secret="$(openssl rand -hex 32)"
app_secret="$(openssl rand -hex 32)"
master_key="$(openssl rand -base64 32)"

# Base64 never contains '|', so it is a safe sed delimiter for all three values.
umask 077
sed \
  -e "s|^POSTGRES_PASSWORD=\$|POSTGRES_PASSWORD=${owner_secret}|" \
  -e "s|^WATCHFLOOR_APP_DB_PASSWORD=\$|WATCHFLOOR_APP_DB_PASSWORD=${app_secret}|" \
  -e "s|^WATCHFLOOR_MASTER_KEY=\$|WATCHFLOOR_MASTER_KEY=${master_key}|" \
  .env.example >.env.tmp

if [ "$mode" = local ]; then
  sed \
    -e "s|^AUTH_MODE=.*|AUTH_MODE=local|" \
    -e "s|^WATCHFLOOR_ORIGINS=.*|WATCHFLOOR_ORIGINS=http://localhost:3000,http://127.0.0.1:3000|" \
    .env.tmp >.env.tmp2
  mv .env.tmp2 .env.tmp
fi

for name in POSTGRES_PASSWORD WATCHFLOOR_APP_DB_PASSWORD WATCHFLOOR_MASTER_KEY; do
  if ! grep -q "^${name}=..*" .env.tmp; then
    rm -f .env.tmp
    echo "init-env: could not set ${name}; is .env.example unchanged?" >&2
    exit 1
  fi
done
mv .env.tmp .env

echo "init-env: wrote $(pwd)/.env ($mode mode) with generated database passwords and archive key."
echo "init-env: keep a copy of WATCHFLOOR_MASTER_KEY with your backups; archived originals need it."
if [ "$mode" = local ]; then
  echo "init-env: next: docker compose -f docker-compose.yml -f compose.local.yml up -d --build"
else
  echo "init-env: next: set CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD, WATCHFLOOR_ORIGINS and TUNNEL_NETWORK, then docker compose up -d --build"
fi
