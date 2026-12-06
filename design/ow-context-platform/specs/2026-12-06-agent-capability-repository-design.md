# Agent Capability Repository Design

## Decision

Adopt Option B: strengthen the existing Skills & MCP page as the central capability repository. Agents are binding and authorization targets, not the owner of a second capability registry.

## Goals

- Present scanned skills and MCP servers as one governed asset inventory.
- Make each capability's client compatibility and source-agent relationship visible.
- Preserve ctxmoor as the authority for capability registration, authorization, and audit.
- Use Magpie only as an interaction reference; do not create Magpie-specific types, protocols, or daemon dependencies.

## Non-Goals

- Do not write configuration back to Qoder, Claude Code, Codex, or Magpie.
- Do not automatically grant capabilities to agents.
- Do not duplicate the central registry per agent.
- Do not trust a client's self-declaration as authorization.

## Information Architecture

The Skills & MCP screen becomes the primary capability repository:

1. **Candidate inventory**: scanned, deduplicated, and filtered skills/MCP servers, with conflicts and disabled items retained as diagnostic rows.
2. **Registry inventory**: centrally registered capabilities and their lifecycle state.
3. **Agent binding view**: for each capability, show compatible agents and, for MCP, the source agent. These fields describe compatibility/provenance only.
4. **Authorization links**: guide the user to existing agent, grant, pack, and lease flows. The repository itself does not mutate grants.

## Data Model

No schema migration is required for the initial implementation.

- `skillPacks.compatibleAgentsJson` remains the compatibility hint.
- `mcpServers.ownerAgentId` remains the source-agent/provenance hint.
- Capability uniqueness remains in `capability-registry` (`skill name + version`, MCP `name + version`).
- Authorization and lifecycle continue to use existing Grant, Pack, Lease, and capability status flows.

If future explicit binding is needed, add a separate relation table rather than overloading provenance fields.

## UX Flow

1. User starts a scan.
2. Candidate rows are grouped and filtered by capability type, client, status, conflict, and query.
3. User selects non-conflicting, non-disabled candidates.
4. Scan import registers them idempotently into the central registry.
5. Registered rows show capability status, compatibility/source agent, and links to agent authorization workflows.
6. Deprecated and active states remain switchable from the registry view.
7. Errors are surfaced without hiding successfully imported rows.

## Safety Boundaries

- Scanning reads metadata only.
- No plaintext secrets are read, stored, or displayed.
- Disabled MCP candidates are skipped from import.
- Unevaluated skills remain ungrantable.
- Unhealthy or deprecated MCP capabilities remain ungrantable.
- No host configuration is modified.

## Error Handling

- Scan start failure, import failure, and status transition failure retain the existing explicit error surface.
- Partial import success reports imported, skipped, and error lists rather than a generic success/failure.
- Missing agent references fall back to readable labels instead of failing the projection.

## Testing

- Unit/domain tests for import idempotency, compatibility mapping, and agent fallback labels.
- Route-level tests for candidate filtering, conflict visibility, registered state, and lifecycle actions.
- Browser acceptance for scan, filter, import, registered-state refresh, and status transition.
- Existing authorization tests remain authoritative for grant behavior.

## Release Criteria

- One scan can produce skills and MCP candidates and import selected candidates without duplicates.
- The repository view makes agent compatibility/provenance visible.
- No host-agent configuration is changed.
- Existing capability authorization constraints remain enforced.
- Local web, auth, and daemon services run and the page is exercised in the browser.
