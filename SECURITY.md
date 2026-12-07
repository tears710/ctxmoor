# Security Policy

ctxmoor holds local credentials, personal source material and an audit trail of
what an AI agent was allowed to read. We treat reports about those boundaries as
the highest priority.

## Reporting a vulnerability

Use **GitHub private vulnerability reporting** on this repository
(Security → Report a vulnerability). Do not open a public issue for a suspected
vulnerability, and do not include real credentials, tokens or personal data in a
report.

Please include:

- the component (`apps/daemon`, `apps/web`, `apps/auth`, `packages/core`, …)
- a minimal reproduction, ideally against a throwaway data directory
- the impact you believe it has on confidentiality, authorization or audit integrity

We aim to acknowledge a report within 5 working days.

## Scope

In scope:

- authentication and local owner binding (`apps/daemon/src/auth`)
- authorization intersection, grants, leases and per-call MCP guards
- the credential broker and anything that could leak a secret to disk, logs or an agent
- encryption at rest, retention, deletion and export redaction
- action execution: sandbox escapes, SSRF, idempotency and receipt forgery
- audit append-only guarantees and log redaction

Out of scope:

- issues that require an already-compromised machine or a malicious local owner
- denial of service against a loopback-only daemon
- missing hardening in third-party MCP servers that ctxmoor merely registers

## Design assumptions worth knowing

These are deliberate, not bugs:

- The daemon binds loopback only. Remote access is an explicit opt-in through a
  user-supplied tunnel plus a scoped personal token.
- Every non-`NOT_FOUND` domain error maps to `PRECONDITION_FAILED`; read the
  domain message rather than the HTTP status when triaging.
- Credential storage currently uses the macOS Keychain. The `file` secret backend
  is enabled only under `NODE_ENV=test` and is not a production vault.
- Audit writes are synchronous and fail closed: if the audit append fails, the
  call is refused.

## Supported versions

Only the latest commit on the default branch is supported. There are no released
versions yet.
