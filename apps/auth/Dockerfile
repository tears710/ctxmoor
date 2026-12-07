# Shared Bun workspace image. The auth service and the one-shot migration job
# both run TypeScript straight from the monorepo, so there is no build step.
FROM oven/bun:1 AS deps
WORKDIR /app
COPY . .
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile

FROM oven/bun:1
WORKDIR /app
ENV NODE_ENV=development
COPY --from=deps /app /app

EXPOSE 3003

USER bun
CMD ["bun", "run", "apps/auth/src/dev.ts"]