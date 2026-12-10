---
"@hilbras/sdk": patch
---

Fix the published package README header.

- The test badge said 2,214; it is 2,267.
- The header referenced `./brand/logo.svg`, which is not in the package (the
  tarball ships `dist/` only and there is no `brand/` directory), so npmjs.com
  and GitHub both showed a broken image.
