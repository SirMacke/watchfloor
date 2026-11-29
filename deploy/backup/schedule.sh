#!/usr/bin/env bash
# Entry point of the Compose `backup` service (backup.Dockerfile installs it as `watchfloor-backup`).
# It runs backup.sh with DB_ACCESS=libpq: no Docker socket, no host cron.
#
#   watchfloor-backup schedule   take a set every day at BACKUP_AT (local time, TZ); the service's command
#   watchfloor-backup once       take one set now and exit with backup.sh's status
#   watchfloor-backup next       print when the next scheduled set would be taken
#   watchfloor-backup health     the healthcheck: fails while the last attempt failed
#
# Configuration (environment, set by docker-compose.yml from .env):
#   BACKUP_AT          HH:MM, 24-hour, local time (default: 03:30)
#   BACKUP_ON_START    1 = also take a set as soon as the service starts (default: 0)
#   BACKUP_ROOT, AGE_RECIPIENTS, ARCHIVE_DIR, PG* and the rest: passed through to backup.sh
set -Eeuo pipefail

BACKUP_AT="${BACKUP_AT:-03:30}"
BACKUP_SCRIPT="${BACKUP_SCRIPT:-/opt/watchfloor/backup.sh}"
STATUS_FILE="${BACKUP_STATUS_FILE:-/tmp/watchfloor-backup.status}"

log() { printf 'backup-schedule: %s\n' "$*"; }
fail() { printf 'backup-schedule: %s\n' "$*" >&2; exit "${2:-2}"; }

valid_time() { [[ "$BACKUP_AT" =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]]; }

# Epoch seconds of the next BACKUP_AT after now. A time that does not exist on a day (skipped by a
# daylight-saving change) moves one hour later.
next_run() {
  local now day t hour
  now="$(date +%s)"
  for day in today tomorrow; do
    if ! t="$(date -d "${day} ${BACKUP_AT}" +%s 2>/dev/null)"; then
      hour=$(( (10#${BACKUP_AT%%:*} + 1) % 24 ))
      t="$(date -d "${day} $(printf '%02d' "$hour"):${BACKUP_AT#*:}" +%s)"
    fi
    if [ "$t" -gt "$now" ]; then printf '%s\n' "$t"; return; fi
  done
}

preflight() {
  valid_time || fail "BACKUP_AT must be HH:MM (24-hour), got: ${BACKUP_AT}"
  [ -n "${AGE_RECIPIENTS:-}" ] || fail "AGE_RECIPIENTS is empty. Create an age key pair on your own computer (not this server): \
age-keygen -o watchfloor-backup.key, keep that file in your password manager, and put the public key it prints \
(age1...) in deploy/.env as AGE_RECIPIENTS. Then: docker compose up -d"
  [ -d "${BACKUP_ROOT:-}" ] || fail "BACKUP_ROOT is not a directory: ${BACKUP_ROOT:-unset}"
  [ -w "$BACKUP_ROOT" ] || fail "cannot write to ${BACKUP_ROOT} as UID $(id -u). On the host, give the backups folder \
(WATCHFLOOR_BACKUPS, default deploy/backups) to that user: sudo chown $(id -u):$(id -g) <folder> && sudo chmod 700 <folder>"
}

child=""
on_term() {
  # Let a running backup.sh clean up its unfinished set (its EXIT trap) before the container stops.
  if [ -n "$child" ]; then kill -TERM "$child" 2>/dev/null || true; wait "$child" 2>/dev/null || true; fi
  log "stopped"
  exit 0
}

run_once() {
  local rc=0
  bash "$BACKUP_SCRIPT" &
  child=$!
  wait "$child" || rc=$?
  child=""
  if [ "$rc" = 0 ]; then
    printf 'ok %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$STATUS_FILE"
  else
    printf 'failed %s exit=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$rc" >"$STATUS_FILE"
  fi
  return "$rc"
}

case "${1:-schedule}" in
  once)
    preflight
    trap on_term TERM INT
    run_once
    ;;
  next)
    valid_time || fail "BACKUP_AT must be HH:MM (24-hour), got: ${BACKUP_AT}"
    date -d "@$(next_run)" '+%Y-%m-%d %H:%M %Z'
    ;;
  health)
    if [ -f "$STATUS_FILE" ] && grep -q '^failed' "$STATUS_FILE"; then cat "$STATUS_FILE"; exit 1; fi
    exit 0
    ;;
  schedule)
    preflight
    trap on_term TERM INT
    log "one encrypted set every day at ${BACKUP_AT} (${TZ:-UTC}) into ${BACKUP_ROOT}, newest ${BACKUP_RETENTION:-14} kept"
    if [ "${BACKUP_ON_START:-0}" = 1 ]; then run_once || log "backup failed; next attempt at the next scheduled time"; fi
    while true; do
      target="$(next_run)"
      log "next set at $(date -d "@${target}" '+%Y-%m-%d %H:%M %Z')"
      # Short sleeps, so a suspended host (a laptop) catches up on wake and TERM is handled promptly.
      while now="$(date +%s)"; [ "$now" -lt "$target" ]; do
        sleep "$(( target - now < 60 ? target - now : 60 ))" &
        wait $! || true
      done
      run_once || log "backup failed; next attempt at the next scheduled time"
    done
    ;;
  *)
    fail "usage: watchfloor-backup [schedule|once|next|health]"
    ;;
esac
