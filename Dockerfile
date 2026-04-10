# ---- Builder ----
FROM node:24-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
# Reason (audit F13): --ignore-scripts prevents any postinstall hooks from
# running during the build. Actual MCP has no lifecycle scripts of its own,
# so this only blocks transitive dependency scripts — which are the primary
# supply-chain attack vector in npm.
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts

COPY . ./
RUN npm run build

# ---- Release ----
FROM node:24-alpine AS release

WORKDIR /app

# Reason (audit F13): create a non-root user *before* copying application
# files so everything is owned by root but executed by `mcp`. If the Node
# process is compromised it cannot modify its own code or install packages.
RUN addgroup -S mcp && adduser -S mcp -G mcp

COPY --from=builder /app/package.json ./
COPY --from=builder /app/package-lock.json ./
COPY --from=builder /app/build ./build

ENV NODE_ENV=production

# Reason: @actual-app/api needs a writable temp directory for its SQLite
# data cache. /tmp is writable by all users, so it works under the non-root
# mcp user without any special permissions.
ENV TMPDIR=/tmp

RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --ignore-scripts

# Drop to non-root for all subsequent commands and the entrypoint.
USER mcp

EXPOSE 3000

# Reason (audit F13): lightweight liveness check. The / path returns 400
# without a valid session, which is fine — any non-5xx response means the
# Express server is alive and accepting connections.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:3000/ || exit 1

ENTRYPOINT ["node", "build/index.js"]
