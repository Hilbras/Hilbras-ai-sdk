/**
 * @hilbras/sdk — Provider URL composition
 *
 * Catalog base URLs may or may not already contain the API version segment
 * (`https://api.cohere.com/v2` versus `https://api.openai.com/v1`). Adapters
 * used to append their own version unconditionally, which produced
 * `/v2/v2/chat` for Cohere, `/v1/v1/embeddings` for Voyage AI, and a
 * duplicated `/v1` for Hugging Face (review P0-2).
 *
 * `providerUrl` makes the version segment idempotent: the catalog may carry it
 * and the adapter may ask for it, but it is emitted exactly once. A custom
 * `baseUrl` without a version still gets the adapter's segment, so
 * self-hosted and proxy endpoints keep working.
 */

/** Matches a trailing `/v<digits>` or `/v<digits>beta`/`<digits>alpha` segment. */
const TRAILING_VERSION = /\/v\d+(?:beta\d*|alpha\d*)?$/i;

/**
 * Join a provider base URL with a resource path.
 *
 * @param baseUrl Provider base URL; may already end in a version segment.
 * @param path Resource path such as `/chat` or `/models/x:generateContent`.
 * @param version Optional version the resource belongs to, e.g. `"v2"`.
 *
 * @example
 * ```ts
 * providerUrl("https://api.cohere.com/v2", "/chat", "v2");   // https://api.cohere.com/v2/chat
 * providerUrl("https://api.cohere.com", "/chat", "v2");      // https://api.cohere.com/v2/chat
 * providerUrl("https://api.openai.com/v1", "/chat/completions"); // unchanged
 * ```
 */
export function providerUrl(baseUrl: string, path: string, version?: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  const resource = path.startsWith("/") ? path : `/${path}`;

  if (!version) return `${base}${resource}`;

  const normalizedVersion = version.replace(/^\/+/, "").replace(/\/+$/, "");
  if (base.toLowerCase().endsWith(`/${normalizedVersion.toLowerCase()}`)) {
    return `${base}${resource}`;
  }
  if (TRAILING_VERSION.test(base)) {
    // The caller's base URL names a different version (a proxy, or a
    // future API). Respect it rather than stacking two versions.
    return `${base}${resource}`;
  }
  return `${base}/${normalizedVersion}${resource}`;
}
