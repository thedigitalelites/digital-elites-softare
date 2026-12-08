# syntax=docker/dockerfile:1
#
# Three images come out of this file:
#   runner  the web app (the default target)
#   worker  the background worker: email, reminders, digests and the nightly
#           backup. It carries the PostgreSQL client, because backups use pg_dump.
#   builder used once per release by the "migrate" service to apply migrations.

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 BUILD_STANDALONE=1
RUN npm run build

# The PostgreSQL client must be the same major version as the database server
# (postgres:16 in docker-compose.yml), or newer. Change both together.
FROM node:22-alpine AS worker
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache postgresql16-client && addgroup -S app && adduser -S app -G app
COPY --from=deps --chown=app:app /app/node_modules ./node_modules
COPY --chown=app:app package.json tsconfig.json drizzle.config.ts ./
COPY --chown=app:app drizzle ./drizzle
COPY --chown=app:app scripts ./scripts
COPY --chown=app:app src ./src
USER app
CMD ["npm", "run", "worker"]

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN addgroup -S app && adduser -S app -G app
COPY --from=builder --chown=app:app /app/public ./public
COPY --from=builder --chown=app:app /app/.next/standalone ./
COPY --from=builder --chown=app:app /app/.next/static ./.next/static
USER app
EXPOSE 3000
CMD ["node", "server.js"]
