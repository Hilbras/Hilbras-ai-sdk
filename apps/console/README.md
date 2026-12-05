# Console

Next.js 16 control plane for Hilbras: workspaces, API keys, budgets, usage, and audit.

- `app/` — routes and layout (health check at `/api/health`)
- `src/db/schema.ts` — Drizzle schema for workspaces, keys, usage, and budgets
- `drizzle.config.ts` — migrations configuration (`DATABASE_URL`)

```bash
pnpm --filter @hilbras/console dev
pnpm --filter @hilbras/console build
```
