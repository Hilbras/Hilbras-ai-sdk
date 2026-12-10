# Web

Astro 7 landing page and Starlight documentation at `/docs`.

```bash
pnpm --filter @hilbras/web dev      # local dev server
pnpm --filter @hilbras/web build    # static output in dist/
pnpm --filter @hilbras/web preview
```

Content lives in `src/content/docs/docs/` (index, quickstart, provider guide,
migration guide). The build emits `sitemap-index.xml`, `robots.txt`, `llms.txt`,
Pagefind search assets, and `_headers` with HSTS, CSP (`object-src`/`frame-src`
disabled), COOP/CORP, and referrer/permissions policies.

Lighthouse budgets run in CI via `lighthouserc.cjs`: LCP ≤ 1.5 s, CLS ≤ 0.05,
accessibility/best-practices ≥ 0.95, SEO 1.0. The production target is the
Cloudflare Pages configuration in `wrangler.toml`.