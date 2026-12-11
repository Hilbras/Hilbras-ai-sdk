# Deploy runbook

## Web (`apps/web`)

Host: Vercel, project `hilbras-sdk`. Production domain `sdk.hilbras.com`
(attached to the project and verified); `hilbras-sdk.vercel.app` also resolves
but is not canonical.

- Root directory: `apps/web`
- Build command: `pnpm --filter @hilbras/web build`
- Install command: `pnpm install --frozen-lockfile`
- Output directory: `dist`
- Node: 22.x
- Config: `apps/web/vercel.json`

Headers ship from `apps/web/vercel.json` (HSTS, CSP, COOP/CORP, Referrer and
Permissions policies, plus immutable caching for `/_astro/*`). The
`public/_headers` file is Cloudflare Pages syntax and Vercel ignores it; it was
removed when the site moved. Verify after deploy:

```bash
curl -sI https://sdk.hilbras.com/ | grep -iE 'content-security-policy|strict-transport|permissions-policy'
```

## Console (`apps/console`)

Host: Vercel, project `hilbras-console`.

- Root directory: repo root
- Install: `pnpm install --frozen-lockfile`
- Build: `pnpm --filter @hilbras/console build`
- Config: `apps/console/vercel.json`

Environment:

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | Neon/Postgres, pooled connection |
| `BETTER_AUTH_SECRET` | yes | 32+ random bytes |
| `BETTER_AUTH_URL` | yes | public console origin |
| `HILBRAS_MASTER_KEY` | yes | 32 random bytes, base64 |
| `OPENAI_API_KEY` | for `/v1` | provider key |
| `OPENAI_BASE_URL` | no | default `https://api.openai.com/v1` |
| `HILBRAS_MODELS` | no | comma-separated model list |
| `HILBRAS_RATE_LIMIT_PER_MINUTE` | no | default 60 |
| `HILBRAS_DEFAULT_MONTHLY_BUDGET_USD` | no | plan default for workspaces without a budget row (0 blocks spend; unset = unlimited) |
| `TURNSTILE_SECRET_KEY` | prod: yes* | enables captcha on signup; omitted in production, signup verification fails closed unless `HILBRAS_DISABLE_TURNSTILE=true` |
| `HILBRAS_DISABLE_TURNSTILE` | no | explicit production opt-out when the captcha is terminated at the edge |

Migrations: run `pnpm --filter @hilbras/console exec drizzle-kit migrate` against
the target database before promoting the deployment.

## Rollback

- Web: Vercel → project `hilbras-sdk` → Deployments → previous → Promote.
- Console: Vercel → Deployments → previous → Promote.
- Migrations are forward-only; keep a database branch/snapshot before promoting.

## Post-deploy checks

```bash
curl -sf https://console.hilbras.com/api/health
curl -sf https://sdk.hilbras.com/
curl -sf https://sdk.hilbras.com/sitemap-index.xml
curl -sf https://sdk.hilbras.com/llms.txt
```
