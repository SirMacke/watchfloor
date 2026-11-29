# syntax=docker/dockerfile:1
# Image of the optional Compose `backup` service (docker-compose.yml, profile "backup"): backup.sh with
# DB_ACCESS=libpq and a small daily scheduler (schedule.sh), age and the Postgres 17 client. It needs no
# Docker socket and holds no keys: only the age public key reaches it, through the environment.
#
#   docker compose --profile backup build backup
#
# Base pinned by digest (the same Alpine as age.Dockerfile). The client major is pinned by package name:
# pg_dump must be at least the server's major version (Postgres 17 in docker-compose.yml).
FROM alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f
# GNU coreutils, findutils and tar: backup.sh uses realpath -e, mv -T, sync -f and find -printf.
RUN apk add --no-cache bash coreutils findutils tar tzdata age postgresql17-client \
 && age --version && pg_dump --version
COPY --chmod=0555 backup.sh /opt/watchfloor/backup.sh
COPY --chmod=0555 schedule.sh /usr/local/bin/watchfloor-backup
# Mount points owned by the service's user (the web app's UID, which owns the archive files). A new named
# volume mounted here takes this ownership.
RUN mkdir -p /backups /data/archive && chown 1000:1000 /backups /data/archive && chmod 0700 /backups
USER 1000:1000
ENTRYPOINT []
CMD ["watchfloor-backup", "schedule"]
