---

title: Concepts
description: Capabilities, grants, scopes, packs, leases, sources, claims, evidence and actions — the ctxmoor vocabulary.
---

ctxmoor separates three things that agent frameworks usually blur together:
what a capability **is**, what an agent is **allowed** to do with it, and what
**actually happened**. This page defines the objects in that order.

## The loop

1. **Select** — you pick a source and an explicit scope. Nothing is selected by
   default.
2. **Retain** — raw content is encrypted before it touches disk and versioned as
   an immutable snapshot with a hash, source version and retention policy.
3. **Understand** — entities, events and claims are normalized. Facts,
   inferences and pending-review claims stay separate.
4. **Assemble** — a context pack is compiled for one task with a token budget
   and evidence references.
5. **Consume** — an agent calls the MCP gateway inside a short-lived lease.
   Every call re-checks authorization.
6. **Feedback** — adoption, conflict and correction are recorded separately from
   the agent's own claims.
7. **Revoke / delete** — revocation takes effect on the next call. Deletion
   removes raw and derived content while keeping a non-content audit
   explanation.

## Capabilities

A capability is a registered, versioned thing an agent could use. Four types:

| Type         | What it registers                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------- |
| `skill`      | A skill pack: `(name, version)` unique, source path, manifest, compatible agents                                    |
| `mcp`        | An MCP server: `(name, version)` unique, transport (`stdio` or `http`), endpoint or command, declared tools, health |
| `credential` | A Keychain binding: provider, service/account locator, scope list, TTL, rotation due date                           |
| `source`     | A memory or knowledge source (see below)                                                                            |

Versions are immutable. Registering a new version does not mutate the old one,
and grants point at a specific version.

Capability status is `active`, `paused` or `deprecated`. Evaluation status is
`untested`, `passed` or `failed` — registration and evaluation are separate
steps, so an unevaluated capability is visible but not silently trusted.

Credentials are represented by a **handle** (`ctx_live_` or `ctx_test_` followed
by eight lowercase alphanumerics). The handle is a pointer, not the secret. The
database stores the Keychain locator; the plaintext lives in the Keychain.

## Grants and scopes

A grant says what one agent may do with one capability.

- **Mode**: `allow`, `readonly`, `draft`, `deny`. When several grants back one
  capability, the most permissive mode wins (`allow` > `draft` > `readonly` >
  `deny`).
- **Status**: `pending`, `active`, `expired`, `revoked`.
- **Scopes**: hierarchical tags such as `mcp:github`, `mcp:github:read`. A parent
  scope covers everything under it. Scopes can only narrow: a tool grant that
  would widen its parent grant is rejected.
- **Expiry**: optional timestamp. An expired grant collapses to "not authorized".

`readonly` never writes. `draft` admits only G1 actions without a human.
`allow` admits actions whose risk the mode covers. `deny` admits nothing.

Tool grants sit under an agent grant and name a single MCP tool. They inherit
the same mode/scope/expiry shape and must never exceed the parent.

### Effective permission

Authorization is an intersection, computed per call:

```
pack scopes ∩ capability grant ∩ tool grant ∩ credential scopes ∩ action policy
```

Any empty step denies. An empty scope list is deny-all, never "everything".
The result carries reasons (`grant_scopes_empty`, `tool_grant_exceeds_parent`,
`policy_denied`, `no_scope_intersection`, …) so a refusal can be explained
rather than guessed at.

Row-level visibility uses the same hierarchy: an untagged object is visible to
every reader; a tagged object needs at least one matching scope. Labels are
alternative access categories, not cumulative requirements.

## Context packs

A pack is the authorization envelope for one task:

| Field                        | Meaning                                                            |
| ---------------------------- | ------------------------------------------------------------------ |
| `task`                       | Task name. `context.pack` can resolve a pack by task instead of id |
| `persona`                    | Optional persona text handed to the agent                          |
| `scopes`                     | The pack's scope ceiling                                           |
| `capabilityRefs`, `grantIds` | What the pack points at                                            |
| `policy`                     | Action policy (allow-list scopes, optional deny)                   |
| `ttlSeconds`                 | Pack lifetime. Default 3600, ceiling 86400                         |
| `tokenBudget`                | Default 4000. `0` disables the budget check                        |
| `status`                     | `draft`, `preview`, `active`, `expired`, `revoked`                 |

An active pack requires `ttlSeconds > 0` and at least one scope. Only active
packs issue leases.

`packs.preview` returns the effective summary for an agent: which capabilities
and sources are allowed, the effective scopes, `estimatedTokens`, `tokenBudget`
and whether the budget is exceeded. The estimate is derived from capability
manifests and source sizes/entry counts — it is a budgeting heuristic, not a
tokenizer measurement.

## Leases

A lease is a short-lived, non-transferable authorization derived from a pack:

- bound to one agent and one explicit grant id set;
- default TTL 1800 s, maximum 86400 s, and never longer than the pack's own
  expiry;
- the token (`ctx_lease_…`) is returned once; only its SHA-256 hash is stored;
- status `active`, `revoked` or `expired`.

Every use re-validates: lease status and expiry, agent binding, pack status,
token budget, and whether each bound grant and tool grant is still authorized.
Revoking a grant therefore takes effect on the next call, without touching the
lease row. The first successful use records `usedAt`.

A shared pack cannot leak another agent's grants: the gateway passes only the
grants the calling agent owns.

## Sources and snapshots

A source is a place content comes from. Kinds:

| Kind              | Origin                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| `local_file`      | A file or directory you select on disk                                                         |
| `cookie_http`     | An HTTP fetch authenticated by a browser cookie held in the Keychain                           |
| `agent_memory`    | An agent's own memory files                                                                    |
| `agent_knowledge` | An agent's knowledge/skill directories                                                         |
| `knowledge_base`  | An external knowledge base adapter (Obsidian, ima, DingTalk docs, Feishu docs, QMind, Bailian) |
| `derived`         | A materialized memory-pack version. Immutable, never synced from disk                          |

Source status is `active`, `paused`, `error` or `deleted`.

Each sync produces a **snapshot**: an immutable version with a content hash and
a source version. Document bodies are stored as AES-256-GCM ciphertext; the
document row points at the current version. Older versions stay readable until
retention removes them, which is what makes "what did the agent actually read"
answerable after the fact.

Inventory (paths, counts, hashes) and content are separate: an agent can see a
manifest through `context.sources` before any body is ingested, and reads bodies
through `context.memory` only after ingestion.

Deleting a source quarantines it; an hourly sweep purges it after the retention
window (default 30 days). See [Running the daemon](/guides/daemon/).

## Claims and memory packs

A **claim** is one atomic statement extracted from a document or written by
hand, with evidence pointing back at the source snapshot.

- Status: `candidate`, `approved`, `rejected`, `superseded`, `stale`.
- Origin: `document` or `manual`.
- Each claim carries a canonical `scope_key`. Statements only merge inside one
  scope group, so a claim never spans two authorization categories.
- Bodies are ciphertext; the stored preview is redacted.

An agent's self-report is a claim like any other: it starts as a candidate and
does not become an approved fact because an agent asserted it.

A **memory pack** publishes a set of claims into an immutable version backed by
a `derived` source. Consumers either pin a version or follow a channel; a
follow resolves to the current published version at read time. Quality
evaluations can block a derived source, and a blocked source is hidden from
`context.memory`, `context.search` and `context.answerable` even when the lease
still authorizes it.

## Ontology

Entities and relations normalized from capabilities and documents, plus the
terms extracted from claims. Rows are either `auto` (rebuilt from source
material) or `manual` (survive a rebuild). Every row carries scopes, so
`ontology.*` tools filter by what the lease can see. Exports carry a content
fingerprint so a consumer can detect change without diffing.

## Digital twins and personas

A twin is a named, reusable resolution target: name → pack + grant set + scope
intersection. `context.pack` accepts `twin` instead of `packId`/`task` and
returns the twin's persona alongside the lease.

Persona text is versioned separately from authorization: `proposed` → `trial` →
`active`, with `rejected` and `archived` outcomes. Only one proposal may be in
flight per twin. Changing a persona never changes grants, packs or scopes.

## Actions and risk

An action request is a proposal to do something with a side effect. Risk is
computed by policy, never accepted from the caller:

| Level | Definition                                    |
| ----- | --------------------------------------------- |
| `g1`  | Internal, reversible                          |
| `g2`  | System write that can roll back               |
| `g3`  | Externally visible, irreversible or sensitive |

Any of `sensitive`, `externallyVisible`, `targetScope: "external"` or
`reversible: false` forces `g3`. `writesSystem` or `targetScope: "system"`
forces at least `g2`.

Status: `pending`, `approved`, `denied`, `executing`, `executed`, `failed`,
`unknown`, `cancelled`. `unknown` means the side effect may or may not have
happened; it is never retried automatically.

Three adapters execute today: `file.write` (sandboxed), `webhook.post`
(https-only, private-address blocked) and `email.send` (external mail bridge).
An action type without an adapter is never auto-admitted. See
[Security model](/reference/security/).

Passing `question` to `action.request` adds an evidence gate: when lexical
coverage of the authorized sources is below 0.5 and the action is external or
writes system state, the request waits for a human even if the grant mode would
allow it.

## Evidence and audit

Two append-only tables:

- `activation_evidence` — one row per load, cite, call, deny or write-back, with
  `traceId`, pack/lease/request references, result (`ok`, `denied`, `error`) and
  a policy payload.
- `audit_events` — actor, policy, result, evidence reference and `traceId`.

Denials are evidence too. Writes are synchronous and fail closed: if the append
fails, the call is refused rather than served without a record. `audit.replay`
reconstructs a trace from both tables.

Messages are redacted before they are stored or returned (tokens, keys, emails,
phone numbers). Redaction is a privacy filter, never an authorization decision.

## Feedback

`context.feedback` records how an authorized citation was used: `adopted`,
`conflict` or `insufficient`, optionally tied to a source, snapshot, claim, path
or query. The row starts as `reported` — the agent's own account — and becomes
`confirmed` or `disputed` only when the owner decides.

## Exports

Export packages are preview-only: content is redacted for review rather than
prepared for delivery. `exports.share` records the intent (kind, target, export
hash, channel, recipient) and writes an audit row; it does not deliver anything.
