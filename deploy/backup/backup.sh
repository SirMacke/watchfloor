#!/usr/bin/env bash
# Nightly encrypted backup of a Watchfloor instance.
#
#   AGE_RECIPIENTS="age1..." BACKUP_ROOT=/srv/watchfloor/backups ./backup.sh
#
# Produces one backup set directory, published atomically (written as .<name>.incomplete,
# renamed when complete):
#
#   <label>-YYYYMMDDTHHMMSSZ/
#     db.dump.age        pg_dump --format=custom, streamed straight into age (no plaintext on disk)
#     archives.tar.age   the raw import archive directory, if ARCHIVE_DIR is set
#     manifest.txt       restore manifest: plaintext hashes, image and schema revisions, key versions
#     SHA256SUMS         hashes of every file above
#
# Only public age recipients are needed here. The decryption key never belongs on this host's
# backup job; it is used by restore-test.sh, supplied at restore time.
#
# Configuration (environment):
#   BACKUP_ROOT        required. Directory that holds the sets
#   AGE_RECIPIENTS     required. Space-separated age public keys (age1...)
#   BACKUP_KEY_VERSION label of the backup key pair, recorded in the manifest (default: v1)
#   APP_KEY_VERSIONS   versions of the app's own encryption keys, recorded as given (default: none)
#   ARCHIVE_DIR        raw import archive directory to include (default: none)
#   DB_CONTAINER       Postgres container (default: the `db` service of COMPOSE_FILE)
#   WEB_CONTAINER      container stopped while the set is taken (default: the `web` service)
#   COMPOSE_FILE       compose file used to find the containers (default: ../docker-compose.yml)
#   QUIESCE            1 = stop the web container during the dump and archive copy (default: 1)
#   AGE_IMAGE          run age from this image instead of a host binary (see age.Dockerfile)
#   BACKUP_LABEL       set name prefix (default: nightly)
#   BACKUP_RETENTION   successful sets of this label to keep (default: 14)
#   DB_ACCESS          docker (default): pg_dump and psql run inside DB_CONTAINER via `docker exec`.
#                      libpq: they run here and connect with the PG* variables (PGHOST, PGUSER, PGPASSWORD,
#                      PGDATABASE, ...); no Docker access is used at all. This is how the Compose `backup`
#                      service runs it. Nothing is stopped: pg_dump reads one consistent snapshot, and the
#                      archive directory is copied after it (the app writes an archive file before the row
#                      that names it, and never deletes one), so every file the dump refers to is in the set.
#   DB_IMAGE_REF       libpq only: Postgres image reference recorded in the manifest (default: none)
#   APP_IMAGE_REF      libpq only: app image reference recorded in the manifest (default: none)
#   FIFO_DIR           directory for the private hashing FIFO (default: the set's own work directory)
set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-${SCRIPT_DIR}/../docker-compose.yml}"
BACKUP_ROOT="${BACKUP_ROOT:?set BACKUP_ROOT}"
AGE_RECIPIENTS="${AGE_RECIPIENTS:?set AGE_RECIPIENTS (age public keys)}"
BACKUP_KEY_VERSION="${BACKUP_KEY_VERSION:-v1}"
APP_KEY_VERSIONS="${APP_KEY_VERSIONS:-none}"
ARCHIVE_DIR="${ARCHIVE_DIR:-}"
QUIESCE="${QUIESCE:-1}"
AGE_IMAGE="${AGE_IMAGE:-}"
LABEL="${BACKUP_LABEL:-nightly}"
RETENTION="${BACKUP_RETENTION:-14}"
DB_ACCESS="${DB_ACCESS:-docker}"
FIFO_DIR="${FIFO_DIR:-}"

log() { printf 'backup: %s\n' "$*"; }
die() { printf 'backup: %s\n' "$*" >&2; exit "${2:-1}"; }

[[ "$LABEL" =~ ^[a-z0-9][a-z0-9._-]*$ ]] || die "invalid BACKUP_LABEL" 2
[[ "$RETENTION" =~ ^[1-9][0-9]*$ ]] || die "BACKUP_RETENTION must be a positive integer" 2
[[ "$BACKUP_KEY_VERSION" =~ ^[A-Za-z0-9._-]+$ ]] || die "invalid BACKUP_KEY_VERSION" 2
[ "$DB_ACCESS" = docker ] || [ "$DB_ACCESS" = libpq ] || die "DB_ACCESS must be docker or libpq" 2
if [ -n "$FIFO_DIR" ] && [ ! -d "$FIFO_DIR" ]; then die "FIFO_DIR does not exist: ${FIFO_DIR}" 2; fi
[ -d "$BACKUP_ROOT" ] || die "BACKUP_ROOT does not exist: ${BACKUP_ROOT}" 2
if [ -n "$ARCHIVE_DIR" ] && [ ! -d "$ARCHIVE_DIR" ]; then die "ARCHIVE_DIR does not exist: ${ARCHIVE_DIR}" 2; fi
recipient_args=()
for r in $AGE_RECIPIENTS; do
  [[ "$r" =~ ^age1[02-9ac-hj-np-z]{58}$ ]] || die "not an age X25519 public key: ${r}" 2
  recipient_args+=(-r "$r")
done
command -v sha256sum >/dev/null || die "sha256sum is required" 2

age_run() {
  if [ -n "$AGE_IMAGE" ]; then
    docker run --rm -i --network none --read-only --cap-drop ALL \
      --security-opt no-new-privileges:true --user "$(id -u):$(id -g)" "$AGE_IMAGE" age "$@"
  else
    command age "$@"
  fi
}
age_run --version >/dev/null 2>&1 || die "age is not available (install it or set AGE_IMAGE)" 2

if [ "$DB_ACCESS" = docker ]; then
  compose_container() {
    docker compose -f "$COMPOSE_FILE" ps -a -q "$1" 2>/dev/null | head -n1
  }
  DB_CONTAINER="${DB_CONTAINER:-$(compose_container db)}"
  WEB_CONTAINER="${WEB_CONTAINER:-$(compose_container web)}"
  [ -n "$DB_CONTAINER" ] || die "database container not found (set DB_CONTAINER)" 2
  [ "$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$DB_CONTAINER" 2>/dev/null)" = healthy ] \
    || die "database container ${DB_CONTAINER} is not healthy"
else
  : "${PGHOST:?set PGHOST (DB_ACCESS=libpq)}" "${PGUSER:?set PGUSER (DB_ACCESS=libpq)}" "${PGDATABASE:?set PGDATABASE (DB_ACCESS=libpq)}"
  for tool in pg_dump psql pg_isready; do command -v "$tool" >/dev/null || die "${tool} is required (DB_ACCESS=libpq)" 2; done
  pg_isready -q -t 15 || die "database ${PGHOST} is not accepting connections"
  DB_CONTAINER=""
  WEB_CONTAINER=""
fi

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
name="${LABEL}-${stamp}"
root="$(realpath -e "$BACKUP_ROOT")"
work="${root}/.${name}.incomplete"
final="${root}/${name}"
if [ -e "$work" ] || [ -e "$final" ]; then die "destination already exists for ${name}"; fi
mkdir -m 700 "$work"

web_stopped=0
hash_pid=""
cleanup() {
  local rc=$?
  if [ -n "$hash_pid" ]; then kill "$hash_pid" 2>/dev/null || true; fi
  if [ "$web_stopped" = 1 ]; then
    if docker start "$WEB_CONTAINER" >/dev/null 2>&1; then
      log "web container restarted"
    else
      printf 'backup: WARNING: could not restart %s\n' "$WEB_CONTAINER" >&2
    fi
  fi
  if [ -d "$work" ]; then
    # Only ciphertext and hashes were written; an unfinished set is never published.
    rm -rf --one-file-system -- "$work"
    printf 'backup: failed (exit %s); unfinished set removed, nothing published\n' "$rc" >&2
  fi
}
trap cleanup EXIT

if [ "$QUIESCE" = 1 ] && [ -n "$WEB_CONTAINER" ] && \
   [ "$(docker inspect -f '{{.State.Running}}' "$WEB_CONTAINER" 2>/dev/null)" = true ]; then
  docker stop -t 30 "$WEB_CONTAINER" >/dev/null
  web_stopped=1
  log "web container stopped for a consistent set"
fi
if [ "$DB_ACCESS" = libpq ]; then
  log "DB_ACCESS=libpq: nothing is stopped; one pg_dump snapshot, then the archive directory"
fi

if [ "$DB_ACCESS" = docker ]; then
  # shellcheck disable=SC2016 # expanded by the container shell, on purpose
  db_sql() { docker exec "$DB_CONTAINER" sh -c 'psql -X -A -t -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"' sh "$1"; }
  # shellcheck disable=SC2016 # $POSTGRES_* are expanded inside the container
  db_dump() { docker exec "$DB_CONTAINER" sh -c 'exec pg_dump --format=custom --no-password -U "$POSTGRES_USER" -d "$POSTGRES_DB"'; }
else
  db_sql() { psql -X -A -t -q -v ON_ERROR_STOP=1 -c "$1"; }
  db_dump() { pg_dump --format=custom --no-password; }
fi

# Stream a producer into age while hashing the plaintext through a FIFO, so the plaintext
# hash is recorded without the plaintext ever touching disk. pipefail catches any failure.
encrypt_stream() { # <output file> <plaintext hash file> -- producer...
  local out="$1" hash_file="$2"; shift 3
  local fifo="${work}/.hash.fifo"
  [ -z "$FIFO_DIR" ] || fifo="${FIFO_DIR}/.watchfloor-backup-$$.fifo"
  mkfifo -m 600 "$fifo"
  sha256sum <"$fifo" >"$hash_file" &
  hash_pid=$!
  "$@" | tee "$fifo" | age_run "${recipient_args[@]}" >"$out"
  wait "$hash_pid"
  hash_pid=""
  rm -f "$fifo"
  [ -s "$out" ] || die "empty output: ${out}"
}

encrypt_stream "${work}/db.dump.age" "${work}/.db.plain" -- db_dump
db_plain_sha="$(cut -d' ' -f1 "${work}/.db.plain")"
log "database dumped and encrypted"

archive_file=none
archive_files=none
archive_plain_sha=none
if [ -n "$ARCHIVE_DIR" ]; then
  archive_file=archives.tar.age
  archive_files="$(find "$ARCHIVE_DIR" -type f | wc -l | tr -d ' ')"
  encrypt_stream "${work}/archives.tar.age" "${work}/.archives.plain" -- \
    tar -C "$ARCHIVE_DIR" --numeric-owner -cf - .
  archive_plain_sha="$(cut -d' ' -f1 "${work}/.archives.plain")"
  log "archive directory encrypted (${archive_files} files)"
fi

# Writers may resume as soon as the data is captured.
if [ "$web_stopped" = 1 ]; then
  docker start "$WEB_CONTAINER" >/dev/null
  web_stopped=0
  log "web container restarted"
fi

migrations="$(db_sql "select count(*) || ' ' || coalesce((select hash from drizzle.__drizzle_migrations order by created_at desc, id desc limit 1), 'none') from drizzle.__drizzle_migrations" 2>/dev/null || echo "unknown unknown")"
roles="$(db_sql "select string_agg(rolname, ',' order by rolname) from pg_roles where rolname !~ '^pg_' and rolcanlogin" || echo unknown)"
server_version="$(db_sql 'show server_version')"
web_image_id=none; web_image_ref=none
if [ "$DB_ACCESS" = docker ]; then
  db_user="$(docker exec "$DB_CONTAINER" printenv POSTGRES_USER)"
  db_name="$(docker exec "$DB_CONTAINER" printenv POSTGRES_DB)"
  db_image_id="$(docker inspect -f '{{.Image}}' "$DB_CONTAINER")"
  db_image_ref="$(docker inspect -f '{{.Config.Image}}' "$DB_CONTAINER")"
  db_image_digests="$(docker image inspect -f '{{join .RepoDigests ","}}' "$db_image_id" 2>/dev/null || true)"
  if [ -n "$WEB_CONTAINER" ]; then
    web_image_id="$(docker inspect -f '{{.Image}}' "$WEB_CONTAINER")"
    web_image_ref="$(docker inspect -f '{{.Config.Image}}' "$WEB_CONTAINER")"
  fi
else
  # No Docker access: the references come from the environment, and the image IDs are unknown.
  # restore-test.sh falls back to db.image_ref; pass APP_IMAGE to it for the migrator check.
  db_user="$PGUSER"
  db_name="$PGDATABASE"
  db_image_id=none
  db_image_ref="${DB_IMAGE_REF:-none}"
  db_image_digests=""
  web_image_ref="${APP_IMAGE_REF:-none}"
fi

cat >"${work}/manifest.txt" <<EOF
format=watchfloor-backup/1
set=${name}
created_utc=${stamp}
db.file=db.dump.age
db.plaintext_sha256=${db_plain_sha}
db.format=pg_dump-custom
db.name=${db_name}
db.owner_role=${db_user}
db.login_roles=${roles:-none}
db.server_version=${server_version}
db.image_ref=${db_image_ref}
db.image_id=${db_image_id}
db.image_repo_digests=${db_image_digests:-none}
schema.migrations_applied=${migrations%% *}
schema.last_migration_hash=${migrations#* }
archives.file=${archive_file}
archives.plaintext_sha256=${archive_plain_sha}
archives.file_count=${archive_files}
app.image_ref=${web_image_ref}
app.image_id=${web_image_id}
app.key_versions=${APP_KEY_VERSIONS}
backup.key_version=${BACKUP_KEY_VERSION}
backup.age_recipients=${AGE_RECIPIENTS}
backup.age_version=$(age_run --version 2>&1 | head -n1)
EOF
rm -f "${work}/.db.plain" "${work}/.archives.plain"

(
  cd "$work"
  sha256sum -- *.age manifest.txt >SHA256SUMS
  sha256sum -c --quiet SHA256SUMS
)
chmod 0400 "$work"/*
sync -f "$work" 2>/dev/null || sync
mv -T -- "$work" "$final"
chmod 0500 "$final"
sync -f "$root" 2>/dev/null || sync
trap - EXIT
log "published ${final}"

# Retention: keep the newest RETENTION successful sets of this label. Anything that does not
# match the exact name pattern, or lacks SHA256SUMS, is never touched.
mapfile -t sets < <(find "$root" -mindepth 1 -maxdepth 1 -type d -name "${LABEL}-????????T??????Z" \
  -exec test -f '{}/SHA256SUMS' ';' -printf '%f\n' | LC_ALL=C sort)
excess=$(( ${#sets[@]} - RETENTION ))
for (( i = 0; i < excess; i++ )); do
  old="${root}/${sets[$i]}"
  if ! [[ "${sets[$i]}" =~ ^${LABEL}-[0-9]{8}T[0-9]{6}Z$ ]] || [ -L "$old" ]; then die "refusing to prune ${old}"; fi
  chmod u+w "$old"
  rm -rf --one-file-system -- "$old"
  log "pruned ${sets[$i]}"
done
log "retained $(( ${#sets[@]} - (excess > 0 ? excess : 0) ))/${RETENTION} ${LABEL} sets"
