# Contributing

Thanks for considering a contribution. This repository is a Bun + TypeScript
monorepo; the product is a local-first context and capability control plane for
AI agents.

## Prerequisites

- [Bun](https://bun.sh) 1.3.14 (pinned in `packageManager`)
- macOS for anything touching the credential broker or the browser cookie bridge
  (both currently use the macOS Keychain); everything else runs on Linux too
- Rust 1.92+ and Xcode command line tools only if you build the Tauri desktop shell

## Setup

```bash
bun install          # postinstall runs varlock codegen for each app
bun run env:generate # re-run after editing any .env.schema
```

Each app owns its environment schema in `.env.schema`. Varlock generates
`src/env.ts` from it; commit schemas, never commit `.env` files. Bun's automatic
env loading is disabled in `bunfig.toml`, so standalone tools must be run from
the owning app directory.

To run the local stack you need a Better Auth instance and a Postgres database
for it. The daemon itself is standalone and defaults to `~/.ctxmoor/ctxmoor.db`.
Point `CTXMOOR_DATA_DIR` at a throwaway directory when experimenting — owner
bindings are immutable, and binding a test account to your real database will
lock you out of it permanently.

## The verify gate

Every change must pass:

```bash
bun run verify   # version:check + db:check + check-types + test
bun run check    # Biome format + lint (writes)
```

`check-types` for `apps/web` runs `vite build` first, so it needs `VITE_SERVER_URL`
to be set. CI sets placeholder values for all required variables.

Migrations are **append-only**. Never edit an applied migration; add a new one and
run `bun run version:sync` so the generated version constants stay in step.

## Evidence discipline

This project distinguishes sharply between "implemented", "automatically tested",
"browser-verified", "verified on a real machine" and "done". Please keep that
distinction in pull requests:

- Paste the actual command output for the checks you ran, not a summary.
- If you did not run a browser, real-machine, deletion or outbound-send check,
  say so explicitly. Do not mark it as passing.
- A screenshot or a mocked response is not evidence that a business loop closed.

The specification lives in `design/ow-context-platform/`. `requirements-brief.md`
holds the product boundaries, `architecture.md` the target contracts, and
`m1-dispatch.md` the capability ledger. If your change contradicts a spec, update
the spec in the same pull request and explain why.

## Pull requests

- Branch from the default branch; do not push directly to it.
- Keep shared contracts (`packages/core`) and root configuration single-owner —
  if you need a contract change, call it out prominently.
- One coherent change per pull request. Avoid mixing a refactor with a feature.
- Do not commit real credentials, personal data, internal hostnames or absolute
  paths from your machine.

## Known friction

- `bun.lock` currently resolves from a China npm mirror. Re-locking against the
  public registry is an open task; expect slower installs outside China.
- The Hono CLI needs Node hooks that Bun 1.3.14 does not provide, so HTTP tests
  use `app.request()` and real loopback lifecycle tests instead.
- `drizzle-orm` and `@hono/cli` are on release candidates; pin exact versions when
  touching them.

## Reporting bugs and requesting features

Use the issue templates. For anything security-related, follow
[SECURITY.md](./SECURITY.md) instead of opening a public issue.
