/**
 * @hilbras/sdk — runtime environment detection
 *
 * Feature detection here must not rely on `typeof window` or `typeof navigator`
 * alone. Node 21 added a global `navigator` (WHATWG-aligned), so
 * `typeof navigator !== "undefined"` is true on a plain Node server. Treating
 * that as "browser" rejects environment credentials in exactly the runtime that
 * is supposed to use them.
 *
 * The questions we actually need to answer are:
 *   - Is there a real Node-compatible runtime (Node, Bun, Deno) with the host
 *     `process` object, as opposed to a bundler's `process` shim?
 *   - Is this a browser or web-worker context where ambient secrets are exposed
 *     to every visitor?
 */

/** Minimal shape of the parts of `process` we inspect. */
interface ProcessLike {
  versions?: { node?: string; bun?: string; deno?: string };
  env?: Record<string, string | undefined>;
}

function hostProcess(): ProcessLike | undefined {
  const candidate = (globalThis as { process?: ProcessLike }).process;
  return candidate && typeof candidate === "object" ? candidate : undefined;
}

/**
 * True when running on a real server-side JavaScript runtime whose `process`
 * is the host object rather than a bundler shim.
 *
 * Deliberately checks `process.versions` (which no browser bundler polyfills
 * faithfully) instead of `typeof process`. A browser bundle usually defines
 * `process.env` and nothing else.
 */
export function isServerRuntime(): boolean {
  const versions = hostProcess()?.versions;
  if (!versions) return false;
  return Boolean(versions.node ?? versions.bun ?? versions.deno);
}

/**
 * True when running in a browser or web-worker context.
 *
 * Requires a DOM-ish global (`document`) *and* the absence of a host runtime,
 * so jsdom/happy-dom under Node still counts as server-side: SSR and test code
 * legitimately reads `process.env`.
 */
export function isBrowserRuntime(): boolean {
  if (isServerRuntime()) return false;
  const documentLike = (globalThis as { document?: { createElement?: unknown } }).document;
  return documentLike !== undefined && typeof documentLike.createElement === "function";
}

/**
 * True when ambient environment variables may be read.
 *
 * This is the gate for credentials: reading the environment is safe on a
 * server, and unsafe in a browser bundle where the values may have been inlined
 * at build time.
 */
export function hasAmbientEnvironment(): boolean {
  if (!isServerRuntime()) return false;
  const env = hostProcess()?.env;
  return env !== undefined && typeof env === "object";
}
