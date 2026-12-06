# ctxmoor

This project was created with [Better-T-Stack](https://github.com/AmanVarshney01/create-better-t-stack), a modern TypeScript stack that combines React, TanStack Router, Hono, TRPC, and more.

## Features

- **TypeScript** - For type safety and improved developer experience
- **TanStack Router** - File-based routing with full type safety
- **TailwindCSS** - Utility-first CSS for rapid UI development
- **Shared UI package** - shadcn/ui primitives live in `packages/ui`
- **Hono** - Lightweight, performant server framework
- **tRPC** - End-to-end type-safe APIs
- **Bun** - Runtime environment
- **Drizzle** - TypeScript-first ORM
- **Neon (Lakebase Postgres)** - Database engine
- **Authentication** - Better-Auth
- **Turborepo** - Optimized monorepo build system
- **Biome** - Linting and formatting
- **Tauri** - Build native desktop applications
- **Starlight** - Documentation site with Astro
- **In-app feedback** - Lightweight form with `requestId` idempotency, automatic runtime diagnostics, and an offline retry queue scoped to the signed-in account
- **Searchable settings** - Keyword search (English and Chinese) that filters and jumps to account, appearance, version and feedback sections

## Getting Started

First, install the dependencies:

```bash
bun install
```

## Database Setup

This project uses Neon (Lakebase Postgres) with Drizzle ORM.

1. The repo is linked to a Neon project via `.neon` and `neon.ts`. Pull the branch's connection strings with:

```bash
neon env pull --file apps/server/.env
neon env pull
```

`DATABASE_URL` (pooled) is used by the app; `DATABASE_URL_UNPOOLED` (direct) is used for migrations.

2. Apply migrations to your database:

```bash
bun run db:migrate
```

Note: on networks where local DNS intercepts `*.neon.tech`, `packages/db/src/dns-fix.ts` resolves Neon hosts via DNS-over-HTTPS so connections reach the real endpoints.

Then, run the development server:

```bash
bun run dev
```

Open [http://localhost:3001](http://localhost:3001) in your browser to see the web application.
The API is running at [http://localhost:3000](http://localhost:3000).

## Payments & Analytics

Polar（sandbox）支付与 PostHog 分析均为可选配置：在 `apps/server/.env` 填入 `POLAR_ACCESS_TOKEN` / `POLAR_WEBHOOK_SECRET` / `POLAR_PRODUCT_PRO_ID`，在 `apps/web/.env` 填入 `VITE_POSTHOG_PROJECT_TOKEN`（server 端另有 `POSTHOG_PROJECT_TOKEN`）。登录后访问 `/billing` 使用 checkout 与 customer portal。详见 docs 站点「Polar 支付与 PostHog 分析」指南。

## UI Customization

React web apps in this stack share shadcn/ui primitives through `packages/ui`.

- Change design tokens and global styles in `packages/ui/src/styles/globals.css`
- Update shared primitives in `packages/ui/src/components/*`
- Adjust shadcn aliases or style config in `packages/ui/components.json` and `apps/web/components.json`

### Add more shared components

Run this from the project root to add more primitives to the shared UI package:

```bash
npx shadcn@latest add accordion dialog popover sheet table -c packages/ui
```

Import shared components like this:

```tsx
import { Button } from "@ctxmoor/ui/components/button";
```

### Add app-specific blocks

If you want to add app-specific blocks instead of shared primitives, run the shadcn CLI from `apps/web`.

## Environment Configuration

Each app owns its environment schema in `.env.schema`. Varlock generates `src/env.ts` during installation; run `bun run env:generate` after changing a schema. Commit schemas, and keep secrets in ignored env files or your deployment platform.

Import the generated `ENV` accessor in application code. Shared database and auth packages receive configuration or initialized clients from the application. See [Varlock's monorepo guide](https://varlock.dev/guides/monorepos/).

Bun's automatic env loading is disabled in `bunfig.toml`; the framework integration or server bootstrap loads Varlock. Node deployments must include Varlock and its dependencies alongside the app schema.

Run standalone Node/Bun tools that use Varlock from the owning app directory so they load that app's schema and env files. `env:generate` only generates TypeScript files; it does not initialize environment values in a subsequent command.

## Deployment

### Docker Compose

- Target: server
- Config: `docker-compose.yml` (app Dockerfiles live in `apps/*/Dockerfile`)
- Build images: bun run docker:build
- Start: bun run docker:up
- Logs: bun run docker:logs
- Stop: bun run docker:down

Environment variables are read from each app's `.env` file (baked into web builds for public variables) and overridden in `docker-compose.yml` for container networking.

Docker Compose uses the local `./.data/local.db` file. Run `bun run db:push` before starting the stack.

For more details, see the guide on [Deploying with Docker Compose](https://www.better-t-stack.dev/docs/guides/docker).

## Release & Updates

The product version has a single source: `version` in the root `package.json`. Tauri reads it through `apps/web/src-tauri/tauri.conf.json`, and `bun run version:sync` regenerates `packages/core/src/version.generated.ts` (product, daemon and cloud schema versions) plus the app package versions. `bun run version:check` fails on any drift.

- Compatibility: daemon exposes `GET /version` (`productVersion`, `protocolVersion`, `schemaVersion`, `dbSchemaVersion`, capabilities); server exposes `GET /version`; auth exposes the same fields on `/api/health`. Use `checkCompat` from `@ctxmoor/core` before enabling cross-surface features such as future context sync.
- Desktop build: `TAURI_SIGNING_PRIVATE_KEY=<path-or-key> bun run --cwd apps/web desktop:build`. The updater pubkey lives in `tauri.conf.json`; the private key and password must never be committed. Requires Rust 1.92+ and the Xcode command line tools. Builds are currently unsigned by Apple (internal testing only) until a Developer ID certificate and notarization are available.
- Desktop updater behavior: the app checks 30s after launch (jittered ±20%), then hourly; failed checks retry after 15 minutes, and window focus can trigger a check at most every 30 minutes. New versions download and verify in the background; installing asks for confirmation, warns when AI replies or writes are still in flight, and can be snoozed for 30 minutes or skipped (the last 16 skipped versions are remembered locally).
- Release manifest: `bun run scripts/release-manifest.ts --version <version> --notes "<notes>" [--artifact <platform>=<path>]` writes `dist/release/latest.json` and copies signed artifacts. Upload with `OSS_RELEASE_BUCKET=<bucket> bun run scripts/release-publish.ts` to a dedicated public-read bucket/prefix (default `https://dl.example.com/ctxmoor/latest.json`). Do not put update artifacts behind the password gateway; Tauri cannot complete password prompts.
- Cloud deploy order: apply expand-only migrations (`bun run db:migrate`) before deploying server/auth, then remove old structures in a later release. Migrations are forward-only; roll back with a Neon branch/PITR and the previous deployment instead of down SQL.
- Daemon upgrades replace the installed binary. The daemon is not self-updating and refuses to start when its migration history does not match; clients should treat a schema/version mismatch as "upgrade required" instead of writing.

## Git Hooks and Formatting

- Run checks: `bun run check`

## Project Structure

```
ctxmoor/
├── apps/
│   ├── web/         # Frontend application (React + TanStack Router)
│   ├── docs/        # Documentation site (Astro Starlight)
│   └── server/      # Backend API (Hono, TRPC)
├── packages/
│   ├── ui/          # Shared shadcn/ui components and styles
│   ├── api/         # API layer / business logic
│   ├── auth/        # Authentication configuration & logic
│   └── db/          # Database schema & queries
```

## Available Scripts

- `bun run dev`: Start all applications in development mode
- `bun run build`: Build all applications
- `bun run dev:web`: Start only the web application
- `bun run dev:server`: Start only the server
- `bun run dev:daemon`: Start the local M1 daemon on loopback (defaults to port 8787)
- `bun test packages/core apps/daemon`: Verify M1 contracts, SQLite migrations and isolated HTTP/MCP probes
- `bun run check-types`: Check TypeScript types across all apps
- `bun run db:push`: Push schema changes to database
- `bun run db:generate`: Generate database client/types
- `bun run db:migrate`: Run database migrations
- `bun run db:studio`: Open database studio UI
- `bun run admin:create -- --email <email> --password <password>`: Create an initial admin user
- `bun run check`: Run Biome formatting and linting
- `cd apps/web && bun run desktop:dev`: Start Tauri desktop app in development
- `cd apps/web && bun run desktop:build`: Build Tauri desktop app
- `cd apps/docs && bun run dev`: Start documentation site
- `cd apps/docs && bun run build`: Build documentation site
- `bun run docker:build`: Build the Docker Compose images
- `bun run docker:up`: Build and start the Docker Compose stack
- `bun run docker:logs`: Tail logs from the Docker Compose stack
- `bun run docker:down`: Stop the Docker Compose stack

## Local M1 Foundation

`packages/core` contains strict metadata contracts, permission intersection/narrowing, risk classification and log redaction. `apps/daemon` owns a separate twelve-table SQLite database and append-only audit migrations; it does not reuse the cloud Postgres data plane.

For an isolated development run from the repo root:

```bash
CTXMOOR_DAEMON_DATABASE_PATH=:memory: bun run dev:daemon
```

The same-origin auth proxy defaults to a 30-second timeout. Set `CTXMOOR_DAEMON_AUTH_TIMEOUT_MS` (1,000–120,000) only when a local Better Auth deployment needs a different bound; timeout failures still return only a generic 503.

`/healthz` reports minimal health metadata. Control tRPC calls and `/mcp` currently fail closed: Better Auth owner binding and the real Agent gateway are subsequent M1 tasks, not enabled by a local Owner token. The MCP SDK probe is test-only and does not expose a production tool.

Without an explicit database path, the daemon uses `~/.ctxmoor/ctxmoor.db`. New files are private; existing unversioned or unrelated databases are refused rather than altered. Tests use memory or temporary directories, never real Keychain credentials. The current Hono CLI requires Node hooks unavailable in Bun 1.3.14; HTTP validation uses `app.request()` and real loopback lifecycle tests instead.

## Better Auth Schema Generation

After changing auth plugins or schema options, run `bun run auth:generate` from the project root. The script runs the Better Auth CLI through `varlock run` from the owning app directory, loading the auth instance from `src/services.ts`. Review the schema changes, then use your ORM's migration workflow to apply them.
