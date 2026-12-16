# Self-hosted sync as a container (Bun). Multi-arch: works on arm64 (Raspberry Pi) and amd64.
#   docker build -t notion-intervals-sync .
#   docker run -p 8080:8080 --env-file .dev.vars notion-intervals-sync

# Install production deps with pnpm so the lockfile is honoured (Bun doesn't read pnpm-lock.yaml).
FROM docker.io/library/node:22-alpine AS deps
WORKDIR /app
RUN npm install -g --no-update-notifier pnpm@12.29.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile --config.node-linker=hoisted

FROM docker.io/oven/bun:1-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    # Read-only root filesystem in Kubernetes: don't try to write Bun's transpiler cache.
    BUN_RUNTIME_TRANSPILER_CACHE_PATH=0
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
USER bun
EXPOSE 8080
CMD ["bun", "src/server.ts"]
