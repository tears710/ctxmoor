## What and why

<!-- One coherent change. Link the spec section or issue it implements. -->

## Contract changes

<!-- Schemas in packages/core, tRPC routers, MCP tool names, migrations. Write "none" if none. -->

## Verification

Paste raw output, not a summary.

- [ ] `bun run verify` — output below
- [ ] `bun run check` (Biome)

```
```

## Not verified

<!-- List every check you did NOT run: browser interaction, real-machine scan,
     Keychain, real MCP handshake, real deletion, outbound send, release signing.
     Leaving an item blank is not the same as passing it. -->

## Privacy and authorization

- [ ] No real credentials, personal data, internal hostnames or machine-specific absolute paths
- [ ] No new plaintext at rest; no secret echoed to UI, logs or agent responses
- [ ] Authorization still fails closed; audit still appends before the effect
