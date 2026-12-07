---

title: Running the daemon
description: The ctxmoor daemon's environment, HTTP surface, owner binding, data layout, retention and CLI.
---

The daemon (`apps/daemon`) is the local control plane. It owns a SQLite database,
serves the tRPC control plane to the console, and exposes the MCP gateway to
agents. Entry point: `apps/daemon/src/index.ts`.

## Startup sequence

`startDaemon()` does the following, in order:

1. Opens the SQLite database and applies pending migrations from
   `apps/daemon/drizzle/`. The parent directory is created `0700`; the connection
   runs with `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000` and
   `secure_delete=ON`.
2. Resolves the auth URL and builds the session verifier and the same-origin
   auth proxy.
3. Resolves the secret store (macOS Keychain, or the test-only file vault) and
   the content cipher (env key, or a key file under the data directory).
4. Builds the Hono app and binds `127.0.0.1:<port>`.
5. Runs one retention sweep, then repeats it hourly.

The bind address is the constant `DAEMON_HOST` in
`apps/daemon/src/daemon-env.ts`. There is no configuration that makes the daemon
listen on a public interface.

## Environment

The daemon reads `process.env` directly through `loadEnv()` in
`apps/daemon/src/daemon-env.ts`.

| Variable                         | Default                                       | Meaning                                                                                       |
| -------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `CTXMOOR_DAEMON_PORT`            | `8787`                                        | Listen port (1–65535)                                                                         |
| `CTXMOOR_DATA_DIR`               | `~/.ctxmoor`                                  | Data directory: database, keys, CLI token                                                     |
| `CTXMOOR_DAEMON_DB_PATH`         | `$CTXMOOR_DATA_DIR/ctxmoor.db`                | Explicit database path                                                                        |
| `CTXMOOR_DAEMON_AUTH_URL`        | `VITE_AUTH_URL`, then `http://127.0.0.1:3003` | Better Auth instance used to verify sessions and proxy `/api/auth/*`                          |
| `CTXMOOR_DAEMON_AUTH_TIMEOUT_MS` | `30000`                                       | Auth proxy timeout (1000–120000)                                                              |
| `CTXMOOR_DAEMON_ALLOWED_ORIGINS` | empty                                         | Extra console origins, comma-separated                                                        |
| `CTXMOOR_DAEMON_ALLOWED_HOSTS`   | empty                                         | Tunnel hostnames allowed past the loopback `Host` guard                                       |
| `CTXMOOR_CONTENT_KEY`            | unset                                         | 32-byte base64 or hex content key. Unset means a key file is created under the data directory |
| `CTXMOOR_KEYCHAIN_BACKEND`       | `security`                                    | `security` (macOS Keychain) or `file`. `file` throws unless `NODE_ENV=test`                   |
| `CTXMOOR_TEST_VAULT_DIR`         | `$CTXMOOR_DATA_DIR/test-vault`                | File vault location, test only                                                                |
| `CTXMOOR_MCP_RATE_LIMIT_PER_MIN` | `60`                                          | Per-credential MCP rate limit (1–10000)                                                       |
| `CTXMOOR_QUARANTINE_DAYS`        | `30`                                          | Deleted-source retention, clamped to 1–90                                                     |
| `CTXMOOR_ACTION_DIR`             | `~/.ctxmoor/actions`                          | `file.write` sandbox root                                                                     |
| `CTXMOOR_ACTION_ALLOW_PRIVATE`   | `0`                                           | `1` allows http and private-network webhook targets. Development only                         |
| `CTXMOOR_MAIL_COMMAND`           | unset                                         | Mail bridge command for `email.send`, e.g. `sendmail -i`. Unset disables the adapter          |
| `NODE_ENV`                       | `development`                                 | `development`, `test` or `production`                                                         |

Two caveats worth knowing before you copy variables from `.env.schema`:

- `CTXMOOR_DAEMON_HOST` and `CTXMOOR_DAEMON_DATABASE_PATH` are declared in
  `apps/daemon/.env.schema` but are not read by `loadEnv()`. The host is a
  constant and the database path variable is `CTXMOOR_DAEMON_DB_PATH`.
- `CTXMOOR_CONSOLE_TOKEN` is parsed into the env object, but no route consumes
  it. Console access goes through Better Auth sessions and personal tokens.

`CTXMOOR_ACTION_DIR` defaults to `~/.ctxmoor/actions` even when
`CTXMOOR_DATA_DIR` points somewhere else. Set it explicitly if you want actions
inside a throwaway data directory.

## HTTP surface

| Route          | Auth                                         | Notes                                                                                                                               |
| -------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `GET /healthz` | none                                         | `{ status, service, version, db }`. 200 when the database probe passes, 503 when it does not                                        |
| `ALL /mcp`     | `Authorization: Bearer …`                    | MCP gateway. Only `POST` is accepted; other methods return 405 `DENIED`                                                             |
| `/trpc/*`      | Better Auth session cookie or personal token | Control plane. Closed with 503 when no owner auth is configured, 401 without a session, 403 when the session is not the bound owner |
| `/api/auth/*`  | proxied                                      | Same-origin proxy to the auth service, so the browser can log in without a cross-site cookie                                        |
| anything else  | —                                            | 404 JSON                                                                                                                            |

Every request passes three guards before routing:

- **Host guard** — the request URL hostname and the `Host` header must both be
  loopback (`127.0.0.1`, `localhost`, `::1`) or listed in
  `CTXMOOR_DAEMON_ALLOWED_HOSTS`. Otherwise 403 `Untrusted host`.
- **Origin guard** — `/trpc/*` and `/api/auth/*` echo only trusted origins
  (`http://localhost:3001`, `http://127.0.0.1:3001`, `http://tauri.localhost`,
  `tauri://localhost`, anything matching `http://(localhost|127.0.0.1)(:port)`,
  plus `CTXMOOR_DAEMON_ALLOWED_ORIGINS`). A `POST` without an `Origin` header is
  rejected with 403.
- **Body limit** — 1 MiB. Responses carry `Cache-Control: no-store` and Hono's
  secure headers.

Only `owner.status` and `owner.bind` are reachable before an owner exists.

## Owner binding

The daemon trusts exactly one human owner, identified by the Better Auth user id
returned from the auth service.

- On first start with an unbound database, the daemon prints a one-time
  confirmation code to stdout. It expires after five minutes.
- `owner.bind` accepts that code together with a logged-in session and writes the
  binding. The binding is immutable: there is no unbind or re-bind path.
- After binding, every other procedure requires the session to belong to that
  owner. A different account gets 403 `Owner required`.

This is why experimenting against your real database is a bad idea — see the
warning in [Installation](/guides/installation/).

## Personal tokens

Personal tokens (`ctxmcp_live_…`) are owner credentials for scripts, the CLI and
remote access. They are stored as hashes, carry an expiry and a scope list, and
can be revoked.

On `/trpc/*` the required scope is derived from the request: `GET` needs `read`,
management and distribution mutations need `govern`, other writes need `write`.
A token whose highest scope is below the requirement gets 403 `FORBIDDEN`.

On `/mcp` a personal token gets a read-only tool surface, regardless of the
scopes stored on it. See [MCP tools](/reference/mcp-tools/).

## Remote access

Remote access is opt-in and brings its own tunnel; no tunnel client is bundled.

1. Run your own tunnel to `127.0.0.1:8787`.
2. Add the public hostname to `CTXMOOR_DAEMON_ALLOWED_HOSTS`, otherwise the Host
   guard returns 403.
3. Authenticate with a personal token in the `Authorization` header. Session
   cookies are not a remote access path.

## Data layout

Under `CTXMOOR_DATA_DIR` (default `~/.ctxmoor`):

| Path                  | Contents                                                                                                         |
| --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `ctxmoor.db`          | SQLite database, WAL mode. Document bodies are AEAD ciphertext, never plaintext                                  |
| `keys/content-v1.key` | 32-byte content key, file `0600` in a `0700` directory. Created on first use when `CTXMOOR_CONTENT_KEY` is unset |
| `cli-token`           | Optional personal token the CLI reads. Write it yourself with mode `0600`                                        |
| `test-vault/`         | File secret backend, `NODE_ENV=test` only                                                                        |

Losing `keys/content-v1.key` makes existing ciphertext undecryptable. Back it up
separately from the database, or supply `CTXMOOR_CONTENT_KEY` yourself.

The action sandbox (`~/.ctxmoor/actions` by default) is a separate directory
outside the data dir.

## Retention and deletion

Deleting a source moves it to a deleted quarantine rather than erasing it
immediately. A sweep runs at startup and hourly:

- sources past `CTXMOOR_QUARANTINE_DAYS` (default 30, clamped 1–90) are purged;
- each purge writes a `writeback` evidence row, including failures;
- `secure_delete=ON` overwrites freed cells so purged ciphertext is not left in
  database pages.

Purging removes raw and derived content while keeping a non-content audit
explanation.

## CLI

`apps/daemon/bin/ctxmoor.ts` is a thin client over the same tRPC surface the
console uses. It never opens the database directly.

```bash
cd apps/daemon
bun run cli status
bun run cli agent list
bun run cli pack create --task "review-pr" --scope mcp:github:read
bun run cli pack preview --pack <packId>
bun run cli audit query --trace <traceId>
```

- Base URL: `--url`, then `CTXMOOR_DAEMON_URL`, then `http://127.0.0.1:8787`.
- Auth: `CTXMOOR_TOKEN`, then `<dataDir>/cli-token`. Create a personal token in
  the console first; without one, requests fail with 401.
- `--json` prints raw JSON instead of pretty-printed JSON.
- Run `bun run cli help` for the full group list: `status`, `scan`, `agent`,
  `capability`, `grant`, `pack`, `lease`, `twin`, `source`, `entity`, `ontology`,
  `audit`, `quality`, `feedback`.

## Troubleshooting

| Symptom                                      | Cause                                                                                                 |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 403 `Untrusted host`                         | Request arrived with a non-loopback `Host`. Add the tunnel hostname to `CTXMOOR_DAEMON_ALLOWED_HOSTS` |
| 403 `Untrusted origin`                       | `POST` without `Origin`, or an origin outside the allowlist                                           |
| 503 `Owner authentication is not configured` | The app was built without an owner auth service (tests do this deliberately)                          |
| 503 `Authentication unavailable`             | The auth service could not be reached within `CTXMOOR_DAEMON_AUTH_TIMEOUT_MS`                         |
| 401 on `/trpc/*`                             | No session cookie and no valid personal token                                                         |
| 403 `Owner required`                         | Signed in as a different account than the bound owner                                                 |
| 401 `invalid Agent Key` on `/mcp`            | Missing, unknown or malformed key. A paused agent returns 403 `DENIED` instead                        |
| Tool result `isError: true`                  | A domain refusal. Read `structuredContent.error.code` and the message, not the HTTP status            |

Domain errors map to tRPC codes in two places: `apps/daemon/src/errors.ts`
(`DomainError`) and `apps/daemon/src/routers/errors.ts` (`ContextError`). Most
`DomainError` codes become `PRECONDITION_FAILED` (HTTP 412); the `*_NOT_FOUND`
family becomes `NOT_FOUND`, and `SOURCE_NAME_EXISTS` becomes `CONFLICT`.
`ContextError` has its own table — `DENIED` is `FORBIDDEN`, `INVALID_STATE` is
`CONFLICT`, `PACK_EXPIRED` / `LEASE_EXPIRED` / `TOKEN_BUDGET_EXCEEDED` are
`PRECONDITION_FAILED`. Read the domain message rather than inferring meaning
from the status code.
