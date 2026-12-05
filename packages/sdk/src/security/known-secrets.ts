/**
 * @hilbras/sdk — Known credential registry
 *
 * Pattern matching has a floor. `redact()` scrubs `\bsk-[A-Za-z0-9\-_]{20,}`,
 * so a short key such as `sk-local-gateway` sails through untouched and lands in
 * error messages and logs.
 *
 * The SDK knows the credentials it was configured with, so it does not have to
 * guess: registering a key lets it be scrubbed by exact value at any length,
 * with no pattern and therefore no false positives.
 */

/** Below this length a "secret" is as likely to be an ordinary word. */
const MIN_SECRET_LENGTH = 8;

/** Bound the registry so repeated provider churn cannot grow it forever. */
const MAX_KNOWN_SECRETS = 256;

/** value -> registration count. Ref-counted because providers share keys. */
const knownSecrets = new Map<string, number>();

let cachedPattern: { source: string; regex: RegExp } | undefined;

function invalidatePattern(): void {
  cachedPattern = undefined;
}

/**
 * Register a credential so it is scrubbed from any text the SDK emits.
 * Returns an idempotent unregister function; callers that never unregister
 * keep the previous (permanent) behaviour.
 */
export function registerKnownSecret(value: string | undefined | null): () => void {
  if (typeof value === "string" && value.length >= MIN_SECRET_LENGTH) {
    if (!knownSecrets.has(value) && knownSecrets.size >= MAX_KNOWN_SECRETS) {
      const oldest = knownSecrets.keys().next();
      if (!oldest.done) knownSecrets.delete(oldest.value);
    }
    knownSecrets.set(value, (knownSecrets.get(value) ?? 0) + 1);
    invalidatePattern();
  }
  return () => unregisterKnownSecret(value);
}

/** Drop one registration of a credential (for example when a provider is removed). */
export function unregisterKnownSecret(value: string | undefined | null): void {
  if (typeof value !== "string") return;
  const count = knownSecrets.get(value);
  if (count === undefined) return;
  if (count <= 1) knownSecrets.delete(value);
  else knownSecrets.set(value, count - 1);
  invalidatePattern();
}

/**
 * Replace every registered credential in `text` with `[REDACTED]`.
 * A single alternation keeps this O(n) instead of O(secrets x text).
 */
export function redactKnownSecrets(text: string): string {
  if (!text || knownSecrets.size === 0) return text;

  if (cachedPattern === undefined) {
    const sorted = [...knownSecrets.keys()].sort((a, b) => b.length - a.length);
    const source = sorted.map((secret) => secret.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    cachedPattern = { source, regex: new RegExp(source, "g") };
  }

  return text.replace(cachedPattern.regex, "[REDACTED]");
}

/** How many credentials are registered. Test seam. */
export function knownSecretCount(): number {
  return knownSecrets.size;
}

/** Forget every registered credential. Test seam. */
export function clearKnownSecrets(): void {
  knownSecrets.clear();
  invalidatePattern();
}
