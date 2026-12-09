# ctxmoor

A local-first context and capability control plane for AI agents.

You already run agents — Claude Code, Codex, Qoder, Cursor. Each one keeps its own
skills, MCP servers, credentials and memory, and none of them can tell you what
they were actually allowed to read. ctxmoor sits beside them on your own machine
and answers that question: it registers capabilities at fixed versions, grants
them per agent and per tool, assembles a minimal context pack for a task, and
records every load, call, refusal and write-back as replayable evidence.

It does not run your agents, train models, or replace your editor. It owns the
authorization and evidence layer underneath them.

> **Status: pre-release.** The local daemon and console are implemented and
> covered by an automated gate (`bun run verify`). There is no release artifact
> yet, and several capabilities are macOS-only. Read
> [Known limitations](#known-limitations) before relying on it.
>
> **Under active development.** Interfaces, schemas and CLI surfaces can change
> without notice. If you share the same need, you are welcome to join in — open
> an issue to discuss the direction before sending large changes.
> 项目仍在进行中，欢迎有共同需求的同学一起共创：先开 issue 聊聊方向，再动手改代码。
>
> Licensed under [Apache-2.0](./LICENSE).

## Demo

An 80-second walkthrough of the console: scan the machine, ingest sources, compile
a task pack, review a pending G3 action, and replay the audit trail.

[![Watch the demo](./assets/screenshots/overview.png)](./assets/demo/demo.mp4)

The video is committed at [`assets/demo/demo.mp4`](./assets/demo/demo.mp4)
(1280×720, 1.2 MB, no audio). Screenshots and video come from a throwaway demo
database seeded by a read-only scan; no document bodies are shown.

## What it does

The product loop, end to end:

1. **Select** — you pick a source and an explicit scope. Nothing is selected by default.
2. **Retain** — raw content is encrypted before it touches disk, versioned as an
   immutable snapshot with a hash, source version and retention policy.
3. **Understand** — entities, events and claims are normalized. Facts, inferences
   and pending-review claims stay separate; an agent's self-report never becomes a fact.
4. **Assemble** — a context pack is compiled for one `taskId` with a token budget,
   evidence references and a preview fingerprint.
5. **Consume** — an agent calls the MCP gateway inside a short-lived lease. Every
   call re-checks the intersection of context scope, capability grant, tool grant,
   credential scope and action policy. If any layer is empty, the call is refused.
6. **Feedback** — adoption, conflict and correction are recorded separately from
   the agent's own claims.
7. **Revoke / delete** — revocation takes effect on the next call. Deletion removes
   raw and derived content while keeping a non-content audit explanation.

## Screenshots

Every capability below is a real screen from the demo dataset.

**Get started**

| Overview                                                                                                | Onboarding                                                                                                           |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| ![Today: agents, active packs, pending approvals and runtime leases](./assets/screenshots/overview.png) | ![Four-step activation: scan, confirm scopes, compile a pack, connect an agent](./assets/screenshots/onboarding.png) |

**Ingest**

| Sources                                                                                                         | Knowledge bases                                                                                                            |
| --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| ![Auto-discovered sources with a read-only scan and encrypted sync](./assets/screenshots/knowledge-sources.png) | ![Six knowledge-base providers: Obsidian, DingTalk, Feishu, QMind, Bailian, ima](./assets/screenshots/knowledge-bases.png) |
| ![Lazy home-directory tree with per-folder opt-in](./assets/screenshots/local-files.png)                        | ![IM bridge reusing local DingTalk, Feishu and WeChat sessions](./assets/screenshots/im.png)                               |

**Inventory and agents**

| Skills and MCP                                                                                  | Capability registry                                                                                        |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| ![What each local agent actually has installed, read-only](./assets/screenshots/skills-mcp.png) | ![Grant matrix: allow, read-only, draft or deny per agent and tool](./assets/screenshots/capabilities.png) |
| ![Per-agent keys, leases and recent calls](./assets/screenshots/agents.png)                     | ![Evidence-backed entity graph with deterministic relations](./assets/screenshots/ontology.png)            |
| ![Identity merge candidates across sources, review-only](./assets/screenshots/identity.png)     | ![Pack quality: coverage, conflict, failure and cost](./assets/screenshots/quality.png)                    |

**Authorization**

| Context packs                                                                                  | Twins                                                                                                |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| ![Task-scoped minimum context with a token budget and preview](./assets/screenshots/packs.png) | ![A twin applies one pack with a narrower scope and its own persona](./assets/screenshots/twins.png) |
| ![Approval center: G1 auto, G2 tagged, G3 human approval](./assets/screenshots/governance.png) | ![Remote access through a user-supplied tunnel and scoped token](./assets/screenshots/remote.png)    |

**Evidence**

| Audit replay                                                                              | Redacted export                                                                                       |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| ![Every allow and deny with the full authorization chain](./assets/screenshots/audit.png) | ![Export packages contain paths, hashes and versions, never bodies](./assets/screenshots/exports.png) |

## Architecture

```mermaid
flowchart LR
	subgraph machine["Your machine — loopback only"]
		direction TB
		console["Console<br/>React + TanStack Router<br/>browser or Tauri"]
		daemon["ctxmoor daemon<br/>Bun + Hono · 127.0.0.1:8787"]
		trpc["tRPC control plane<br/>/trpc and same-origin proxy"]
		gateway["MCP gateway<br/>/mcp · Streamable HTTP"]
		broker["Credential broker<br/>Keychain locators, never plaintext"]
		adapters["Source and knowledge adapters<br/>local tree · Obsidian · ima<br/>DingTalk · Feishu · QMind · Bailian<br/>agent session logs"]
		db[("SQLite<br/>owner binding · encrypted content<br/>versions · leases · audit")]
		daemon --- trpc
		daemon --- gateway
		daemon --- broker
		daemon --- adapters
		daemon --- db
	end

	subgraph cloud["Optional cloud services"]
		auth["Better Auth<br/>human sessions"]
		api["Cloud API<br/>AI proxy · version endpoint"]
	end

	agents["AI agents<br/>Claude Code · Codex · Qoder"] -->|"Bearer agent key"| gateway
	console -->|"tRPC"| trpc
	console -.->|"sign-in"| auth
	daemon -.->|"verify session"| auth
	console -.->|"rewrites"| api
```

The daemon is the only component that touches your files, the Keychain and the
local database. It binds loopback and owns a separate SQLite database; the cloud
is optional and holds no context data. Agents reach it through the MCP gateway
with an agent key, never through the console's tRPC surface.

## Repository layout

```
apps/
  daemon/    Local daemon: loopback HTTP, tRPC control plane, MCP gateway, SQLite
  web/       React console (TanStack Router) and Tauri desktop shell
  auth/      Better Auth server (human login, sessions)
  server/    Cloud API: AI proxy and version endpoint (Vercel entry)
  docs/      Documentation site (Astro Starlight)
packages/
  core/      Shared contracts: permissions, risk, packs, leases, audit, redaction
  db/        Cloud Postgres schema and migrations (Drizzle)
  api/       Cloud tRPC routers
  auth/      Auth configuration shared by cloud surfaces
  ui/        Shared shadcn/ui primitives and design tokens
  config/    Shared TypeScript and tooling configuration
design/      Product specification, architecture and acceptance ledgers
```

The daemon owns a **separate SQLite database** and never reuses the cloud Postgres
data plane. There is currently no sync between them.

## Requirements

- [Bun](https://bun.sh) 1.3.14 (pinned in `packageManager`)
- macOS for the credential broker and the browser cookie bridge — both use the
  macOS Keychain. Everything else runs on Linux.
- A Postgres database and a Better Auth instance if you want to sign in to the
  console. The daemon itself does not need them to start. Set
  `VITE_CTXMOOR_AUTH_MODE=local` to run the console without cloud login; access
  is then gated by the daemon owner binding alone.
- Rust 1.92+ and Xcode command line tools only for the Tauri desktop build.

## Quickstart

```bash
bun install            # postinstall generates env accessors via varlock
bun run env:generate   # re-run after editing any .env.schema
```

Each app owns its environment schema in `.env.schema`; varlock generates
`src/env.ts` from it. Commit schemas, never commit `.env` files. Bun's automatic
env loading is disabled in `bunfig.toml`, so run standalone tools from the owning
app directory.

### Daemon only

```bash
CTXMOOR_DATA_DIR=$(mktemp -d) bun run dev:daemon
```

Defaults: binds `127.0.0.1:8787`, database at `$CTXMOOR_DATA_DIR/ctxmoor.db`
(falls back to `~/.ctxmoor/ctxmoor.db`).

- `GET /healthz` — minimal health metadata
- `ALL /mcp` — MCP gateway (Streamable HTTP)
- `/trpc/*` — control plane; closed unless a Better Auth owner is bound
- `/api/auth/*` — same-origin auth proxy

> **Use a throwaway data directory when experimenting.** Owner bindings are
> immutable. Binding a test account to your real database will permanently lock
> that database to the test account.

### Full local stack

The console requires a signed-in owner, so you also need `apps/auth` running
against a Postgres database. Either run everything on the host:

```bash
bunx turbo run dev --filter=auth-server --filter=daemon --filter=web
```

`apps/auth` requires `DATABASE_URL`, `BETTER_AUTH_SECRET` (≥32 chars) and
`CORS_ORIGIN`. `apps/web` requires `VITE_SERVER_URL`. The daemon needs
`CTXMOOR_DAEMON_AUTH_URL` pointing at your auth instance.

…or let Compose bring up Postgres, the cloud schema, auth and the console, and
run only the daemon on the host:

```bash
docker compose up -d --build   # postgres, migrate, auth, web — all on 127.0.0.1
CTXMOOR_DAEMON_ALLOWED_HOSTS=host.docker.internal bun run dev:daemon
```

The daemon stays on the host: it binds `127.0.0.1` only, and needs the host
Keychain and filesystem. The console container reaches it through
`host.docker.internal`, which is why the daemon has to admit that Host header.
See the [installation guide](./apps/docs/src/content/docs/guides/installation.md)
for the port and credential overrides.

On first run the daemon prints a one-time owner confirmation code to stdout
(valid 5 minutes). Paste it into the console to bind this machine.

`apps/server` is a Vercel entry point: it exports a Hono app and does not listen
on a local port. Running the root `bun run dev` includes it and will log env
errors locally — use the filtered command above instead. Its Compose service is
kept behind the `cloud` profile for the same reason.

## Connecting an agent

Register an agent in the console, then point its MCP client at the gateway with
the issued key:

```json
{
	"mcpServers": {
		"ctxmoor": {
			"type": "http",
			"url": "http://127.0.0.1:8787/mcp",
			"headers": { "Authorization": "Bearer <agent-key>" }
		}
	}
}
```

Codex uses TOML instead:

```toml
[mcp_servers.ctxmoor]
url = "http://127.0.0.1:8787/mcp"

[mcp_servers.ctxmoor.headers]
Authorization = "Bearer <agent-key>"
```

The gateway exposes 14 tools: `capability.search`, `capability.request`,
`context.pack`, `context.sources`, `context.memory`, `context.search`,
`context.answerable`, `context.feedback`, `action.request`, `action.status`,
`ontology.search`, `ontology.get`, `ontology.neighbors`, `ontology.stats`.

Personal tokens currently expose a **read-only subset**; write and govern scopes
are stored on the token but not yet served. Agent keys use the full lease-based
surface.

## Deployment

The repository carries no production hostnames.

- **Console (Vercel)**: `apps/web/vercel.mjs` builds the rewrites from
  `CTXMOOR_AUTH_ORIGIN` and `CTXMOOR_API_ORIGIN` (falling back to `VITE_AUTH_URL`
  and `VITE_SERVER_URL`). The build fails if neither is set, rather than shipping
  rewrites that point nowhere.
- **Desktop (Tauri)**: `bun run desktop:build` injects the updater endpoint from
  `CTXMOOR_UPDATER_ENDPOINT`. Without it the bundle ships with no update endpoint
  and the build logs a warning.
- **Release manifest**: `scripts/release-manifest.ts` takes `--base-url` or
  `CTXMOOR_RELEASE_BASE_URL`.
- **Analytics**: PostHog is off until the visitor allows it in the consent
  banner. Without a token the banner never appears and nothing is sent.

## Verification

```bash
bun run verify   # version:check + db:check + check-types + test
bun run check    # Biome format + lint (writes)
bunx biome ci .  # what CI runs
```

`check-types` for `apps/web` runs `vite build` first, so `VITE_SERVER_URL` must be
set. CI supplies placeholder values for every required variable.

Migrations are **append-only**. Never edit an applied migration; add a new one and
run `bun run version:sync` so generated version constants stay in step.

This project distinguishes "implemented", "automatically tested",
"browser-verified", "verified on a real machine" and "done". A screenshot or a
mocked response is not evidence that a loop closed. See
[CONTRIBUTING.md](./CONTRIBUTING.md).

## Security model

- The daemon binds loopback only. Remote access is an explicit opt-in through a
  user-supplied tunnel plus a scoped personal token; no tunnel client is bundled.
- Credentials are held as Keychain locators. Plaintext is never returned to the
  UI, written to the database, or logged.
- Audit writes are synchronous and fail closed: if the append fails, the call is
  refused.
- Actions execute only after approval. `file.write` is sandboxed with realpath
  escape checks; `webhook.post` is https-only with DNS-rebind and private-IP
  blocking. Ambiguous side effects are recorded as `unknown` and never retried.
- Error codes are mapped in two places. `DomainError` becomes `NOT_FOUND` for
  the ten `*_NOT_FOUND` codes, `CONFLICT` for `SOURCE_NAME_EXISTS`, and
  `PRECONDITION_FAILED` (HTTP 412) otherwise (`apps/daemon/src/errors.ts`).
  Service-layer `ContextError` has its own table — `BAD_REQUEST`, `CONFLICT`,
  `FORBIDDEN`, `PRECONDITION_FAILED`, `INTERNAL_SERVER_ERROR`
  (`apps/daemon/src/routers/errors.ts`). Read the error code and message, not the
  HTTP status.

Report vulnerabilities privately — see [SECURITY.md](./SECURITY.md).

## Known limitations

| Area              | Limitation                                                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Platform          | Credential broker and cookie bridge are macOS-only; the `file` secret backend is test-only                                                               |
| Desktop           | Tauri builds are unsigned and un-notarized; macOS `app`/`dmg` targets only                                                                               |
| Cloud             | No daemon↔cloud sync. The cloud provides auth, billing and an AI proxy only                                                                              |
| Knowledge sources | Obsidian and ima are self-contained; DingTalk, Feishu, QMind and Bailian need their own CLI or API key                                                   |
| Actions           | Three adapters (`file.write`, `webhook.post`, `email.send`); `email.send` needs an external mail bridge                                                  |
| Sharing           | Export packages are preview-only; `exports.share` records an audit entry but does not deliver                                                            |
| Personal tokens   | MCP write/govern scopes are not served yet                                                                                                               |
| Tests             | No browser or end-to-end tests; the console UI has no component tests                                                                                    |
| Distribution      | The daemon is not published as a package and is not containerised; Compose covers Postgres, auth and the console                                         |
| Dependencies      | `bun.lock` pins a China-mirror tarball that now 404s (`@polar-sh/adapter-utils@1.1.1`); cold-cache installs and Docker builds fail until it is re-locked |

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) and
[CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md). The specification lives in
`design/ow-context-platform/`.

## License

[Apache-2.0](./LICENSE).
