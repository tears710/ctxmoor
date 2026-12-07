---

title: Security model
description: Network boundaries, authentication, authorization intersection, secret storage, encryption at rest, action sandboxes and audit integrity.
---

ctxmoor assumes the machine it runs on is trusted and the agents calling it are
not. An agent is a client with a key, a lease and no ability to widen its own
authorization. This page describes the boundaries that enforce that, and where
they stop.

Report vulnerabilities privately — see `SECURITY.md` in the repository root.

## Network boundary

The daemon binds `127.0.0.1` only. The address is a constant
(`DAEMON_HOST` in `apps/daemon/src/daemon-env.ts`), not a configuration value.

Every request passes:

- **Host guard** — both the request URL hostname and the `Host` header must be
  loopback or explicitly listed in `CTXMOOR_DAEMON_ALLOWED_HOSTS`. Otherwise 403
  `Untrusted host`. This is what stops a DNS-rebound public hostname from
  reaching the loopback daemon.
- **Origin guard** — `/trpc/*` and `/api/auth/*` accept only trusted console
  origins (loopback dev origins, the Tauri origins, plus
  `CTXMOOR_DAEMON_ALLOWED_ORIGINS`). A `POST` without an `Origin` header is
  rejected, so a form post from another site cannot ride a session cookie.
- **CORS** — the allowlist is echoed, never `*`, and credentials are allowed only
  for those origins.
- **Body limit** — 1 MiB.
- **Headers** — Hono `secureHeaders()` and `Cache-Control: no-store` on every
  response.

Remote access is opt-in: you run your own tunnel, allowlist its hostname, and
authenticate with a personal token. No tunnel client is bundled, and session
cookies are not a remote path.

## Authentication

**Owner.** Exactly one human owner per database, identified by the Better Auth
user id. Binding requires a logged-in session plus a one-time code printed to
stdout at first start, valid five minutes, compared in constant time. The
binding is immutable — there is no unbind or re-bind. Every control-plane
procedure except `owner.status` and `owner.bind` requires the bound owner.

**Sessions.** The daemon verifies sessions against the auth service
(`CTXMOOR_DAEMON_AUTH_URL`) and proxies `/api/auth/*` same-origin so the browser
never needs a cross-site cookie. If the auth service cannot be reached, requests
fail with 503 rather than falling open.

**Agent keys** (`ctx_agent_…`). Shown once at issuance, stored as a hash. A
paused agent is refused before any tool logic runs.

**Personal tokens** (`ctxmcp_live_…`). Owner credentials for scripts, the CLI and
tunnels. Stored as a hash, with an expiry and a scope list (`read`, `write`,
`govern`), revocable. On `/trpc/*`, `GET` needs `read`, management and
distribution mutations need `govern`, other writes need `write`. On `/mcp` they
get a read-only surface regardless of stored scopes.

## Authorization

Effective permission is an intersection recomputed on every call:

```
pack scopes ∩ capability grant ∩ tool grant ∩ credential scopes ∩ action policy
```

Any empty step denies; an empty scope list is deny-all. Scopes are hierarchical
(`mcp:github` covers `mcp:github:read`) and can only narrow — a tool grant that
would widen its parent is rejected. Grant modes are `allow`, `readonly`,
`draft`, `deny`; `readonly` never writes and `draft` admits only G1 actions
without a human.

Leases are bound to one agent and one explicit grant id set, expire hard
(default 30 minutes, ceiling 24 hours, never beyond the pack), and are
re-validated on every use against the live grant set. Revocation therefore takes
effect on the next call. A shared pack cannot leak another agent's grants into a
lease.

Two further gates sit on top of authorization:

- **Quality gate** — a derived source blocked by its evaluation is hidden from
  `context.memory`, `context.search` and `context.answerable` even when the lease
  authorizes it.
- **Evidence gate** — an external or system-writing action on a question whose
  authorized sources cover less than half of the terms waits for a human, even
  when the grant mode would allow it.

Risk level (`g1`/`g2`/`g3`) is computed by policy from the action's facts. A
caller cannot downgrade it.

## Secrets

Credentials are stored as **Keychain locators**: provider, service and account
names in SQLite, value in the macOS Keychain via `/usr/bin/security`. The UI and
agents see a handle (`ctx_live_` / `ctx_test_` + eight lowercase alphanumerics),
never the value. Plaintext is not written to the database, returned to the
console, or logged.

`CTXMOOR_KEYCHAIN_BACKEND=file` selects a base64 file vault and **throws unless
`NODE_ENV=test`**. It is a test fixture, not a portable production backend.

Cookie-backed HTTP sources keep the cookie value in the same broker; the source
tables store only the locator.

Local ingestion refuses basenames that commonly hold secrets: `.env*`, `.netrc`,
SSH private keys (`id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519`), `credential(s)`,
`secret(s)`, `cookie(s)`, and `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.keystore`.

## Encryption at rest

Document bodies and claim statements are AES-256-GCM ciphertext
(`v1.<base64(iv‖tag‖body)>`, 12-byte IV, 16-byte tag, 32-byte key). The database
stores ciphertext plus a key locator and version; key material lives outside the
data plane.

- With `CTXMOOR_CONTENT_KEY` set (32 bytes, base64 or hex), the key comes from the
  environment.
- Otherwise the daemon creates `<dataDir>/keys/content-v1.key`, file `0600` in a
  `0700` directory.

Losing that key makes existing ciphertext undecryptable. Back it up separately
from the database.

SQLite runs with `secure_delete=ON`, so freed cells are overwritten rather than
left readable in database pages.

## Action execution

Actions run only after approval, and only through an adapter that exists:
`file.write`, `webhook.post`, `email.send`. An action type without an adapter is
never auto-admitted.

**`file.write`** is confined to `CTXMOOR_ACTION_DIR` (default
`~/.ctxmoor/actions`). Both the resolved target and its parent directory are
checked with `realpath` against the sandbox root, so symlink escapes are
rejected. Writes go to a `0600` temporary file and are renamed into place.

**`webhook.post`** requires https, rejects URLs with embedded credentials,
blocks private and loopback literals, resolves the hostname and rejects private
answers (DNS-rebind guard), follows no redirects (`redirect: "manual"`), times
out after 10 s and caps the body at 1 MB. The receipt records the HTTP status,
response size and response SHA-256. `CTXMOOR_ACTION_ALLOW_PRIVATE=1` relaxes the
https and private-address rules for development; it is not a production setting.

**`email.send`** shells out to `CTXMOOR_MAIL_COMMAND` (for example
`sendmail -i`). Unset means the adapter is unavailable. Recipients ride on
`target` (1–5 valid addresses); header values reject newlines (no header
injection), the body is capped at 100 KB and the bridge times out after 15 s.

**At most once.** `executeActionRequest` returns the stored receipt for an
already-`executed` request, refuses `pending`, and treats `denied`, `failed`,
`unknown` and `cancelled` as terminal. An in-flight request is not started twice.
An `executing` row older than ten minutes (a crash mid-write) becomes `unknown`,
not `failed`.

**`unknown` means the side effect may have happened.** It is never retried
automatically; a human reconciles. Transport failures on webhook and email
delivery are recorded as `unknown` for exactly this reason.

Cookie-backed source reads use a separate, narrower guard (`assertFetchableUrl`):
http(s) only, no redirects, and loopback/link-local/private literals blocked.
Hostnames are **not** resolved there, so DNS rebinding is out of scope for that
path — it is meant for known internal endpoints. This is weaker than the webhook
guard and worth knowing before pointing a cookie source at an untrusted host.

## Audit integrity

`activation_evidence` and `audit_events` are append-only. Every authenticated
MCP call writes evidence synchronously before returning a result, including
refusals (`kind: "deny"`, with the code and redacted message). If the append
fails, the call is refused — the daemon never serves a request it cannot record.

`audit.query` and `audit.replay` reconstruct a trace by `traceId` across both
tables. Deletion and retention purges write `writeback` rows, so removal of
content leaves a non-content explanation of what was removed and why.

## Redaction

Messages and evidence payloads pass through `redact()` in
`packages/core/src/redact.ts` before they are stored or returned. It replaces:

- JWTs, `ctx_agent_…` keys, `sk-`/`pk-`/`rk-` API keys, GitHub tokens, AWS access
  key ids
- `Bearer <token>` values
- `key=value` / `key: "value"` pairs whose key looks like a secret (`api_key`,
  `access_token`, `refresh_token`, `client_secret`, `secret`, `password`, `token`)
- email addresses
- mainland China mobile numbers

Redaction is a privacy filter. It is never used to decide authorization, and it
is pattern-based — it is not a guarantee that arbitrary prose contains no
personal data.

## Error surface

Unexpected exceptions return a generic message (`Request could not be
processed`) with no stack trace. Domain errors carry a code, not internals.
`tRPC` maps most `DomainError` codes to `PRECONDITION_FAILED` (412), the
`*_NOT_FOUND` family to `NOT_FOUND`, and `SOURCE_NAME_EXISTS` to `CONFLICT`;
`ContextError` has its own table in `apps/daemon/src/routers/errors.ts`. The MCP
gateway collapses everything into a closed wire set and fails closed on anything
unrecognized. Read the domain message rather than inferring meaning from the
status code.

## Known gaps

These are limitations, not mitigations:

- The credential broker and cookie bridge are macOS-only.
- Desktop builds are unsigned and un-notarised.
- Personal-token MCP write/govern scopes are stored but not served.
- There is no daemon↔cloud sync; the cloud data plane is a separate trust domain.
- The automated gate is unit tests, type checks and migration checks. There are
  no browser or end-to-end tests, and the console UI has no component tests.
- `bun.lock` resolves from a China npm mirror; re-locking against the public
  registry is an open task.

See the `Known limitations` table in the root `README.md` for the current list.
