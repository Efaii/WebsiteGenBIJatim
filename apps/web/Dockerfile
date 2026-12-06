# syntax=docker/dockerfile:1.7
# NEXT_PUBLIC_API_URL is baked into the client build. SITE_URL is set for build-time
# metadata and must also be supplied to the runtime container by Compose.
# Server-only API_URL is supplied at container runtime by Compose.
FROM node:22-bookworm-slim AS deps
WORKDIR /workspace
COPY package.json package-lock.json turbo.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/api/package.json apps/api/package.json
COPY packages/types/package.json packages/types/package.json
RUN --mount=type=cache,target=/root/.npm \
    npm ci

FROM deps AS build
ARG NEXT_PUBLIC_API_URL=https://example.invalid/api
ARG SITE_URL=https://example.invalid
ARG NEXT_PUBLIC_NEWS_PREVIEW=0
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL SITE_URL=$SITE_URL NEXT_PUBLIC_NEWS_PREVIEW=$NEXT_PUBLIC_NEWS_PREVIEW API_URL=$NEXT_PUBLIC_API_URL
COPY tsconfig.json ./
COPY packages/types packages/types
COPY apps/web apps/web
RUN --mount=type=cache,target=/workspace/apps/web/.next/cache \
    npm run build --workspace=@repo/types \
 && npm run build --workspace=@repo/web \
 && node -e "const fs=require('fs');const p='apps/web/.next/standalone/apps/web/server.js';if(!fs.existsSync(p))throw new Error('Next standalone output missing: ' + p);"

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 API_URL=http://api:5000/api SITE_URL=https://example.invalid
WORKDIR /workspace/apps/web
COPY --from=build --chown=node:node /workspace/apps/web/.next/standalone/node_modules /workspace/node_modules
COPY --from=build --chown=node:node /workspace/apps/web/public ./public
COPY --from=build --chown=node:node /workspace/apps/web/.next/standalone/apps/web ./
COPY --from=build --chown=node:node /workspace/apps/web/.next/static ./.next/static
USER node
EXPOSE 3000
CMD ["node", "server.js"]
