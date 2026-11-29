# syntax=docker/dockerfile:1
# Build context is the repository root:
#   docker buildx build --platform linux/amd64 --load -f deploy/Dockerfile -t watchfloor:<tag> .
# What enters the context is allowlisted in deploy/Dockerfile.dockerignore.
#
# One image serves two roles:
#   default command   the web server (Nitro node-server output)
#   migrate command   `node migrate/migrate.mjs`: applies packages/db/migrations with the
#                     migration role and provisions the app role (deploy/migrate/README.md)
# Base images are pinned by digest. Update tag and digest together.

ARG NODE_IMAGE=node:22.22.1-alpine3.22@sha256:9f96f09f127f06feaff1e7faa4a34a3020cf5c1138c988782e59959641facabe

FROM ${NODE_IMAGE} AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    NUXT_TELEMETRY_DISABLED=1
WORKDIR /repo
RUN corepack enable

# Download dependencies from the lockfile alone, so this layer is reused until it changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm fetch

COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline
RUN NODE_ENV=production pnpm --filter @watchfloor/web build

# Migrator: the SQL migrations plus the two runtime packages it needs, with pnpm's symlinks
# resolved (cp -L), so nothing points back into the build stage. Neither package has
# runtime dependencies of its own.
RUN mkdir -p /out/migrate/node_modules && \
    cp -RL packages/db/node_modules/drizzle-orm packages/db/node_modules/postgres /out/migrate/node_modules/ && \
    cp -R packages/db/migrations /out/migrate/migrations && \
    cp deploy/migrate/migrate.mjs /out/migrate/migrate.mjs && \
    printf '{"type":"module","private":true}\n' > /out/migrate/package.json && \
    test -f /out/migrate/migrations/meta/_journal.json


FROM ${NODE_IMAGE} AS runtime
# Nitro's node-server output is self-contained: no package manager or source in this image.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    NUXT_TELEMETRY_DISABLED=1
WORKDIR /app
# Files stay root-owned and read-only to the app user; the container needs no writable path
# except the /tmp tmpfs that Compose mounts.
COPY --from=build /repo/apps/web/.output ./
COPY --from=build /out/migrate ./migrate
# Mount point of the archive volume, owned by the app user: a new named volume takes this ownership.
# Without it Docker creates the volume root-owned and archiving an import fails.
RUN mkdir -p /data/archive && chown 1000:1000 /data/archive && chmod 0700 /data/archive
# Unprivileged numeric user (node in the base image), so Kubernetes-style runAsNonRoot
# checks and `docker run --user` comparisons work without a passwd lookup.
USER 1000:1000
EXPOSE 3000

# Loopback-only readiness endpoint (apps/web/server/routes/_ready.get.ts). It needs no
# Access token and answers 404 to anything that is not this container talking to itself.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/_ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

CMD ["node", "server/index.mjs"]
