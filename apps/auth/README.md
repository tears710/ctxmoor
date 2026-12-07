# Better Auth service (Vercel + Neon)

Minimal public authentication service. It only exposes `/api/auth/*` and `/api/health`; it does not bundle tRPC or AI.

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

## Social login (GitHub / Google)

Set the provider credentials on the auth service. A provider is enabled only when both its ID and secret are present.

| Provider | Environment variables                      | Callback URL                                          |
| -------- | ------------------------------------------ | ----------------------------------------------------- |
| GitHub   | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | `${OAUTH_CALLBACK_BASE_URL}/api/auth/callback/github` |
| Google   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `${OAUTH_CALLBACK_BASE_URL}/api/auth/callback/google` |

`OAUTH_CALLBACK_BASE_URL` defaults to `BETTER_AUTH_URL`. When the web app proxies `/api/auth/*` to this service (the Vercel setup in `apps/web/vercel.json`), set it to the **web** origin so the OAuth callback lands on the same host that stores the session cookie:

```bash
OAUTH_CALLBACK_BASE_URL=https://app.example.com
```

Use the exact callback URL shown above in each provider console. For local development without the web proxy, leave `OAUTH_CALLBACK_BASE_URL` unset so it falls back to `http://localhost:3003`.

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

## Admin console

The Better Auth Admin plugin powers the web app's `/admin` user management page. Admins can search and create users, change roles, ban or unban accounts, revoke sessions, and delete users.

After changing auth plugins, regenerate and apply the database schema before deploying:

```bash
bun run auth:generate
bun run db:push
```

Create the first admin from the repository root:

```bash
bun run admin:create -- --email admin@example.com --password "change-me-please" --name "Admin"
```

The script loads `apps/auth/.env.local`. If your auth service uses a different env file, run the Better Auth CLI from `apps/server` with that file loaded and `--config src/services.ts`.

## Boundary

- Workbench, `/bridge/*`, tRPC and AI stay on the local Hono server.
- The local server keeps its own auth instance for local pages. Cloud auth is for clients configured with `VITE_AUTH_URL`.
