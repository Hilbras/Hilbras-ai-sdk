---
"@hilbras/sdk": patch
---

Rewrite the root README and widen the documentation example guard.

- The root README now leads with a pitch, a runnable quickstart, and a capability
  table; documents streaming, fallbacks and budgets, tools, middleware, and the
  per-account provider options with snippets that all compile.
- Every quantitative claim is a measured CI number (engine overhead 0.05 ms p50,
  root 107 KB gzip, node 12.5 KB, 0 runtime dependencies, 2,267 tests), and a
  "Status and limits" section states what is *not* verified: provider support is
  tested by request shape, not live traffic; catalog model ids can lag; the
  console is not deployed.
- `check:docs` now covers the root README as well, and its 12 examples typecheck
  against the built package. It caught a missing `HilbrasClient` import and an
  uncatalogued model id (`claude-sonnet-4-5`) in the first draft.
