---

title: Installation
description: Requirements, environment files and the commands that start the ctxmoor daemon and console.
---

This page gets a checkout running on your own machine. The daemon is the only
required process; the console, the auth service and the cloud API are optional
layers on top of it.

## Requirements

| Requirement                                               | Needed for                                                                                                                           |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [Bun](https://bun.sh) 1.3.14 (pinned in `packageManager`) | everything                                                                                                                           |
| macOS                                                     | the credential broker and the browser cookie bridge, both of which call `/usr/bin/security` (Keychain). All other code runs on Linux |
| A Postgres database                                       | the auth service and the cloud API. The daemon uses SQLite and needs no Postgres                                                     |
| Rust 1.92+ and Xcode command line tools                   | only the Tauri desktop shell                                                                                                         |

## Install dependencies

```bash
bun install
```

The `postinstall` hook runs `varlock codegen` for `apps/web`, `apps/server`,
`packages/db` and `apps/daemon`. Re-run it after editing any environment schema:

```bash
bun run env:generate
```

## Environment files

Each app declares its variables in `.env.schema`; varlock generates `src/env.ts`
from that schema. The generated file is not meant to be edited by hand — some
apps commit it, others ignore it, but the schema is always the source of truth.
Commit schemas, never commit `.env` files.

`apps/auth` is the exception: it has no `.env.schema` and validates
`process.env` through a committed zod schema in `apps/auth/src/env.ts`.

Bun's automatic env loading is disabled (`env = false` in `bunfig.toml`), so a
`.env` file is not picked up implicitly. Either export the variables in your
shell or pass them explicitly:

```bash
bun --env-file=.env.local run src/index.ts
```

Run standalone tools from the app directory that owns the schema.

## Start the daemon

```bash
CTXMOOR_DATA_DIR=$(mktemp -d) bun run dev:daemon
```

- Binds `127.0.0.1:8787`. The address is a constant in
  `apps/daemon/src/daemon-env.ts`; only the port is configurable.
- Opens (and migrates) `$CTXMOOR_DATA_DIR/ctxmoor.db`, falling back to
  `~/.ctxmoor/ctxmoor.db`.
- Prints the listening URL, database path and — when no owner is bound yet — a
  one-time owner confirmation code, valid for five minutes.

Check it:

```bash
curl http://127.0.0.1:8787/healthz
```

:::caution[Use a throwaway data directory when experimenting]
Owner bindings are immutable. Binding a test account to your real database
permanently locks that database to the test account.
:::

The daemon starts without Postgres, without the auth service and without the
console. `/trpc/*` stays closed until an owner is bound, and `/mcp` stays closed
until you register an agent and issue it a key. See
[Running the daemon](/guides/daemon/) for the full runtime contract.

## Start the console

The console (`apps/web`) requires a signed-in owner, so it needs the auth
service (`apps/auth`) running against Postgres.

1. Create the cloud schema:

   ```bash
   bun run db:push      # or: bun run db:migrate
   ```

2. Start the auth service. `BETTER_AUTH_SECRET` must be at least 32 characters
   (`openssl rand -base64 32`):

   ```bash
   cd apps/auth
   BETTER_AUTH_SECRET=dev-secret-at-least-32-characters-long \
   BETTER_AUTH_URL=http://localhost:3003 \
   CORS_ORIGIN=http://localhost:3001 \
   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/ctxmoor \
   PORT=3003 bun run dev
   ```

3. From the repository root, start the daemon, auth and web together:

   ```bash
   bunx turbo run dev --filter=auth-server --filter=daemon --filter=web
   ```

`apps/web` requires `VITE_SERVER_URL`. `VITE_AUTH_URL` and
`VITE_CTXMOOR_DAEMON_URL` are optional; the daemon URL defaults to
`http://127.0.0.1:8787`. In dev, Vite proxies `/context-api` and `/api/auth` to
the daemon, so the browser talks to a single origin.

The daemon needs `CTXMOOR_DAEMON_AUTH_URL` pointing at your auth instance. It
falls back to `VITE_AUTH_URL`, then to `http://127.0.0.1:3003`.

### Console without cloud login

Set `VITE_CTXMOOR_AUTH_MODE=local` to run the console with no auth service. The
`/context` route skips the Better Auth session and is gated only by the daemon
owner binding; `/login` redirects straight into the console. `VITE_SERVER_URL` is
still compiled in for the cloud-only pages (todos, feedback), which fail without
a server — the console itself does not use them.

On first run, paste the confirmation code the daemon printed into the console to
bind this machine.

### Local ports

| Process               | Port | Where it is set           |
| --------------------- | ---- | ------------------------- |
| daemon                | 8787 | `CTXMOOR_DAEMON_PORT`     |
| web console           | 3001 | `apps/web/vite.config.ts` |
| auth service          | 3003 | `PORT`                    |
| Postgres (container)  | 5432 | `CTXMOOR_POSTGRES_PORT`   |
| cloud API (container) | 3000 | `docker-compose.yml`      |

## Docker Compose stack

`docker-compose.yml` starts Postgres, applies the cloud schema, and runs the
auth service and the console. Every published port is bound to `127.0.0.1`.

```bash
docker compose up -d --build   # postgres, migrate, auth, web
CTXMOOR_DAEMON_ALLOWED_HOSTS=host.docker.internal bun run dev:daemon
```

| Service    | What it does                                                                           |
| ---------- | -------------------------------------------------------------------------------------- |
| `postgres` | `postgres:17-alpine`, data in the `postgres-data` volume                               |
| `migrate`  | one-shot `packages/db/src/migrate.ts`; `auth` waits for it to exit 0                   |
| `auth`     | `apps/auth` on port 3003, healthchecked against `GET /api/health`                      |
| `web`      | the Vite dev server on port 3001, including its `/context-api` and `/api/auth` proxies |

The daemon is not containerised. `DAEMON_HOST` is a `127.0.0.1` constant in
`apps/daemon/src/daemon-env.ts`, so a bridge-network container would bind its own
loopback and be unreachable from the host; the credential broker also needs the
host Keychain, and local discovery needs the host filesystem. Run it natively.

The console container reaches the host daemon through `host.docker.internal`.
Two variables keep the browser and the proxy separate:

- `VITE_CTXMOOR_DAEMON_URL` (default `http://127.0.0.1:8787`) is compiled into the
  client and is what the console prints as the MCP endpoint.
- `CTXMOOR_DAEMON_PROXY_URL` (default `http://host.docker.internal:8787`) is the
  dev-server proxy target, read in `apps/web/vite.config.ts`. It is server-side
  only and is not part of `apps/web/.env.schema`.

The proxy sets `changeOrigin`, so the daemon receives `Host: host.docker.internal`
and its loopback Host guard answers `403 Untrusted host`. Admit that name with
`CTXMOOR_DAEMON_ALLOWED_HOSTS=host.docker.internal` when starting the daemon. The
daemon still binds loopback only; this widens the accepted Host header, not the
listening interface.

Override any default from a gitignored root `.env` or from your shell, for
example when port 8787 is already taken:

```bash
CTXMOOR_DAEMON_PORT=8797 CTXMOOR_DAEMON_ALLOWED_HOSTS=host.docker.internal \
  bun run dev:daemon
CTXMOOR_DAEMON_PROXY_URL=http://host.docker.internal:8797 docker compose up -d web
```

`CTXMOOR_POSTGRES_PORT`, `CTXMOOR_AUTH_PORT` and `CTXMOOR_WEB_PORT` move the
published ports; `CTXMOOR_POSTGRES_USER`, `CTXMOOR_POSTGRES_PASSWORD` and
`CTXMOOR_POSTGRES_DB` set the database credentials.

:::caution[Dev defaults are not secrets]
`BETTER_AUTH_SECRET` falls back to a published placeholder and Postgres to
`ctxmoor`/`ctxmoor`. That is only acceptable because everything is bound to
loopback. Set real values before exposing any of it.
:::

:::note[Cold-cache builds currently fail]
Every image runs `bun install --frozen-lockfile`, and `bun.lock` pins
`https://registry.npmmirror.com/@polar-sh/adapter-utils/-/adapter-utils-1.1.1.tgz`,
which the mirror now answers with 404. A build only succeeds when that tarball is
already in the Bun install cache. This blocks the `server` image too; it is a
lockfile problem, not a Compose problem.
:::

The `web` image is a snapshot of the checkout taken at build time — rebuild to
pick up edits, or run `bun run dev:web` on the host for live reload.

## Cloud surfaces (optional)

`apps/server` is a Vercel entry point: it exports a Hono app and does not listen
on a local port. Running the root `bun run dev` includes it and will log env
errors locally — use the filtered command above instead.

The `server` compose service is kept behind the `cloud` profile
(`docker compose --profile cloud up`). It cannot serve HTTP as written: the
image runs `apps/server/dist/index.mjs`, which only exports the app, so the
container exits and its port-3000 healthcheck never passes. It also needs
`apps/web/.env` and `apps/server/.env` to exist as BuildKit secrets.

Billing and product analytics are optional and switch themselves off when their
credentials are absent. See [Billing and analytics](/guides/billing-analytics/).

## Desktop shell (optional)

```bash
bun run --cwd apps/web desktop:dev     # tauri dev
bun run --cwd apps/web desktop:build   # tauri build
```

Builds are unsigned and un-notarised, and target macOS `app`/`dmg` only.

## Verify your checkout

```bash
bun run verify   # version:check + db:check + check-types + test
bunx biome ci .  # what CI runs
```

`check-types` for `apps/web` runs `vite build` first, so `VITE_SERVER_URL` must be
set. `.github/workflows/ci.yml` supplies placeholder values for every required
variable; the gate type-checks and builds, it never connects to Postgres or a
running auth server.

Cloud migrations are append-only. Never edit an applied migration — add a new
one and run `bun run version:sync` so the generated version constants stay in
step.

## Next steps

- [Concepts](/guides/concepts/) — the vocabulary used across the product.
- [Running the daemon](/guides/daemon/) — env vars, routes, data layout, CLI.
- [MCP tools](/reference/mcp-tools/) — connect an agent and call the gateway.
