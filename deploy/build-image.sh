#!/usr/bin/env bash
# Build release images on a trusted workstation and save them for private transfer to a host
# that has no registry access (for example a NAS that loads images with `docker load`).
#
#   deploy/build-image.sh [output-dir]
#
# Needs: a clean checkout of this repository, Docker with buildx (Docker Desktop on Windows or
# macOS, or Docker Engine with the buildx plugin on Linux), git, sha256sum (or shasum), gzip.
# On Windows run it from Git Bash or WSL with Docker Desktop running.
#
# Builds for linux/amd64, tags the images with the commit's short SHA:
#   watchfloor:<sha>         web + migrate (deploy/Dockerfile)
#   watchfloor-age:<sha>     age for backups on hosts without it (deploy/backup/age.Dockerfile)
#   watchfloor-backup:<sha>  the optional Compose `backup` service (deploy/backup/backup.Dockerfile)
# and writes <output-dir>/watchfloor-<sha>.tar.gz with its SHA-256 (.sha256) and the commit and
# image IDs (.txt) next to it. Transfer the files, then on the target: verify the hash,
# `docker load`, and compare the image IDs with `docker image inspect -f '{{.Id}}' watchfloor:<sha>`.
# CI runs this script on every push to main and uploads the three files as a workflow artifact
# (deploy/README.md, "Prebuilt image").
set -Eeuo pipefail

repo="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
cd "$repo"
out="${1:-${repo}/deploy/dist}"
platform="${PLATFORM:-linux/amd64}"

if [ -n "$(git status --porcelain --untracked-files=normal)" ] && [ "${ALLOW_DIRTY:-0}" != 1 ]; then
  echo "build-image: the working tree has uncommitted changes; build from a clean checkout" >&2
  echo "build-image: (ALLOW_DIRTY=1 overrides, for test builds only)" >&2
  exit 1
fi
command -v docker >/dev/null || { echo "build-image: docker is not installed" >&2; exit 1; }
docker buildx version >/dev/null 2>&1 || { echo "build-image: docker buildx is not available" >&2; exit 1; }

sha="$(git rev-parse --short=12 HEAD)"
full_sha="$(git rev-parse HEAD)"
app="watchfloor:${sha}"
age_img="watchfloor-age:${sha}"
backup_img="watchfloor-backup:${sha}"

docker buildx build --platform "$platform" --load --pull \
  --label "org.opencontainers.image.revision=${full_sha}" \
  --label "org.opencontainers.image.source=https://github.com/SirMacke/watchfloor" \
  -f deploy/Dockerfile -t "$app" .
docker buildx build --platform "$platform" --load --pull \
  --label "org.opencontainers.image.revision=${full_sha}" \
  -f deploy/backup/age.Dockerfile -t "$age_img" deploy/backup
docker buildx build --platform "$platform" --load --pull \
  --label "org.opencontainers.image.revision=${full_sha}" \
  -f deploy/backup/backup.Dockerfile -t "$backup_img" deploy/backup

# Sanity checks on what was built: platform, unprivileged user, migrator present.
[ "$(docker image inspect -f '{{.Os}}/{{.Architecture}}' "$app")" = "$platform" ] \
  || { echo "build-image: unexpected platform" >&2; exit 1; }
[ "$(docker image inspect -f '{{.Config.User}}' "$app")" = "1000:1000" ] \
  || { echo "build-image: image does not run as 1000:1000" >&2; exit 1; }
docker run --rm --network none --entrypoint node "$app" -e \
  "require('node:fs').accessSync('/app/migrate/migrations/meta/_journal.json')" \
  || { echo "build-image: migrations missing from the image" >&2; exit 1; }

mkdir -p "$out"
archive="${out}/watchfloor-${sha}.tar.gz"
docker save "$app" "$age_img" "$backup_img" | gzip -n >"${archive}.partial"
mv -f "${archive}.partial" "$archive"
if command -v sha256sum >/dev/null; then hasher=(sha256sum); else hasher=(shasum -a 256); fi
( cd "$out" && "${hasher[@]}" "$(basename "$archive")" >"$(basename "$archive").sha256" )

# The same facts as a file next to the archive (CI uploads all three), for checking on the target.
info="${out}/watchfloor-${sha}.txt"
{
  echo "commit         ${full_sha}"
  echo "app image      ${app}  $(docker image inspect -f '{{.Id}}' "$app")"
  echo "age image      ${age_img}  $(docker image inspect -f '{{.Id}}' "$age_img")"
  echo "backup image   ${backup_img}  $(docker image inspect -f '{{.Id}}' "$backup_img")"
  echo "archive        $(basename "$archive")"
  echo "sha256         $(cut -d' ' -f1 "${archive}.sha256")"
} >"$info"
echo
cat "$info"
echo "info file      ${info}"
