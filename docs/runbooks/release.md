# Release runbook

## Flow

Versioning is done locally and publishing is done by CI.

1. Add a changeset with `pnpm changeset` and merge it with the change.
2. When it is time to release, on a branch from `main`:

   ```bash
   git checkout -b release/x.y.z origin/main
   pnpm changeset version      # bumps versions and CHANGELOG.md, deletes the changeset
   # move the CHANGELOG intro block back above the new section

   # The site publishes the version, the test count, the star count and the
   # provider/adapter counts. Regenerate them so the release commit carries the
   # new numbers, and the README badges pick them up with it.
   pnpm --filter @hilbras/web gen:stats:full

   git commit -am "chore: release x.y.z"
   ```

   Open a PR and merge it once `verify`, `test (node 22)`, and `test (node 24)`
   pass.
3. The push to `main` runs `.github/workflows/release.yml`, which runs the gates
   and then `pnpm release` (`tools/publish.mjs` → `changeset publish`) with OIDC
   provenance. It also creates the GitHub release for the new tag.
4. The registry can lag a publish; confirm with `npm view <package> version`.

Why not the Changesets version PR: the `Hilbras` organization forbids GitHub
Actions from creating or approving pull requests, and only an org admin can
change that policy. `release.yml` therefore only publishes and tags; it never
opens a PR. A push with no version bump is a no-op because `tools/publish.mjs`
checks the registry first.

The workflow runs `pnpm check`, `pnpm build`, and `pnpm test` before publishing.
It is the last line of defence: a change that fails any gate is not published.

## npm trusted publishing (OIDC)

The release job publishes through the workflow's OIDC identity, not a stored
token. Configure this once per package on npmjs.com:

- Package → Settings → Trusted publishing → GitHub Actions
- Repository: the repository that hosts this workflow
- Workflow filename: `release.yml`
- Environment: leave empty

The workflow already grants `id-token: write` and installs npm >= 11.5.1, which
are both required. Provenance is enabled with `NPM_CONFIG_PROVENANCE=true`.

The npm account that owns the package must have **two-factor authentication
enabled**. npm rejects trusted-publisher changes from accounts without 2FA, and
it also rejects classic/granular tokens that bypass 2FA even when the account
has it. Use an interactive web login (`npm login --auth-type=web`) for the
one-time setup, then:

```bash
npm trust github @hilbras/sdk \
  --file release.yml \
  --repo Hilbras/Hilbras-ai-sdk \
  --allow-publish --allow-stage-publish
npm trust list @hilbras/sdk
```

The same fields can be entered on the package's npmjs.com settings page. The
current `@hilbras/sdk` binding is `Hilbras/Hilbras-ai-sdk` / `release.yml`,
created 2026-12-10 and pending its first successful publish. A new trust
relationship must complete its first successful publish within two days, so
configure it close to a release rather than weeks in advance.

If trusted publishing cannot be configured, the fallback is a granular
`NPM_TOKEN` secret passed as `NODE_AUTH_TOKEN` on the publish step. Prefer OIDC:
a long-lived token can publish until it is rotated or revoked.

## Versioning notes

- The pending `require-route-authorization` changeset is marked **major**: the
  framework route helpers now refuse to construct without an `onRequest` hook or
  `allowUnauthenticated: true`. Downgrade the bump only if the helpers are
  treated as unreleased.
- `pnpm changeset version` updates package versions and `CHANGELOG.md`; do not
  edit the version PR by hand unless the release needs an explicit dependency
  bump.

## Published numbers

The site and the README badges show six values, and none of them is typed by
hand. `apps/web/scripts/gen-stats.mjs` derives them and writes
`apps/web/src/data/stats.json`; `gen-badges.mjs` turns the same file into
shields.io endpoint documents under `apps/web/public/badges/`.

| Value | Source | When it refreshes |
|---|---|---|
| `version` | `packages/sdk/package.json` | every build |
| `providerCount`, `adapterCount`, `frameworkCount` | repo files | every build |
| `testCount` | a real `vitest run` | production builds |
| `stars` | the GitHub API | production builds |

Two of those need more than a file read. The Vercel project sets
`HILBRAS_MEASURE_TESTS=1` and `HILBRAS_MEASURE_STARS=1` for production, so each
production deploy re-measures the suite and re-reads the star count: the numbers
always match the commit being deployed, with no commit of their own. Preview
builds skip both — 90 seconds per PR is not worth recomputing a count that has
not changed.

`pnpm --filter @hilbras/web check:facts` (in CI) re-derives the four cheap
values and fails if the committed `stats.json` disagrees, so a version bump that
forgets `gen:stats` is caught before merge.

Why not commit the numbers from CI: `main` is protected with
`enforce_admins: true`, and the organization forbids Actions-created pull
requests, so a bot cannot push a refresh commit. Deriving at build time is what
remains — and it is better, because the numbers cannot lag the deploy.
