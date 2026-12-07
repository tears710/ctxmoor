---

title: MCP tools
description: The ctxmoor MCP gateway — transport, authentication, the 14 agent tools, the personal-token surface and error codes.
---

The gateway is the agent-facing surface of the daemon. It is a stateless
Streamable HTTP MCP endpoint at `POST /mcp`, implemented in
`apps/daemon/src/mcp/`.

## Transport

- `POST /mcp` only. Any other method returns 405 with code `DENIED`. There is no
  GET/SSE stream and no session id: each POST builds a fresh MCP server, serves
  one request and closes.
- Responses are JSON (`enableJsonResponse`), not an event stream.
- Nothing per-call is cached. Every tool re-reads the lease, the pack and the
  live grant set from SQLite.

## Authentication

One `Authorization: Bearer …` header, two credential families. The prefix decides
which store is consulted; the other is never queried.

| Prefix          | Principal                       | Surface                        |
| --------------- | ------------------------------- | ------------------------------ |
| `ctx_agent_…`   | A registered agent              | The 14 lease-based tools below |
| `ctxmcp_live_…` | The owner, via a personal token | A read-only subset (5 tools)   |

- Missing header or unknown key → 401 `UNAUTHENTICATED`.
- A paused agent → 403 `DENIED` before any tool logic runs.
- A revoked or expired personal token → 403 `DENIED`. Error messages never echo
  any part of the secret.
- Unauthenticated calls write no evidence row: there is no trustworthy actor to
  attribute it to.

## Rate limit

60 requests per minute per credential (agent id, or `personal:<tokenId>`),
configurable with `CTXMOOR_MCP_RATE_LIMIT_PER_MIN`. Exceeding it returns 429
`RATE_LIMITED` and writes a `deny` evidence row. If that row cannot be written,
the request is refused with 500 instead.

## Connect an agent

Register the agent in the console (or `bun run cli agent register`), issue it a
key, then point its MCP client at the gateway:

```json
{
	"mcpServers": {
		"ctxmoor": {
			"type": "http",
			"url": "http://127.0.0.1:8787/mcp",
			"headers": { "Authorization": "Bearer ctx_agent_…" }
		}
	}
}
```

Codex uses TOML:

```toml
[mcp_servers.ctxmoor]
url = "http://127.0.0.1:8787/mcp"

[mcp_servers.ctxmoor.headers]
Authorization = "Bearer ctx_agent_…"
```

Default config paths the console suggests:

| Agent kind    | Config path              |
| ------------- | ------------------------ |
| `qoder`       | `~/.qoder/settings.json` |
| `claude_code` | `.mcp.json`              |
| `codex`       | `~/.codex/config.toml`   |

The key is shown once at issuance; only its hash is stored. The console's
snippet view masks it as `ctx_agent_***`.

## Call flow

```
context.pack (packId | task | twin)
  → leaseToken + scopes + capabilities + credentialHandles + content
    → capability.search / context.sources / context.memory / context.search
    → context.answerable (before answering or acting)
    → action.request → action.status
    → context.feedback (after using a citation)
```

`context.pack` is the only tool that does not need a lease token. It issues one:

- `packId`, `task` (active packs only) or `twin` (a named digital twin).
- `ttlSeconds` optional: default 1800, maximum 86400, capped by the pack's own
  expiry.
- The returned `leaseToken` (`ctx_lease_…`) is shown once; only its SHA-256 hash
  is persisted. It is bound to this agent and to the grants this agent owns.
- A pack that is expired, revoked, not active, over its token budget, or empty
  after intersection is refused with deny evidence.

Every other agent tool takes `leaseToken` and re-validates it. Revoking a grant,
pausing a capability or revoking the pack takes effect on the next call.

## Agent tools

`GATEWAY_TOOL_NAMES` in `apps/daemon/src/mcp/tools.ts` is the public contract; a
gateway test compares it against the live registration.

| Tool                 | Required input                                                      | Optional input                                                                                                           | Evidence kind |
| -------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------- |
| `capability.search`  | `leaseToken`                                                        | `query`, `limit` (1–50, default 20)                                                                                      | `cite`        |
| `capability.request` | `capabilityId`, `scopes` (≥1), `reason`                             | `ttlSeconds` (1–86400)                                                                                                   | `call`        |
| `context.pack`       | one of `packId` / `task` / `twin`                                   | `ttlSeconds` (1–86400)                                                                                                   | `load`        |
| `context.sources`    | `leaseToken`                                                        | `kind` (`agent_memory` \| `agent_knowledge`)                                                                             | `cite`        |
| `context.memory`     | `leaseToken`                                                        | `sourceId`, `path`, `query`, `limit` (1–20, default 10), `maxChars` (1000–60000, default 20000), `cursor`                | `load`        |
| `context.search`     | `leaseToken`, `query`                                               | `sourceId`, `limit` (1–20, default 10), `cursor`                                                                         | `cite`        |
| `context.answerable` | `leaseToken`, `question` (≤2000 chars)                              | `sourceId`                                                                                                               | `cite`        |
| `context.feedback`   | `leaseToken`, `outcome` (`adopted` \| `conflict` \| `insufficient`) | `sourceId`, `snapshotId`, `claimId`, `path`, `query`, `note` (≤500)                                                      | `cite`        |
| `action.request`     | `leaseToken`, `actionType`                                          | `target`, `targetScope`, `payload`, `writesSystem`, `reversible`, `externallyVisible`, `sensitive`, `reason`, `question` | `call`        |
| `action.status`      | `requestId`                                                         | —                                                                                                                        | `cite`        |
| `ontology.search`    | `leaseToken`                                                        | `query`, `type`, `limit` (1–100)                                                                                         | `cite`        |
| `ontology.get`       | `leaseToken`, `id`                                                  | —                                                                                                                        | `cite`        |
| `ontology.neighbors` | `leaseToken`, `id`                                                  | `depth` (1–3)                                                                                                            | `cite`        |
| `ontology.stats`     | `leaseToken`                                                        | —                                                                                                                        | `cite`        |

### Reading content

`context.sources` returns inventory manifests — paths, entry counts, byte sizes,
hashes, ingestion state — never bodies. `contentIngestionGated` is true when no
authorized source has ingested content yet.

`context.memory` returns decrypted bodies for one source. Without `sourceId` it
picks the first ingested source the lease authorizes. Documents are sorted by
path, so a `cursor` (base64url of the last returned path) survives restarts and
edits. `maxChars` is a per-call budget across the page; `truncated` is set when a
body was cut or skipped, `hasMore`/`nextCursor` when more documents remain.

A source whose content is not ingested is refused (`source content is not
ingested yet`). A source blocked by its quality evaluation is refused even though
the lease still lists it.

`context.search` does case-insensitive substring matching over decrypted bodies
and returns cited snippets (80 chars before, 120 after the match) with
`sourceId`, `path`, `hash`, `versionId` and `offset`. Its cursor is the base64url
of `sourceId|path|offset`. This is lexical search, not semantic retrieval.

### Answerability

`context.answerable` measures lexical coverage of a question across the
authorized, ingested sources: `coverage` (0–1), a `verdict`
(`answerable` / `partial` / `insufficient`), matched ontology terms with
certified and pending claim counts, the concepts with no evidence, and a
suggestion. Call it before answering or acting; it is read-only.

### Actions

`action.request` never trusts caller-supplied risk. `classifyRequest` computes
`g1` / `g2` / `g3` from `targetScope`, `writesSystem`, `reversible`,
`externallyVisible` and `sensitive`.

- `readonly` grants cannot request actions at all.
- `draft` admits only `g1` without a human; `allow` admits what the mode covers.
- Anything else stays `pending` for owner approval.
- With `question`, coverage below 0.5 on an external or system-writing action
  forces approval regardless of mode. The assessment is stored under the
  reserved payload key `__answerability` (a caller-supplied key of that name is
  dropped) and returned in the response.
- If the request is approved and an adapter exists for the action type, it
  executes immediately and the response carries `receipt`, `executedAt` or
  `executionError`. Otherwise `requiresApproval` is true.

`capability.request` asks for temporary authorization. It always creates a
pending owner decision and never grants access by itself. `readonly` grants
cannot use it.

`action.status` reads back a request this agent created, including the decision,
receipt and execution error.

### Feedback

`context.feedback` records the agent's own account of how a citation was used.
Any `sourceId`, `snapshotId` or `claimId` you pass must be authorized by the
lease; otherwise the call is denied. The row starts as `reported` and only an
owner decision turns it into `confirmed` or `disputed`.

## Personal-token tools

A personal token gets five read-only tools, with no lease and owner-wide
visibility (`null` scope filter = every indexed row):

| Tool                 | Input                                 |
| -------------------- | ------------------------------------- |
| `capability.search`  | `query?`, `limit?` (1–50, default 20) |
| `ontology.search`    | `query?`, `type?`, `limit?` (1–100)   |
| `ontology.get`       | `id`                                  |
| `ontology.neighbors` | `id`, `depth?` (1–3)                  |
| `ontology.stats`     | —                                     |

`write` and `govern` scopes are stored on the token and enforced on `/trpc/*`,
but the MCP personal surface does not serve them yet. Every personal call still
writes evidence, and an audit failure fails closed exactly as for agents.

## Results

A successful tool result carries the same payload twice: JSON text in
`content[0].text` and the object in `structuredContent`. Both include `traceId`,
which is the key for `audit.query` / `audit.replay`.

A refused call returns `isError: true` with:

```json
{
	"traceId": "trace_…",
	"error": { "code": "DENIED", "message": "…" }
}
```

The text content is `CODE: message (trace …)`. Messages are redacted before they
leave the daemon.

## Error codes

The wire set is closed. Domain codes collapse into it, so read the message.

| Code              | HTTP | Meaning                                                                                                   |
| ----------------- | ---- | --------------------------------------------------------------------------------------------------------- |
| `UNAUTHENTICATED` | 401  | Missing, unknown or malformed credential                                                                  |
| `DENIED`          | 403  | Authorization failed, paused agent, revoked token, invalid state, or an unrecognized internal fault (500) |
| `LEASE_EXPIRED`   | 403  | Lease past its expiry or marked expired                                                                   |
| `PACK_EXPIRED`    | 403  | Pack expired                                                                                              |
| `RATE_LIMITED`    | 429  | Per-credential rate limit exceeded                                                                        |
| `NOT_FOUND`       | 404  | Unknown lease token, pack, task, capability, agent, grant, credential or tool                             |

`INVALID_INPUT` maps to `DENIED` with HTTP 400. Transport, auth and rate-limit
failures are HTTP-level responses with a JSON body
`{ "error": { "code", "message", "traceId" } }`; tool-level refusals are MCP
results with `isError`.

Anything unrecognized fails closed as `DENIED` — an internal fault must never
read as success.

## Evidence

Every authenticated call writes one `activation_evidence` row and one
`audit_events` row, synchronously, before the result is returned. Refusals write
`deny` evidence with the code and redacted message. If the append fails, the call
is refused rather than served without a record.

## Related pages

- [Concepts](/guides/concepts/) — packs, leases, grants, scopes and risk levels.
- [Security model](/reference/security/) — the boundaries behind these checks.
- [Running the daemon](/guides/daemon/) — rate limit, host guard and personal
  token configuration.
