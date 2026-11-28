/**
 * @hilbras/sdk — Provider Registry
 *
 * Manages registered providers. The client looks up providers here before making calls.
 */

import type { ProviderConfig } from "../types/providers.js";
import { cloneProviderConfig } from "../config/provider-config.js";
import type { Model } from "../types/models.js";
import { ProviderNotFoundError } from "../errors/index.js";

export class ProviderRegistry {
  private _providers = new Map<string, ProviderConfig>();

  /**
   * Resolve a registered provider name case-insensitively.
   *
   * Provider names are canonical PascalCase in the catalog ("OpenAI",
   * "Anthropic"), but requests routinely use the catalog id form ("openai").
   * Matching both spellings avoids a confusing "Provider 'openai' not found"
   * immediately after `addProviderFromCatalog("openai", ...)`.
   * Exact matches win when two entries differ only by case.
   */
  private _resolveKey(name: string): string | undefined {
    if (this._providers.has(name)) return name;
    const lowered = name.toLowerCase();
    for (const key of this._providers.keys()) {
      if (key.toLowerCase() === lowered) return key;
    }
    return undefined;
  }

  add(config: ProviderConfig): void {
    this._providers.set(config.name, cloneProviderConfig(config));
  }

  remove(name: string): boolean {
    const key = this._resolveKey(name);
    return key === undefined ? false : this._providers.delete(key);
  }

  /** Return the canonical registered name for a case-insensitive lookup. */
  canonicalName(name: string): string | undefined {
    return this._resolveKey(name);
  }

  get(name: string): ProviderConfig | undefined {
    const key = this._resolveKey(name);
    const config = key === undefined ? undefined : this._providers.get(key);
    return config ? cloneProviderConfig(config) : undefined;
  }

  getOrThrow(name: string): ProviderConfig {
    const config = this.get(name);
    if (!config) throw new ProviderNotFoundError(name, this.list().map((c) => c.name));
    return config;
  }

  list(): ProviderConfig[] {
    return [...this._providers.values()].map(cloneProviderConfig);
  }

  /**
   * Resolve a provider name from a request URL.
   *
   * Authorization decisions happen at the transport layer, where the request
   * body carries a model but never a provider. Matching the URL back to a
   * registered provider is how the provider for a request is identified.
   * Matches on origin, tolerating base-path prefixes and trailing slashes.
   */
  findByUrl(url: string): string | null {
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      return null;
    }
    const targetOrigin = target.origin.toLowerCase();

    for (const provider of this._providers.values()) {
      let base: URL;
      try {
        base = new URL(provider.baseUrl);
      } catch {
        continue;
      }
      if (base.origin.toLowerCase() !== targetOrigin) continue;

      const basePath = base.pathname.replace(/\/+$/, "");
      if (basePath.length > 0) {
        const targetPath = target.pathname;
        if (targetPath !== basePath && !targetPath.startsWith(`${basePath}/`)) continue;
      }
      return provider.name;
    }
    return null;
  }

  /** Find a model across all providers */
  findModel(modelId: string): { provider: ProviderConfig; model: Model } | null {
    for (const provider of this._providers.values()) {
      const model = provider.models.find((m) => m.id === modelId);
      if (model) return { provider: cloneProviderConfig(provider), model: { ...model, capabilities: { ...model.capabilities } } };
    }
    return null;
  }

  clear(): void {
    this._providers.clear();
  }
}
