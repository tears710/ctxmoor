# Better Auth service (Vercel + Neon)

Minimal public authentication service. It only exposes `/api/auth/*` and `/api/health`; it does not bundle tRPC, AI, or the workbench.

## Local

```bash
cd apps/auth
BETTER_AUTH_SECRET=dev-secret-at-least-32-characters-long \
BETTER_AUTH_URL=http://localhost:3003 \
CORS_ORIGIN=http://localhost:3001 \
DATABASE_URL="$(cd ../.. && neon env pull --file /dev/stdout | sed -n 's/^DATABASE_URL=//p' | head -1)" \
PORT=3003 bun run dev
```

Then:

```bash
curl http://localhost:3003/api/health
curl http://localhost:3003/api/auth/ok
```

## Vercel

1. Import the monorepo, set **Root Directory** to `apps/auth`.
2. Install command: `cd ../.. && bun install` if Vercel does not detect the workspace root automatically.
3. Add the environment variables from `.env.example`:
   - `BETTER_AUTH_URL=https://auth.example.com`
   - `CORS_ORIGIN=https://app.example.com` (comma-separated allowed)
   - `DATABASE_URL` = Neon **pooled** connection string
   - `BETTER_AUTH_SECRET` = `openssl rand -base64 32`
   - the existing `POLAR_*` and optional `POSTHOG_*`
4. Bind `auth.example.com` to the project. HTTPS is required for cross-site cookies.
5. Point `VITE_AUTH_URL` in the web app to `https://auth.example.com`; keep `VITE_SERVER_URL` on the local server.
6. Update the Polar webhook endpoint to `https://auth.example.com/api/auth/polar/webhooks`.

Preview deployments without `BETTER_AUTH_URL` fall back to `https://${VERCEL_URL}`, which is useful for smoke tests.

## Boundary

- Workbench, `/bridge/*`, tRPC and AI stay on the local Hono server.
- The local server keeps its own auth instance for local pages. Cloud auth is for clients configured with `VITE_AUTH_URL`.
