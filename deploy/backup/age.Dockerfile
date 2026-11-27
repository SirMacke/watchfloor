# syntax=docker/dockerfile:1
# Minimal `age` image for hosts that cannot install packages (appliance NAS systems).
# backup.sh and restore-test.sh use it when AGE_IMAGE is set. It holds no keys.
#
#   docker buildx build --platform linux/amd64 --load -f deploy/backup/age.Dockerfile \
#     -t watchfloor-age:<tag> deploy/backup
FROM alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f
RUN apk add --no-cache age && age --version
USER 65534:65534
ENTRYPOINT []
CMD ["age", "--version"]
