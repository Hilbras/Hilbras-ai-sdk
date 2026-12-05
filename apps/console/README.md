# Console

Next.js 16 control plane for Hilbras: workspaces, API keys, budgets, usage, and audit.

- `app/` — routes and layout (health check at `/api/health`)
- `src/db/schema.ts` — Drizzle schema for workspaces, keys, usage, and budgets
- `drizzle.config.ts` — migrations configuration (`DATABASE_URL`)

## Dashboard

`/dashboard` renders the signed-in workspace: budget, recent usage, API keys,
and provider credentials.

## API

- `GET /api/keys` — list active keys for the caller
- `POST /api/keys` — create a key, returns the secret once
- `DELETE /api/keys/:id` — revoke a key
- `GET /v1/models` — OpenAI-compatible model list (Bearer API key)
- `POST /v1/chat/completions` — OpenAI-compatible completion (non-streaming and SSE)
- `GET /api/budgets` — current monthly budget (limits, reserved, spent)
- `POST /api/budgets` — set the monthly USD limit
- `GET /api/usage` — recent usage events for the caller
- `GET /api/credentials` — provider credential metadata (never secrets)
- `POST /api/credentials` — encrypt and upsert a provider secret
- `GET /api/openapi.json` — OpenAPI 3.1 document

## Limits

`HILBRAS_RATE_LIMIT_PER_MINUTE` (default 60) caps requests per API key.

## Auth

Better Auth is mounted at `/api/auth/*` with email/password and passkeys.
Set `DATABASE_URL`, `BETTER_AUTH_SECRET`, and `BETTER_AUTH_URL` from `.env.example`.

```bash
pnpm --filter @hilbras/console dev
pnpm --filter @hilbras/console build
```
