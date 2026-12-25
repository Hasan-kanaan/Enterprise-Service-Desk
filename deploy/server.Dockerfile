FROM node:24.12.0-bookworm-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/* \
  && npm install --global pnpm@11.9.0
WORKDIR /app
COPY server/package.json server/pnpm-lock.yaml server/pnpm-workspace.yaml ./

FROM base AS build
RUN pnpm install --frozen-lockfile
COPY server/ ./
RUN pnpm exec prisma generate --config prisma7.config.ts && pnpm build

FROM build AS migrate
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy", "--config", "prisma7.config.ts"]

FROM base AS packages
RUN pnpm install --prod --frozen-lockfile

FROM node:24.12.0-bookworm-slim AS server
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates postgresql-common \
  && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
  && apt-get install -y --no-install-recommends postgresql-client-17 \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /data/attachments /data/backups \
  && chown -R node:node /data
WORKDIR /app
ENV NODE_ENV=production
COPY server/package.json ./
COPY --from=packages /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
EXPOSE 8000 9464
CMD ["node", "dist/src/main.js"]
