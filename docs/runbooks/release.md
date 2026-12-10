# Release runbook

## Flow

1. Add a changeset with `pnpm changeset` and merge it with the change.
2. `.github/workflows/release.yml` opens or updates the version PR
   (`pnpm changeset version`, commit `chore: release`).
3. Merging that PR runs `pnpm release` (`changeset publish`), which publishes the
   bumped packages with provenance.
4. The registry can lag a publish; confirm with `npm view <package> version`.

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
