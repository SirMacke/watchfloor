#!/bin/sh
# Creates deploy/.env from .env.example with freshly generated secrets (docs/self-hosting.md).
#
#   deploy/init-env.sh            for Cloudflare Access: fill in CF_ACCESS_* and WATCHFLOOR_ORIGINS afterwards
#   deploy/init-env.sh --local    for compose.local.yml: local single-user mode on http://localhost:3000
#
# Never overwrites an existing .env. Needs openssl. The secrets exist only in .env (mode 600, ignored by git).
#
# Backups: give it the age PUBLIC key of a key pair you made on your own computer, and the nightly `backup`
# service is switched on (COMPOSE_PROFILES=backup). It asks for the key when run in a terminal, or takes it
# from the environment: AGE_RECIPIENTS=age1... deploy/init-env.sh. The private key is never asked for and
# must never be stored on the server. Creates ./backups (the sets), writable by the service's UID 1000.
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

# Backups: only the public key. The pair is made elsewhere, so the private key is never on this host.
recipients="${AGE_RECIPIENTS:-}"
if [ -z "$recipients" ] && [ -t 0 ]; then
  echo "init-env: Backups. On your own computer (not this server), create a backup key pair with age"
  echo "init-env: (https://age-encryption.org):   age-keygen -o watchfloor-backup.key"
  echo "init-env: Keep watchfloor-backup.key in your password manager; this server must never hold it."
  printf 'init-env: paste the public key it printed (age1...), or press Enter to set up backups later: '
  read -r recipients || recipients=""
fi
for r in $recipients; do
  if ! printf '%s\n' "$r" | grep -Eq '^age1[02-9ac-hj-np-z]{58}$'; then
    rm -f .env.tmp
    case "$r" in
      AGE-SECRET-KEY-*) echo "init-env: that is the PRIVATE key; it must not go on this server. Paste the public key (age1...)." >&2 ;;
      *) echo "init-env: not an age public key: ${r}" >&2 ;;
    esac
    exit 1
  fi
done
if [ -n "$recipients" ]; then
  recipients="$(printf '%s\n' "$recipients" | tr -s ' \t' '  ' | sed 's/^ //; s/ $//')"
  sed \
    -e "s|^AGE_RECIPIENTS=\$|AGE_RECIPIENTS=${recipients}|" \
    -e "s|^COMPOSE_PROFILES=\$|COMPOSE_PROFILES=backup|" \
    .env.tmp >.env.tmp2
  mv .env.tmp2 .env.tmp
  if ! grep -q '^COMPOSE_PROFILES=backup$' .env.tmp || ! grep -q '^AGE_RECIPIENTS=age1' .env.tmp; then
    rm -f .env.tmp
    echo "init-env: could not set AGE_RECIPIENTS; is .env.example unchanged?" >&2
    exit 1
  fi
fi
mv .env.tmp .env

# The folder the backup service writes to (WATCHFLOOR_BACKUPS, default ./backups). It runs as UID 1000.
if [ ! -e backups ]; then
  (umask 077 && mkdir backups)
  if [ "$(id -u)" = 0 ]; then chown 1000:1000 backups; fi
fi

echo "init-env: wrote $(pwd)/.env ($mode mode) with generated database passwords and archive key."
echo "init-env: store a copy of WATCHFLOOR_MASTER_KEY (in .env) in your password manager now, not next to the"
echo "init-env: backup copies: without it the archived original files cannot be read after a restore."
if [ -n "$recipients" ]; then
  echo "init-env: nightly encrypted backups are on (COMPOSE_PROFILES=backup, BACKUP_AT in .env) into $(pwd)/backups."
else
  echo "init-env: backups are off: set AGE_RECIPIENTS and COMPOSE_PROFILES=backup in .env to turn them on (README.md#backups)."
fi
if [ "$(id -u)" != 0 ] && [ "$(id -u)" != 1000 ] && [ "$(uname -s)" = Linux ]; then
  echo "init-env: the backup service writes as UID 1000: sudo chown 1000:1000 $(pwd)/backups"
fi
if [ "$mode" = local ]; then
  echo "init-env: next: docker compose -f docker-compose.yml -f compose.local.yml up -d --build"
else
  echo "init-env: next: set CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD, WATCHFLOOR_ORIGINS and TUNNEL_NETWORK, then docker compose up -d --build"
fi
