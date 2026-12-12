---
title: Codemod
description: Move Node-only imports from @hilbras/sdk to @hilbras/sdk/node automatically, and what the codemod deliberately leaves alone.
---

Since 4.2 the root entry is edge-safe: it has no static `node:` imports. Helpers
that need filesystem, `node:crypto` or configuration files moved to
`@hilbras/sdk/node`. `@hilbras/codemod` rewrites the imports for you.

```bash
npx @hilbras/codemod src/**/*.ts
```

The binary is `hilbras-codemod`:

```bash
npx hilbras-codemod path/to/file.ts other/file.ts
```

## What it moves

`rewriteNodeImports(source)` rewrites an import statement only when it names one
of these, and splits the statement so the rest stays on the root entry:

| Moved identifier | Why |
|---|---|
| `loadConfig` | reads files and environment sources |
| `RequestSigner` | synchronous signer backed by `node:crypto` |
| `RequestSignerConfig`, `SignedRequest`, `SignatureProfile`, `SignableBody` | its types |
| `signingMiddleware` | wraps the signer |
| `OpenTelemetryExporter`, `OpenTelemetryConfig` | Node-only OTel SDK |

```ts fragment
// Deliberately non-compiling: this is the "before" state the codemod rewrites,
// so the guard is told to skip it.
// before
import { HilbrasClient, loadConfig, RequestSigner } from "@hilbras/sdk";

// after
import { HilbrasClient } from "@hilbras/sdk";
import { loadConfig, RequestSigner } from "@hilbras/sdk/node";
```

A statement that imports nothing on the list is left byte-for-byte alone, so the
codemod is safe to run over a whole tree.

`RequestSigner` is the synchronous one. If you only need signing on an edge
runtime, use `WebCryptoRequestSigner` from the root entry instead and the codemod
has nothing to move.

## What it deliberately will not touch

- **Symbolic links.** Refused rather than followed — a link's target may be
  outside the tree you meant to rewrite.
- **Files over 4 MB.** Refused, so a path typo cannot rewrite a bundle.
- **Anything not a regular file.** Directories and devices are refused.
- **Re-exports, dynamic `import()`, and `require()`.** Only static `import`
  statements are rewritten, because the others cannot be split safely without
  changing evaluation order.

The last point matters: if your code does `export { loadConfig } from "@hilbras/sdk"`,
the codemod leaves it, and the build will still fail on an edge runtime. Rewrite
that one by hand.

## After running it

1. `pnpm typecheck` — the split must not have broken a type import.
2. `pnpm --filter @hilbras/sdk check:edge` if you keep an edge build; it fails on
   any static `node:` import reachable from the root entry.
3. Review the diff. The codemod is conservative but it does rewrite files in
   place, so run it on a clean tree.

## Related

- [Migration](/docs/guides/migration/) — the rest of the 4.x → 5.x changes.
- [Core concepts](/docs/guides/concepts/) — where the execution policy lives.
