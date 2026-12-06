# syntax=docker/dockerfile:1.7
# Root context keeps npm workspace links; all dependencies install inside Linux.
FROM node:22-bookworm-slim AS deps
WORKDIR /workspace
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json turbo.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/types/package.json packages/types/package.json
COPY apps/api/prisma apps/api/prisma
RUN --mount=type=cache,target=/root/.npm \
    npm ci

# Production deps depend ONLY on lockfile + prisma schema, never on app source.
# Edits in apps/api/src/** therefore reuse this cached layer completely.
FROM deps AS production-deps
RUN npm prune --omit=dev --workspace=api --workspace=@repo/types \
 && npx prisma generate --schema apps/api/prisma/schema.prisma \
 && mkdir -p apps/api/node_modules \
 && npm cache clean --force

FROM deps AS build
COPY tsconfig.json ./
COPY packages/types packages/types
COPY apps/api apps/api
RUN npx prisma generate --schema apps/api/prisma/schema.prisma \
 && npm run build --workspace=@repo/types \
 && npm run build --workspace=api

FROM node:22-bookworm-slim AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /data/public /data/private /workspace/apps/api /workspace/packages/types /workspace/scripts \
 && chown -R node:node /data /workspace
ENV NODE_ENV=production PORT=5000
WORKDIR /workspace/apps/api
COPY --from=production-deps --chown=node:node /workspace/node_modules /workspace/node_modules
COPY --from=production-deps --chown=node:node /workspace/apps/api/node_modules /workspace/apps/api/node_modules
COPY --from=production-deps --chown=node:node /workspace/apps/api/package.json ./package.json
COPY --from=production-deps --chown=node:node /workspace/apps/api/prisma ./prisma
COPY --from=build --chown=node:node /workspace/packages/types /workspace/packages/types
COPY --from=build --chown=node:node /workspace/apps/api/dist ./dist
COPY --chown=node:node scripts/check-migration-mode.mjs scripts/check-schema-readiness.mjs /workspace/scripts/
USER node
EXPOSE 5000
CMD ["node", "dist/index.js"]
