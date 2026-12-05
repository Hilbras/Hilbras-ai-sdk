/**
 * @hilbras/sdk — Configuration compatibility facade
 *
 * New code should use `resolveConfig()` and explicit configuration sources.
 * These functions remain as the v3.2-compatible API surface.
 *
 * `loadConfig()` reads from disk and lives in `@hilbras/sdk/node`.
 */

import type { SDKConfig } from "./schema.js";
import { resolveConfig } from "./config-resolver.js";
import { validateBaseUrl } from "../security/url-guard.js";

/** Create a fresh config with overrides (no environment or file loading). */
export function createConfig(overrides?: Partial<SDKConfig>): SDKConfig {
  return resolveConfig({
    sources: [],
    overrides: overrides ?? {},
    strict: false,
  }).values;
}

/**
 * Validate a config using the legacy string-or-null contract.
 * New code should inspect `resolveConfig().diagnostics` instead.
 */
export function validateConfig(config: SDKConfig): string | null {
  if (config.temperature < 0 || config.temperature > 2) {
    return `Temperature must be between 0 and 2, got ${config.temperature}`;
  }
  if (config.maxTokens < 1) {
    return `maxTokens must be positive, got ${config.maxTokens}`;
  }
  if (config.requestTimeoutMs < 1000) {
    return `requestTimeoutMs must be at least 1000, got ${config.requestTimeoutMs}`;
  }
  if (config.maxRetries < 0) {
    return `maxRetries must be non-negative, got ${config.maxRetries}`;
  }
  if (!["none", "error", "info", "debug"].includes(config.logLevel)) {
    return `Invalid logLevel: ${config.logLevel}`;
  }
  for (const provider of config.providers) {
    const guard = validateBaseUrl(provider.baseUrl, { allowInsecure: !!provider.allowInsecure });
    if (!guard.ok) return `Provider ${provider.name}: ${guard.reason}`;
  }
  return null;
}
