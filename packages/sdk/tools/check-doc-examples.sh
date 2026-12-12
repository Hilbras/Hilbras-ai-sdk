#!/usr/bin/env bash
# @hilbras/sdk — documentation example guard
#
# Every tsx / ts / typescript example in the guarded docs is extracted and
# typechecked, one file per fenced block, against the BUILT package. Blocks are
# checked in isolation because a reader pastes one example — not the
# concatenation of all of them, where duplicate identifiers mask real errors.
#
# This exists because six examples had drifted into code that cannot compile:
# `handleInputChange` (not on UseChatReturn), `messages()` called as a function
# where it is an array, `useChat` imported from the package root (which exports
# no hooks at all), and an Angular example importing `useChat` / `ChatService`
# when the module exports `HilbrasChatService`. Nothing in the toolchain
# objected: tsc does not read markdown, and `typecheck:examples` only covers
# `examples/`.
set -uo pipefail

# PKG is packages/sdk; ROOT is the repository root.
PKG="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="$(cd "$PKG/../.." && pwd)"
REPO="$PKG"
cd "$PKG"

# The documentation that actually ships: the published package README and the
# site content. The old packages/sdk/docs/ tree was removed, so guard what
# readers and the docs site actually contain.
DOCS=("$ROOT/README.md" "$PKG/README.md" "$ROOT/apps/web/src/content/docs/docs/quickstart.md" \
      "$ROOT/apps/web/src/content/docs/docs/api.md" \
      "$ROOT/apps/web/src/content/docs/docs/guides/providers.md" \
      "$ROOT/apps/web/src/content/docs/docs/guides/concepts.md" \
      "$ROOT/apps/web/src/content/docs/docs/guides/multi-modal.md" \
      "$ROOT/apps/web/src/content/docs/docs/guides/security.md" \
      "$ROOT/apps/web/src/content/docs/docs/guides/migration.md" \
      "$ROOT/apps/web/src/content/docs/docs/guides/bridge.md" \
      "$ROOT/apps/web/src/content/docs/docs/guides/codemod.md" \
      "$ROOT/apps/web/src/content/docs/docs/examples.md" \
      "$ROOT/apps/web/src/content/docs/docs/faq.md")
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT INT TERM

echo "== build (examples are checked against dist/, not src/) =="
npm run build >/dev/null 2>&1 || { echo "HARNESS-ERROR: build failed"; exit 2; }

cat > "$WORK/package.json" <<'JSON'
{ "type": "module" }
JSON

cat > "$WORK/tsconfig.json" <<'JSON'
{
  "compilerOptions": {
    "target": "ES2023",
    "module": "Node16",
    "moduleResolution": "Node16",
    "jsx": "react-jsx",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "lib": ["ES2023", "DOM"],
    "types": ["node"]
  },
  "include": ["ex"]
}
JSON

cd "$WORK"

# Framework peer deps are optional in the SDK, so the checker needs them present.
# Installed in one command because a later --no-save install prunes earlier ones.
# `valibot` is installed so the Standard Schema example in the docs is really
# typechecked rather than marked `fragment`. It is a devDependency of the package
# for the same reason: the interop claim is worth verifying, not asserting.
npm install --no-save --silent typescript @types/react @types/node react @angular/core valibot@1.6.0 >/dev/null 2>&1

# npm install rewrites node_modules, so the link and the extracted examples are
# re-established afterwards rather than before.
mkdir -p node_modules/@hilbras ex
ln -sfn "$REPO" node_modules/@hilbras/sdk

if ! N=$(node "$REPO/tools/extract-doc-examples.mjs" "$WORK/ex" "${DOCS[@]}"); then
  echo "HARNESS-ERROR: no examples extracted (stale pattern?)"
  exit 2
fi
echo "examples found: $N  (${#DOCS[@]} documents)"

# Branch on tsc's exit status, not on whether it printed anything: modern npm
# emits "npm notice run ..." on stderr even when the compiler succeeds.
# The toolchain aliases TypeScript 6 as `tsc6`; fall back to `tsc` if a
# dependency provides the plain name.
TSC_BIN="$REPO/node_modules/.bin/tsc6"
[ -x "$TSC_BIN" ] || TSC_BIN="$REPO/node_modules/.bin/tsc"
OUT=$("$TSC_BIN" -p tsconfig.json 2>&1)
STATUS=$?
if [ "$STATUS" -eq 0 ]; then
  echo "OK   all $N examples typecheck against the built package"
else
  echo "FAIL documentation examples do not compile (tsc exit $STATUS):"
  echo "$OUT" | head -40
  exit 1
fi
