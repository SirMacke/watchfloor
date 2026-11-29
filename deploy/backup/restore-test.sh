#!/usr/bin/env bash
# Restore one backup set into an isolated Postgres 17 container and verify it.
#
#   AGE_IDENTITY_FILE=/path/to/backup-key.txt BACKUP_ROOT=/srv/watchfloor/backups \
#     ./restore-test.sh nightly-20261128T010000Z
#
# The isolated container has no network (--network none) and its data directory is a tmpfs,
# so nothing it holds survives the test. Checks, in order:
#   1. SHA256SUMS of the set
#   2. decryption with the escrowed key; the decrypted dump's hash equals the manifest's
#   3. pg_restore --exit-on-error --single-transaction into an empty database
#   4. schema revision (Drizzle migration count and last hash) equals the manifest's
#   5. the app role exists with row privileges and without schema privileges
#   6. the recorded app image's migrator finds nothing to apply (if that image is present)
#   7. archives: decrypted hash and file count equal the manifest's
# Results go to an evidence file (no secrets, no amounts). On failure the isolated container
# is removed unless KEEP_ON_FAILURE=1, and logs stay in a private scratch directory.
#
# Close replay and an idempotent re-import also belong in a full drill (plan §8). They need
# application commands that do not exist yet; run them by hand against the restored database
# and record them in the evidence until they do.
#
# Configuration (environment):
#   BACKUP_ROOT        required. Directory that holds the sets
#   AGE_IDENTITY_FILE  required. age identity (private key) file, readable by this user
#   EVIDENCE_DIR       where the evidence file is written (default: BACKUP_ROOT/../restore-evidence)
#   POSTGRES_IMAGE     image for the isolated server (default: the image ID in the manifest, or its image
#                      reference when the ID is "none", as in sets of the Compose `backup` service)
#   APP_IMAGE          image whose migrator is checked (default: the image ID in the manifest; a set of the
#                      Compose `backup` service records none, so the check is skipped unless this is set)
#   APP_DB_ROLE        runtime role expected in the database (default: watchfloor_app)
#   RESTORE_TMPFS_SIZE size of the isolated data directory (default: 2g); counts as memory
#   RESTORE_MEMORY     memory limit of the isolated container (default: 3g)
#   ARCHIVE_RESTORE_DIR  extract archives here for inspection (default: list only, no extraction)
#   AGE_IMAGE          run age from this image instead of a host binary
#   KEEP_ON_FAILURE    1 = leave the isolated container running after a failure
set -Eeuo pipefail
umask 077

BACKUP_ROOT="${BACKUP_ROOT:?set BACKUP_ROOT}"
AGE_IDENTITY_FILE="${AGE_IDENTITY_FILE:?set AGE_IDENTITY_FILE}"
EVIDENCE_DIR="${EVIDENCE_DIR:-${BACKUP_ROOT%/}/../restore-evidence}"
APP_DB_ROLE="${APP_DB_ROLE:-watchfloor_app}"
RESTORE_TMPFS_SIZE="${RESTORE_TMPFS_SIZE:-2g}"
RESTORE_MEMORY="${RESTORE_MEMORY:-3g}"
ARCHIVE_RESTORE_DIR="${ARCHIVE_RESTORE_DIR:-}"
AGE_IMAGE="${AGE_IMAGE:-}"
SET_NAME="${1:-}"

log() { printf 'restore-test: %s\n' "$*"; }
die() { printf 'restore-test: FAILED: %s\n' "$*" >&2; exit 1; }

[[ "$SET_NAME" =~ ^[a-z0-9][a-z0-9._-]*-[0-9]{8}T[0-9]{6}Z$ ]] || { echo "usage: $0 <set name>" >&2; exit 2; }
[ -r "$AGE_IDENTITY_FILE" ] || { echo "restore-test: identity file is not readable" >&2; exit 2; }
root="$(realpath -e "$BACKUP_ROOT")"
set_dir="$(realpath -e "${root}/${SET_NAME}")"
[ "$(dirname "$set_dir")" = "$root" ] || die "set escaped BACKUP_ROOT"
[[ "$RESTORE_TMPFS_SIZE" =~ ^[0-9]+[kmg]$ && "$RESTORE_MEMORY" =~ ^[0-9]+[kmg]$ ]] || die "invalid size"
[[ "$APP_DB_ROLE" =~ ^[a-z_][a-z0-9_]*$ ]] || die "invalid APP_DB_ROLE"

age_decrypt() {
  if [ -n "$AGE_IMAGE" ]; then
    local id_dir; id_dir="$(cd "$(dirname "$AGE_IDENTITY_FILE")" && pwd)"
    docker run --rm -i --network none --read-only --cap-drop ALL \
      --security-opt no-new-privileges:true --user "$(id -u):$(id -g)" \
      -v "${id_dir}/$(basename "$AGE_IDENTITY_FILE"):/run/age/identity:ro" \
      "$AGE_IMAGE" age -d -i /run/age/identity
  else
    command age -d -i "$AGE_IDENTITY_FILE"
  fi
}

# 1. Integrity of the set as stored.
( cd "$set_dir" && sha256sum -c --quiet SHA256SUMS ) || die "SHA256SUMS mismatch"
log "set checksums verified"

manifest="${set_dir}/manifest.txt"
m() { local v; v="$(grep -m1 "^$1=" "$manifest" | cut -d= -f2-)"; [ -n "$v" ] || die "manifest lacks $1"; printf '%s' "$v"; }
[ "$(m format)" = watchfloor-backup/1 ] || die "unknown manifest format"
db_name="$(m db.name)"; db_owner="$(m db.owner_role)"
if [ -z "${POSTGRES_IMAGE:-}" ]; then
  POSTGRES_IMAGE="$(m db.image_id)"
  [ "$POSTGRES_IMAGE" != none ] || POSTGRES_IMAGE="$(m db.image_ref)"
fi
APP_IMAGE="${APP_IMAGE:-$(m app.image_id)}"
docker image inspect "$POSTGRES_IMAGE" >/dev/null 2>&1 || die "Postgres image ${POSTGRES_IMAGE} is not present; load or pull it, or set POSTGRES_IMAGE"

run_id="$(date -u +%Y%m%dt%H%M%Sz)-$$"
container="watchfloor-restore-${run_id}"
mkdir -p "$EVIDENCE_DIR"
evidence="$(realpath -e "$EVIDENCE_DIR")/restore-${run_id}.txt"
scratch="$(mktemp -d)"
hash_pid=""

on_exit() {
  local rc=$?
  if [ -n "$hash_pid" ]; then kill "$hash_pid" 2>/dev/null || true; fi
  if [ "$rc" -eq 0 ]; then rm -rf -- "$scratch"; return; fi
  # Logs stay in the private scratch directory: pg_restore errors can quote row data, so they
  # are not printed into cron mail or task reports.
  printf 'restore-test: logs retained in %s (mode 0700)\n' "$scratch" >&2
  if [ "${KEEP_ON_FAILURE:-0}" = 1 ]; then
    printf 'restore-test: isolated container left running for inspection: %s\n' "$container" >&2
    printf 'restore-test: its data lives in a tmpfs; remove it with: docker rm -f %s\n' "$container" >&2
  else
    docker rm -f "$container" >/dev/null 2>&1 || true
    printf 'restore-test: isolated container removed (set KEEP_ON_FAILURE=1 to keep it)\n' >&2
  fi
}
trap on_exit EXIT

pw="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
docker run -d --name "$container" --label org.watchfloor.restore-test="$run_id" \
  --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  --user 999:999 --memory "$RESTORE_MEMORY" --pids-limit 200 --shm-size 128m \
  --tmpfs "/var/lib/postgresql/data:size=${RESTORE_TMPFS_SIZE},uid=999,gid=999,mode=0700" \
  --tmpfs /var/run/postgresql:size=1m,uid=999,gid=999,mode=0775 \
  --tmpfs /tmp:size=64m,mode=1777 \
  -e POSTGRES_USER="$db_owner" -e POSTGRES_DB="$db_name" -e POSTGRES_PASSWORD="$pw" \
  "$POSTGRES_IMAGE" >/dev/null
unset pw

psql_r() { docker exec "$container" psql -X -A -t -q -v ON_ERROR_STOP=1 -U "$db_owner" -d "$db_name" -c "$1"; }
ready=0
for _ in $(seq 1 60); do
  # The entrypoint restarts the server once after init; require two consecutive answers.
  if docker exec "$container" pg_isready -q -U "$db_owner" -d "$db_name" -h 127.0.0.1 2>/dev/null; then
    sleep 2
    docker exec "$container" pg_isready -q -U "$db_owner" -d "$db_name" -h 127.0.0.1 2>/dev/null && { ready=1; break; }
  fi
  sleep 2
done
[ "$ready" = 1 ] || die "isolated Postgres did not become ready"
log "isolated Postgres ready (${container}, no network)"

# Roles are cluster objects and are not part of a database dump. Create the runtime role
# (without login) so the dump's GRANTs restore exactly.
psql_r "create role ${APP_DB_ROLE} nologin" >/dev/null

# 2 + 3. Decrypt, hash the plaintext on the way, restore in one transaction.
fifo="${scratch}/db.fifo"
mkfifo -m 600 "$fifo"
sha256sum <"$fifo" >"${scratch}/db.sha" &
hash_pid=$!
age_decrypt <"${set_dir}/db.dump.age" | tee "$fifo" | \
  docker exec -i "$container" pg_restore --exit-on-error --single-transaction --no-password \
    -U "$db_owner" -d "$db_name" 2>"${scratch}/pg_restore.log" \
  || die "decrypt or pg_restore failed (see ${scratch}/pg_restore.log)"
wait "$hash_pid"; hash_pid=""
[ "$(cut -d' ' -f1 "${scratch}/db.sha")" = "$(m db.plaintext_sha256)" ] || die "decrypted dump hash differs from the manifest"
log "dump decrypted, hash matches the manifest, restored without errors"

# 4. Schema revision.
migrations="$(psql_r "select count(*) || ' ' || coalesce((select hash from drizzle.__drizzle_migrations order by created_at desc, id desc limit 1), 'none') from drizzle.__drizzle_migrations")"
[ "${migrations%% *}" = "$(m schema.migrations_applied)" ] || die "migration count ${migrations%% *} differs from the manifest"
[ "${migrations#* }" = "$(m schema.last_migration_hash)" ] || die "last migration hash differs from the manifest"
tables="$(psql_r "select count(*) from pg_tables where schemaname = 'public'")"
[ "$tables" -gt 0 ] || die "no tables restored"
log "schema revision matches (${migrations%% *} migrations, ${tables} tables)"

# 5. Role separation survived the restore.
role_check="$(psql_r "select
    bool_and(has_table_privilege('${APP_DB_ROLE}', format('public.%I', tablename), 'SELECT,INSERT,UPDATE,DELETE'))
    and not has_schema_privilege('${APP_DB_ROLE}', 'public', 'CREATE')
  from pg_tables where schemaname = 'public'")"
[ "$role_check" = t ] || die "app role ${APP_DB_ROLE} privileges are not as expected"
log "app role privileges verified"

# 6. The recorded app image agrees that nothing is left to migrate.
migrator=skipped
if [ "$APP_IMAGE" != none ] && docker image inspect "$APP_IMAGE" >/dev/null 2>&1; then
  pw2="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  psql_r "alter role ${db_owner} password '${pw2}'" >/dev/null
  # Credentials as separate PG* variables from a private env file: never on a command line or in a URL.
  printf 'PGHOST=127.0.0.1\nPGPORT=5432\nPGUSER=%s\nPGPASSWORD=%s\nPGDATABASE=%s\n' "$db_owner" "$pw2" "$db_name" >"${scratch}/migrate.env"
  unset pw2
  out="$(docker run --rm --network "container:${container}" --read-only --cap-drop ALL \
      --security-opt no-new-privileges:true --memory 256m --env-file "${scratch}/migrate.env" \
      "$APP_IMAGE" node migrate/migrate.mjs)" || die "app image migrator failed"
  rm -f "${scratch}/migrate.env"
  case "$out" in
    *"applied=${migrations%% *} "*) migrator=passed ;;
    *) die "migrator changed the schema revision: ${out}" ;;
  esac
  log "app image migrator: nothing to apply"
fi

# 7. Archives.
archives=none
if [ "$(m archives.file)" != none ]; then
  fifo2="${scratch}/ar.fifo"
  mkfifo -m 600 "$fifo2"
  sha256sum <"$fifo2" >"${scratch}/ar.sha" &
  hash_pid=$!
  if [ -n "$ARCHIVE_RESTORE_DIR" ]; then
    mkdir -p "$ARCHIVE_RESTORE_DIR"
    [ -z "$(ls -A "$ARCHIVE_RESTORE_DIR")" ] || die "ARCHIVE_RESTORE_DIR is not empty"
    age_decrypt <"${set_dir}/archives.tar.age" | tee "$fifo2" | tar -C "$ARCHIVE_RESTORE_DIR" --no-same-owner -xf -
    count="$(find "$ARCHIVE_RESTORE_DIR" -type f | wc -l | tr -d ' ')"
  else
    count="$(age_decrypt <"${set_dir}/archives.tar.age" | tee "$fifo2" | tar -tvf - | grep -c '^-' || true)"
  fi
  wait "$hash_pid"; hash_pid=""
  [ "$(cut -d' ' -f1 "${scratch}/ar.sha")" = "$(m archives.plaintext_sha256)" ] || die "archive hash differs from the manifest"
  [ "$count" = "$(m archives.file_count)" ] || die "archive holds ${count} files, manifest says $(m archives.file_count)"
  archives="passed (${count} files)"
  log "archives decrypted and verified (${count} files)"
fi

cat >"$evidence" <<EOF
restore_test_utc=${run_id}
set=${SET_NAME}
set_created_utc=$(m created_utc)
checksums=passed
decryption=passed
backup_key_version=$(m backup.key_version)
db_plaintext_sha256=passed
pg_restore=passed (exit-on-error, single transaction)
server_version=$(psql_r 'show server_version')
postgres_image=${POSTGRES_IMAGE}
schema_migrations=${migrations%% *}
schema_last_hash=${migrations#* }
public_tables=${tables}
app_role_privileges=passed
app_image=${APP_IMAGE}
app_migrator_noop=${migrator}
archives=${archives}
close_replay=not automated (record manually)
reimport_idempotency=not automated (record manually)
EOF
chmod 0600 "$evidence"

docker rm -f "$container" >/dev/null
trap - EXIT
rm -rf -- "$scratch"
log "PASSED; evidence: ${evidence}"
