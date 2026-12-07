# The console runs the Vite dev server: its /context-api and /api/auth proxies
# are the only path the browser has to the daemon, so a static build would not
# work. The image is a snapshot of the checkout at build time.
FROM oven/bun:1 AS deps
WORKDIR /app
COPY . .
# The Vite config aliases react to the root node_modules/react, which only a
# hoisted install produces; a clean isolated install leaves that path empty.
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile --linker=hoisted

FROM oven/bun:1
WORKDIR /app
ENV NODE_ENV=development
COPY --from=deps /app /app
# Vite writes routeTree.gen.ts and its dep cache at startup.
RUN chown -R bun:bun /app

EXPOSE 3001

USER bun
WORKDIR /app/apps/web
CMD ["bun", "run", "dev", "--host", "0.0.0.0"]