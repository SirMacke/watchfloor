# syntax=docker/dockerfile:1
# Build context is the repository root:
#   docker build -f deploy/Dockerfile -t watchfloor-web .
# What enters the context is allowlisted in deploy/Dockerfile.dockerignore.

FROM node:22-alpine AS build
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


FROM node:22-alpine AS runtime
# Nitro's node-server output is self-contained: no package manager or source in this image.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    NUXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/.output ./
USER node
EXPOSE 3000

# Loopback-only readiness endpoint (apps/web/server/routes/_ready.get.ts). It needs no
# Access token and answers 404 to anything that is not this container talking to itself.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/_ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

CMD ["node", "server/index.mjs"]
