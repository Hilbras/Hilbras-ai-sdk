import { readFileSync } from "node:fs";
import type { SDKConfig } from "./schema.js";
import { resolveConfig } from "./config-resolver.js";
import { createEnvironmentSource } from "./sources/environment.js";
import { createFileSource } from "./sources/file.js";

/**
 * Load configuration with the legacy precedence and permissive file behavior:
 * defaults < file < environment < runtime overrides.
 */
export function loadConfig(options?: {
  configPath?: string;
  overrides?: Partial<SDKConfig>;
}): SDKConfig {
  const sources = [];
  if (options?.configPath) {
    sources.push(createFileSource({
      path: options.configPath,
      readFile: (path) => readFileSync(path, "utf-8"),
    }));
  }
  sources.push(createEnvironmentSource(
    typeof process !== "undefined" && process.env ? process.env : {},
  ));

  const resolved = resolveConfig({
    sources,
    overrides: options?.overrides,
    strict: false,
  });

  const unsafeUrl = resolved.diagnostics.find((diagnostic) => diagnostic.code === "CONFIG_UNSAFE_PROVIDER_URL");
  if (unsafeUrl) {
    throw new Error(`HILBRAS_PROVIDER_URL rejected by SSRF guard: ${unsafeUrl.message}`);
  }

  return resolved.values;
}
