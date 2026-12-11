/**
 * @hilbras/sdk — HilbrasClient
 *
 * The main entry point. Manages providers, adapters, and the reliability pipeline.
 * Completely UI-agnostic — works in Node, Bun, Deno, CLI, TUI, VS Code, or browser.
 *
 * Usage:
 *   const client = new HilbrasClient();
 *   client.addProvider({ name: "OpenAI", baseUrl: "https://api.openai.com/v1", ... });
 *   for await (const chunk of client.stream({ provider: "OpenAI", model: "gpt-4", messages })) { ... }
 */

import type { ProviderConfig } from "../types/providers.js";
import type { AIProvider } from "../types/adapter.js";
import type { Message } from "../types/messages.js";
import type { Tool } from "../types/tools.js";
import type { StreamChunk } from "../types/streams.js";
import type { Transport } from "../transport/transport.js";
import type { ExecutionPolicy, ResolvedPolicy } from "../types/policy.js";
import type { RetryConfig } from "../reliability/retry.js";
import type { CircuitBreakerPort } from "../core/execution/ports.js";
import { RequestExecutor } from "../core/execution/request-executor.js";
import { RequestPipeline } from "../core/execution/request-pipeline.js";
import type { RequestOperation } from "../core/execution/request-context.js";
import type { TaskRequirement } from "../types/router.js";
import type { StructuredOutputConfig, StreamObjectOptions, SchemaValidator } from "../types/schema.js";
import type {
  EmbeddingResult,
  ImageResult,
  SpeechResult,
  TranscriptionResult,
  RerankResult,
} from "../types/multi-modal.js";
import { resolveConfig } from "../config/config-resolver.js";
import type { ConfigDiagnostic, ConfigSource, SafeSDKConfig } from "../config/config-schema.js";
import { budgetFromConfig, policyFromConfig, type ResolvedSDKConfig } from "../config/resolved-config.js";
import type { SDKConfig } from "../config/schema.js";
import { createRBACMiddleware } from "../security/rbac.js";
import type {
  AuthorizationDiagnostic,
  ResolveAuthorizationBudget,
} from "../security/authorization.js";
import { ToolPolicy } from "../security/tool-policy.js";
import { composeMiddlewares, type Middleware } from "../middleware/middleware.js";
import { ProviderRegistry } from "../providers/registry.js";
import { cloneProviderConfig } from "../config/provider-config.js";
import { FetchTransport } from "../transport/fetch.js";
import { MiddlewareTransport } from "../transport/middleware-transport.js";
import { getCircuitBreakerRegistry } from "../reliability/circuit-breaker.js";
import { shouldRetry, shouldRetryNetworkError } from "../reliability/retry.js";
import { calculateBackoff, sleep } from "../reliability/backoff.js";
import { ProviderNotFoundError, ModelNotFoundError, CircuitBreakerOpenError, ConfigurationError, RequestValidationError } from "../errors/index.js";

import { AdapterRegistry, getDefaultAdapterRegistry } from "../providers/adapter-registry.js";
import { dictToMessage } from "../types/messages.js";
import { validateBaseUrl } from "../security/url-guard.js";
import { resolvePolicy } from "../reliability/presets.js";
import { ModelRouter } from "../router/model-router.js";
import { buildJsonModeParams } from "../output/structured.js";
import { ClientHooks } from "./hooks.js";
import type { StructuredLogger } from "../telemetry/structured-logger.js";
import type { OpenTelemetryExporter } from "../telemetry/opentelemetry.js";
import type { HookEvent, HookEventType, HookListener } from "../types/observability.js";
import { BudgetTracker } from "../cost/tracker.js";
import type { BudgetConfig, CostReport } from "../cost/types.js";
import { estimateCost, estimateTokens, type Tokenizer } from "../tokens/counter.js";
import { getProviderCatalog, getModelsForProvider, listProviders } from "../catalog/index.js";
import type { AdapterName } from "../types/providers.js";
import type { ModelCapabilities } from "../types/models.js";
import { PluginRegistry } from "../plugin/registry.js";
import type { Plugin } from "../plugin/types.js";
import { registerKnownSecret } from "../security/known-secrets.js";

/**
 * Credential material a provider config carries, so it can be registered for
 * value-based redaction. Covers bearer keys, header auth values, and any extra
 * header whose name looks credential-ish — Bedrock passes its access key id
 * that way.
 */
function credentialsOf(provider: ProviderConfig): string[] {
  const credentials: string[] = [];
  const authentication = provider.authentication;
  if (authentication.type === "bearer") credentials.push(authentication.apiKey);
  if (authentication.type === "header") credentials.push(authentication.value);

  for (const [name, value] of Object.entries(provider.extraHeaders ?? {})) {
    if (/key|token|secret|auth/i.test(name)) credentials.push(value);
  }
  return credentials;
}

/**
 * Per-call overrides for `addProviderFromCatalog`.
 *
 * The SSRF guard and the https requirement stay in force; these options are the
 * explicit opt-outs a catalog entry needs when its default endpoint is not
 * reachable as published (a local Ollama, or an Azure resource host).
 */
export interface CatalogProviderOptions {
  /** Replace the catalog base URL, for example an Azure resource host. */
  baseUrl?: string;
  /** Allow an `http://` (loopback/private) endpoint such as local Ollama. */
  allowInsecure?: boolean;
  /** Additional headers, for example Bedrock SigV4 material. */
  extraHeaders?: Record<string, string>;
  /**
   * Accept a model id the catalog does not list.
   *
   * Ollama users pull their own models and Hugging Face users pick their own
   * repositories, so their model ids are never in the catalog. The id is
   * registered with default capabilities.
   */
  allowUnknownModel?: boolean;
  /** Context window for an unlisted model (default 8192). */
  contextWindow?: number;
  /** Max output tokens for an unlisted model. */
  maxOutput?: number;
  /** Capability names for an unlisted model, e.g. ["streaming", "tools"]. */
  capabilities?: string[];
  /** Azure deployment name, when it differs from the model id. */
  deployment?: string;
  /** Azure api-version query value. */
  apiVersion?: string;
  /** AWS region for a templated Bedrock base URL. */
  region?: string;
}

export interface HilbrasClientConfig {
  /** Custom transport (default: FetchTransport) */
  transport?: Transport;
  /**
   * v2.5.0: Middleware pipeline applied to all transport requests.
   * When provided, the transport is automatically wrapped with a
   * `MiddlewareTransport` that applies the middleware chain.
   *
   * This is a convenience shortcut — if you already have a custom
   * `transport` that wraps middleware, you don't need this.
   *
   * @example
   * ```ts
   * const client = new HilbrasClient({
   *   middleware: composeMiddlewares(authMiddleware(getToken), loggingMiddleware()),
   * });
   * ```
   */
  middleware?: import("../middleware/middleware.js").Middleware;
  /** Custom adapter registry (default: built-in registry with openai, anthropic, etc.) */
  adapterRegistry?: AdapterRegistry;
  /** Default execution policy for all requests (can be overridden per-request) */
  policy?: ExecutionPolicy;
  /** Budget configuration for cost tracking and enforcement */
  budget?: BudgetConfig;
  /**
   * Master switch: allow providers to register http:// baseUrls.
   * Loopback/`.local` is always allowed when this is on. Private network
   * ranges additionally require {@link allowPrivateNetwork}.
   * Defaults to false. Per-provider `allowInsecure: true` overrides this.
   */
  allowInsecureUrls?: boolean;
  /**
   * On top of {@link allowInsecureUrls}, allow private network ranges
   * (10.*, 172.16-31.*, 192.168.*). Defaults to false.
   */
  allowPrivateNetwork?: boolean;
  /**
   * v0.10.0 PR-5: layered SDK config (e.g. from `loadConfig()`).
   * Mapped into `policy` and `budget` if those aren't already set.
   * Precedence: explicit `policy`/`budget` > `sdkConfig.policy`/`sdkConfig.budget`
   * > `DEFAULT_CONFIG`.
   *
   * Currently wired fields: `maxRetries`, `requestTimeoutMs`,
   * `circuitBreakerEnabled`/`circuitBreakerThreshold`/`circuitBreakerResetMs`,
   * `sessionBudget`, `perRequestBudget`.
   */
  sdkConfig?: import("../config/schema.js").SDKConfig;
  /**
   * Canonical v3.3 configuration input. Sources are resolved once during
   * construction using defaults < file/environment sources < runtime values.
   * Existing `sdkConfig` remains supported as a compatibility alias.
   */
  config?: Partial<SDKConfig>;
  /** Explicit configuration sources for the canonical resolver. */
  configSources?: ConfigSource[];
  /** An already-resolved configuration, primarily for framework adapters. */
  resolvedConfig?: ResolvedSDKConfig;
  /**
   * Identity resolution for the authorization middleware installed by
   * `config.rbac`.
   *
   * Without `resolveUserId` the client has no notion of a caller, so a
   * per-user role cannot be selected and a per-role `rateLimit` cannot be
   * keyed. The SDK then reports `RBAC_RATE_LIMIT_UNKEYED` rather than
   * claiming to enforce a limit it cannot apply.
   *
   * @example
   * ```ts
   * new HilbrasClient({
   *   config: { rbac: { roles, defaultRole: "viewer" } },
   *   authorization: {
   *     resolveUserId: () => currentUserId(),
   *     resolveRole: (userId) => roleForUser(userId),
   *   },
   * });
   * ```
   */
  authorization?: {
    /** Resolve the calling identity, or `null` when anonymous. */
    resolveUserId?: () => string | null | undefined;
    /** Map a resolved identity onto a role name. */
    resolveRole?: (userId: string | null) => string | null | undefined;
    /** Supply a per-role budget view for `maxBudgetPerSession`. */
    resolveBudget?: ResolveAuthorizationBudget;
  };
  /**
   * v1.1.0: Optional telemetry sinks. When provided, the client automatically
   * forwards lifecycle events to the configured sinks.
   */
  telemetry?: {
    /** Structured JSON logger for production */
    structuredLogger?: StructuredLogger;
    /** OpenTelemetry exporter for traces and metrics */
    openTelemetry?: OpenTelemetryExporter;
  };
  /**
   * v2.5.0 BUG-04: Optional per-client tokenizer for accurate token counting.
   * When provided, this tokenizer is used instead of the global `setTokenizer()`
   * singleton, allowing multiple clients to use different tokenizers without
   * interfering with each other.
   *
   * @example
   * ```ts
   * import { createTokenizer } from "tiktoken";
   * const enc = await createTokenizer("cl100k_base");
   * const client = new HilbrasClient({
   *   tokenizer: { count: (text) => enc.encode(text).length },
   * });
   * ```
   */
  tokenizer?: Tokenizer;
}

/**
 * Maximum number of authorization diagnostics retained per client. Older
 * entries are dropped so a long-lived client cannot grow without bound.
 */
const AUTHORIZATION_DIAGNOSTIC_LIMIT = 200;

export class HilbrasClient implements AsyncDisposable {
  private _registry = new ProviderRegistry();
  private _transport: Transport;
  private _adapterRegistry: AdapterRegistry;
  private _adapters = new Map<string, AIProvider>();
  /** Unregister functions for credentials registered by each provider. */
  private _secretUnregisters = new Map<string, Array<() => void>>();
  private _defaultPolicy: ExecutionPolicy | undefined;
  private _resolvedConfig: ResolvedSDKConfig;
  private _router: ModelRouter;
  private _hooks = new ClientHooks();
  private _requestCounter = 0;
  private _budgetTracker: BudgetTracker;
  private _allowInsecureUrls: boolean;
  private _allowPrivateNetwork: boolean;
  private _tokenizer: Tokenizer | null;
  private _plugins = new PluginRegistry();
  private _requestExecutor: RequestExecutor;
  private _requestPipeline: RequestPipeline;
  private _toolPolicy: ToolPolicy;
  private _authorizationDiagnostics: AuthorizationDiagnostic[] = [];

  constructor(config?: HilbrasClientConfig) {
    const baseTransport: Transport = config?.transport ?? new FetchTransport({
      allowPrivateNetwork: config?.allowPrivateNetwork ?? false,
    });
    this._transport = baseTransport;
    this._adapterRegistry = config?.adapterRegistry ?? getDefaultAdapterRegistry();
    this._router = new ModelRouter();
    this._allowInsecureUrls = config?.allowInsecureUrls ?? false;
    this._allowPrivateNetwork = config?.allowPrivateNetwork ?? false;
    this._tokenizer = config?.tokenizer ?? null;

    // v3.3.0: resolve layered configuration exactly once at construction.
    const inputConfig = config?.config ?? config?.sdkConfig;
    this._resolvedConfig = config?.resolvedConfig ?? resolveConfig({
      sources: config?.configSources,
      overrides: inputConfig,
      strict: true,
    });
    const resolvedSdk = this._resolvedConfig.values;
    this._defaultPolicy = config?.policy ?? policyFromConfig(resolvedSdk);
    const sdkBudget = budgetFromConfig(resolvedSdk);
    this._budgetTracker = new BudgetTracker(config?.budget ?? sdkBudget);

    // v3.4.0: allowedTools / deniedTools become enforceable. They were part of
    // the schema from the start but nothing consulted them.
    this._toolPolicy = new ToolPolicy({
      allowedTools: resolvedSdk.allowedTools,
      deniedTools: resolvedSdk.deniedTools,
    });

    // v3.4.0: a configured `rbac` block is now live. Provider resolution is
    // read lazily from the registry so providers added after construction are
    // covered by the same policy.
    const middlewareChain: Middleware[] = [];
    if (resolvedSdk.rbac) {
      // The identity is resolved once per request and shared between the user
      // id and role resolvers, so an expensive auth lookup happens only once.
      const identityCache = new WeakMap<object, string | null>();
      const resolveIdentity = (key: object): string | null => {
        const cached = identityCache.get(key);
        if (cached !== undefined) return cached;
        const resolved = config?.authorization?.resolveUserId?.() ?? null;
        identityCache.set(key, resolved);
        return resolved;
      };
      const authorization = config?.authorization;
      middlewareChain.push(createRBACMiddleware(
        resolvedSdk.rbac,
        (ctx) => resolveIdentity(ctx),
        {
          resolveProviderByUrl: (url) => this._registry.findByUrl(url),
          resolveRole: authorization?.resolveRole
            ? (ctx) => authorization.resolveRole!(resolveIdentity(ctx))
            : undefined,
          resolveBudget: authorization?.resolveBudget
            ?? (() => ({ spent: this._budgetTracker.report().totalActual })),
          onDiagnostic: (diagnostic) => {
            this._authorizationDiagnostics.push(diagnostic);
            if (this._authorizationDiagnostics.length > AUTHORIZATION_DIAGNOSTIC_LIMIT) {
              this._authorizationDiagnostics.splice(
                0,
                this._authorizationDiagnostics.length - AUTHORIZATION_DIAGNOSTIC_LIMIT,
              );
            }
          },
        },
      ));
    }
    // v2.5.0: Wrap transport with middleware pipeline when provided
    if (config?.middleware) middlewareChain.push(config.middleware);
    if (middlewareChain.length === 1) {
      this._transport = new MiddlewareTransport(baseTransport, middlewareChain[0]);
    } else if (middlewareChain.length > 1) {
      this._transport = new MiddlewareTransport(baseTransport, composeMiddlewares(...middlewareChain));
    }
    this._requestExecutor = new RequestExecutor({
      policy: {
        resolve: (policy) => resolvePolicy(policy ?? this._defaultPolicy),
      },
      circuitBreakers: {
        getOrCreate: (provider, circuitPolicy) => getCircuitBreakerRegistry().getOrCreate(provider, circuitPolicy),
      },
      adapters: {
        get: (provider) => this._adapters.get(provider),
      },
    });

    this._requestPipeline = new RequestPipeline({
      executor: this._requestExecutor,
      budget: this._budgetTracker,
      plugins: this._plugins,
      emit: (event) => this._emit(event),
      now: () => performance.now(),
      sleep: (ms, signal) => sleep(ms, signal),
      onCircuitOpen: (requestId, provider) => {
        this._emit({ type: "circuit_breaker.open", requestId, timestamp: performance.now(), provider });
      },
    });

    // v1.1.0: Register providers from SDKConfig if provided
    if (resolvedSdk.providers.length > 0) {
      for (const provider of resolvedSdk.providers) {
        if (!this._registry.get(provider.name)) {
          this.addProvider(provider);
        }
      }
    }

    // v1.1.0: Wire telemetry sinks
    if (config?.telemetry?.structuredLogger) {
      config.telemetry.structuredLogger.instrumentClient(this as any);
    }
    if (config?.telemetry?.openTelemetry) {
      config.telemetry.openTelemetry.instrumentClient(this as any);
    }
  }

  /** Subscribe to lifecycle events. Returns an unsubscribe function. */
  on<T extends HookEvent = HookEvent>(event: T["type"], listener: HookListener<T>): () => void {
    return this._hooks.on(event, listener);
  }

  /** Remove a specific listener */
  off(event: HookEventType, listener: HookListener): void {
    this._hooks.off(event, listener);
  }

  /** Remove all listeners */
  removeAllListeners(event?: HookEventType): void {
    this._hooks.removeAll(event);
  }

  // ─── Plugin System ──────────────────────────────────────────────────────

  /**
   * Register one or more plugins with the client. Plugins receive lifecycle
   * hooks that fire around every LLM request.
   *
   * @example
   * ```ts
   * client.use({
   *   name: "logger",
   *   onRequest(ctx) { console.log(`[${ctx.requestId}] → ${ctx.provider}/${ctx.model}`); },
   *   onResponse(ctx) { console.log(`[${ctx.requestId}] ✓ ${ctx.durationMs}ms`); },
   *   onError(ctx) { console.error(`[${ctx.requestId}] ✗ ${ctx.error.message}`); },
   * });
   * ```
   */
  async use(...plugins: Plugin[]): Promise<void> {
    await this._plugins.add(...plugins);
    for (const plugin of plugins) await this._plugins.setup(plugin, this as never);
  }

  private _nextRequestId(): string {
    return `req_${++this._requestCounter}`;
  }

  /**
   * Client-scoped token estimation. Uses the per-client tokenizer when set,
   * otherwise falls back to the global `estimateTokens()`.
   *
   * BUG-04 fix: This prevents multiple clients from fighting over the global
   * `setTokenizer()` singleton.
   */
  private _estimateTokens(text: string): number {
    if (this._tokenizer) return this._tokenizer.count(text);
    return estimateTokens(text);
  }

  private _emit(event: HookEvent): void {
    this._hooks.emit(event);
  }

  // ─── Provider Management ────────────────────────────────────────────────

  addProvider(config: ProviderConfig): void {
    // Validate the identifying fields first. A missing `adapter` used to
    // surface as `No adapter registered for "undefined"`, which names neither
    // the provider nor the key that is absent (review item 8).
    const raw = config as Partial<ProviderConfig> | null | undefined;
    if (!raw || typeof raw !== "object") {
      throw new ConfigurationError(
        "addProvider requires a provider configuration object",
        'Pass { name, adapter, baseUrl, authentication, models }',
      );
    }
    const missing: string[] = [];
    if (typeof raw.name !== "string" || raw.name.trim().length === 0) missing.push("name");
    if (typeof raw.adapter !== "string" || raw.adapter.trim().length === 0) missing.push("adapter");
    if (typeof raw.baseUrl !== "string" || raw.baseUrl.trim().length === 0) missing.push("baseUrl");
    if (!Array.isArray(raw.models)) missing.push("models");
    if (missing.length > 0) {
      throw new ConfigurationError(
        `Provider configuration is missing ${missing.join(", ")}`,
        missing.includes("adapter")
          ? `Set adapter to one of: ${this._adapterRegistry.list().join(", ")}`
          : "Every provider needs a name, a baseUrl, and at least one model",
      );
    }

    const ownedConfig = cloneProviderConfig(config);
    // v0.9.3: SSRF guard. Per-provider `allowInsecure` overrides client-wide
    // `allowInsecureUrls`; local targets require explicit opt-in.
    const guard = validateBaseUrl(ownedConfig.baseUrl, {
      allowInsecure: ownedConfig.allowInsecure ?? this._allowInsecureUrls,
      allowPrivateNetwork: this._allowPrivateNetwork,
    });
    if (!guard.ok) {
      throw new ConfigurationError(
        `Refused to register provider '${ownedConfig.name}': ${guard.reason}`,
      );
    }
    // Remember the credentials so they can be scrubbed by exact value from any
    // error or log line. Pattern matching alone misses short keys: `sk-` needs
    // 20 characters after the prefix. Keep the unregister callbacks so removing
    // the provider releases them (and the registry stays bounded).
    this.removeProvider(ownedConfig.name);
    const unregisters = [...credentialsOf(ownedConfig)].map((secret) =>
      registerKnownSecret(secret),
    );
    this._secretUnregisters.set(ownedConfig.name, unregisters);
    const adapter = this._adapterRegistry.create(ownedConfig.adapter, {
      provider: ownedConfig,
      transport: this._transport,
    });
    this._registry.add(ownedConfig);
    this._adapters.set(ownedConfig.name, adapter);
    this._router.updateProviders(this._registry.list().map((p) => p.name));
  }

  removeProvider(name: string): void {
    for (const unregister of this._secretUnregisters.get(name) ?? []) unregister();
    this._secretUnregisters.delete(name);
    this._registry.remove(name);
    this._adapters.delete(name);
    this._router.updateProviders(this._registry.list().map((p) => p.name));
  }

  getProvider(name: string) {
    return this._registry.get(name);
  }

  listProviders() {
    return this._registry.list();
  }

  /** Return a redacted snapshot of the resolved client configuration. */
  getConfigSnapshot(): SafeSDKConfig {
    return this._resolvedConfig.safeSnapshot();
  }

  /** Return configuration diagnostics without secret values. */
  getConfigDiagnostics(): ConfigDiagnostic[] {
    return this._resolvedConfig.diagnostics.map((diagnostic) => ({ ...diagnostic }));
  }

  /**
   * Return the enforced tool policy derived from `allowedTools` and
   * `deniedTools`. Pass it to a `ToolLoopAgent` to make tool execution obey the
   * same policy the client admits requests under.
   */
  getToolPolicy(): ToolPolicy {
    return this._toolPolicy;
  }

  /**
   * Return the redacted authorization decision log in decision order, bounded
   * to the most recent entries. Empty when no `rbac` policy is configured.
   */
  getAuthorizationDiagnostics(): AuthorizationDiagnostic[] {
    return this._authorizationDiagnostics.map((diagnostic) => ({ ...diagnostic }));
  }

  /**
   * Throw when any of the supplied tool names is not permitted by the client's
   * tool policy. Called on the request-admission path so a request that would
   * use a denied tool fails before a provider call is made.
   */
  private _assertToolsAllowed(toolNames: readonly string[]): void {
    if (this._toolPolicy.isEmpty()) return;
    const violation = this._toolPolicy.checkAll(toolNames);
    if (violation) throw new Error(violation.reason ?? "tool is not permitted by policy");
  }

  /**
   * Add a provider from the built-in catalog with one line.
   *
   * @example
   * ```ts
   * client.addProviderFromCatalog("openai", "gpt-4o", process.env.OPENAI_API_KEY!);
   * // Local Ollama needs an explicit opt-in for http://localhost, and its model
   * // ids are never in the catalog
   * client.addProviderFromCatalog("ollama", "my-model:7b", "", {
   *   allowInsecure: true,
   *   allowUnknownModel: true,
   * });
   * // Azure needs your own resource host, and the deployment is account-chosen
   * client.addProviderFromCatalog("azure", "gpt-4o", key, {
   *   baseUrl: "https://my-resource.openai.azure.com",
   *   deployment: "prod-gpt4o",
   *   apiVersion: "2024-10-21",
   * });
   * ```
   */
  addProviderFromCatalog(
    providerId: string,
    modelId: string,
    apiKey: string,
    options?: CatalogProviderOptions,
  ): string {
    const catalogProviderId = listProviders().find((id) => id.toLowerCase() === providerId.toLowerCase()) ?? providerId;
    const provider = getProviderCatalog(catalogProviderId);
    if (!provider) throw new ConfigurationError(`Unknown provider: ${providerId}`, `Available catalog providers: ${listProviders().join(", ")}`);
    const models = getModelsForProvider(catalogProviderId);
    const model = models.find((m) => m.id === modelId);
    // Ollama users pull their own models and Hugging Face users pick their own
    // repositories, so a strict catalog lookup breaks the local-model path on
    // its first line (review item 1).
    if (!model && !options?.allowUnknownModel) {
      throw new ConfigurationError(
        `Model ${modelId} not found for provider ${providerId}; pass { allowUnknownModel: true } to register any id`,
        `Available models for ${providerId}: ${models.map((m) => m.id).join(", ")}`,
      );
    }
    const resolvedModel = model ?? {
      id: modelId,
      contextWindow: options?.contextWindow ?? 8_192,
      maxOutput: options?.maxOutput,
      capabilities: options?.capabilities ?? [],
    };

    // The catalog carries documentation placeholders for resources that only
    // exist per account. Copying one registers a host that can never resolve
    // (review P0-4: Azure shipped `your-resource.openai.azure.com`).
    if (/your-resource\./i.test(provider.baseUrl) && !options?.baseUrl) {
      throw new ConfigurationError(
        `Provider '${catalogProviderId}' needs your own resource URL; the catalog value (${provider.baseUrl}) is a placeholder`,
        `Call addProviderFromCatalog("${catalogProviderId}", model, key, { baseUrl: "https://<your-resource>.openai.azure.com" })`,
      );
    }

    // Vertex routes by project and location, which the catalog cannot know.
    // Narrow on purpose: Bedrock also carries a `{region}` template but is a
    // separate adapter that takes SigV4 material.
    if (catalogProviderId === "google-vertex") {
      const vertexBase = options?.baseUrl ?? provider.baseUrl;
      // A base URL without a project segment built `/projects//locations/...`
      // (review item 4), so require an actual project id.
      if (!/\/v1\/projects\/[^/]+\/locations\/[^/]+/.test(vertexBase)) {
        throw new ConfigurationError(
          `Provider '${catalogProviderId}' needs your project and location; got (${vertexBase})`,
          `Call addProviderFromCatalog("${catalogProviderId}", model, key, { baseUrl: "https://us-central1-aiplatform.googleapis.com/v1/projects/<project>/locations/us-central1" })`,
        );
      }
    }

    // Bedrock's catalog base URL is `https://bedrock-runtime.{region}.amazonaws.com`.
    // The adapter cannot fill that in from a URL it is given, so substitute the
    // region here and refuse to register a host that still contains braces
    // (review item 3).
    let baseUrl = options?.baseUrl ?? provider.baseUrl;
    if (/\{region\}/i.test(baseUrl)) {
      const region = options?.region ?? options?.extraHeaders?.["x-aws-region"];
      if (!region) {
        throw new ConfigurationError(
          `Provider '${catalogProviderId}' needs an AWS region; the catalog value (${baseUrl}) is a template`,
          `Call addProviderFromCatalog("${catalogProviderId}", model, key, { region: "us-east-1", extraHeaders: { "x-aws-access-key-id": accessKeyId } })`,
        );
      }
      baseUrl = baseUrl.replace(/\{region\}/gi, region);
    }
    if (/[{}]/.test(baseUrl)) {
      throw new ConfigurationError(
        `Provider '${catalogProviderId}' base URL still contains a template placeholder (${baseUrl})`,
        "Pass { baseUrl } with a concrete URL, or { region } for a templated Bedrock endpoint",
      );
    }

    // The SSRF guard stays on by default; a local endpoint requires the same
    // explicit opt-in `addProvider` already enforces, surfaced here with the
    // flag in the message (review P0-5).
    const isLocalDefault = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//i.test(provider.baseUrl);
    if (isLocalDefault && !options?.allowInsecure) {
      throw new ConfigurationError(
        `Provider '${catalogProviderId}' points at a local endpoint (${provider.baseUrl}) and needs { allowInsecure: true }`,
        `Call addProviderFromCatalog("${catalogProviderId}", model, "", { allowInsecure: true })`,
      );
    }

    const adapter = provider.adapters[0] as AdapterName ?? "openai-compatible";
    // Register under the catalog id, not the display name. Requests name a
    // provider by id ("google-genai"), and registering "Google Gemini" made
    // every such call fail with ProviderNotFoundError (review P0-1). The
    // display name stays available through `client.getProvider(...).label`.
    this.addProvider({
      name: catalogProviderId,
      label: provider.name,
      baseUrl,
      authentication: { type: "bearer", apiKey },
      adapter,
      allowInsecure: options?.allowInsecure,
      extraHeaders: options?.extraHeaders,
      deployment: options?.deployment,
      apiVersion: options?.apiVersion,
      models: [
        {
          id: resolvedModel.id,
          contextWindow: resolvedModel.contextWindow,
          maxOutputTokens: resolvedModel.maxOutput,
          capabilities: this._parseCapabilities(resolvedModel.capabilities, catalogProviderId),
        },
      ],
    });
    return catalogProviderId;
  }

  /**
   * v4.0.0: register a catalog provider with an additional DNS-resolution
   * SSRF preflight. The base URL is resolved and every returned address is
   * validated before the provider is added, closing the resolve-time gap
   * that string-only validation cannot cover.
   */
  async addProviderFromCatalogStrict(
    providerId: string,
    modelId: string,
    apiKey: string,
  ): Promise<string> {
    const catalogProviderId =
      listProviders().find((id) => id.toLowerCase() === providerId.toLowerCase()) ?? providerId;
    const provider = getProviderCatalog(catalogProviderId);
    if (!provider) throw new ConfigurationError(`Unknown provider: ${providerId}`);
    const { validateResolvedHostname } = await import("../security/dns-guard.js");
    const hostname = new URL(provider.baseUrl).hostname;
    const dns = await validateResolvedHostname(hostname);
    if (!dns.ok) {
      throw new ConfigurationError(
        `Provider '${providerId}' rejected by DNS SSRF guard: ${dns.reason ?? "unknown reason"}`,
      );    }
    return this.addProviderFromCatalog(providerId, modelId, apiKey);
  }

  /** Access the adapter registry for plugins */
  get adapterRegistry(): AdapterRegistry {
    return this._adapterRegistry;
  }

  /**
   * Parse catalog capabilities string array to ModelCapabilities object.
   */
  private _parseCapabilities(capabilities: string[], providerId: string): ModelCapabilities {
    const cap: ModelCapabilities = {
      streaming: false,
      tools: false,
      vision: false,
      reasoning: false,
      structuredOutput: false,
      parallelTools: false,
      systemPrompts: false,
      embeddings: false,
      imageGeneration: false,
      speech: false,
      transcription: false,
      reranking: false,
    };
    for (const c of capabilities) {
      if (c in cap) cap[c as keyof ModelCapabilities] = true;
    }
    // Provider-specific defaults
    if (providerId === "openai" || providerId === "anthropic" || providerId === "google") {
      cap.systemPrompts = true;
    }
    return cap;
  }

  /** Access the model router */
  get router(): ModelRouter {
    return this._router;
  }

  /**
   * Explain a routing decision — returns the best model with full audit trail.
   * Always includes rejected candidates for debugging.
   *
   * @example
   * const decision = client.explain({ task: "coding", needsTools: true, maxCost: 0.05 });
   * console.log(decision.reasons);
   */
  explain(requirements: TaskRequirement): import("../types/router.js").RoutingResult | null {
    return this._router.explain(requirements);
  }

  /**
   * Create an execution plan — the full decision about how to execute a request.
   * Includes primary model, fallbacks, cost estimates, and reasoning.
   *
   * @example
   * const plan = client.plan({ task: "coding", messages, policy: { allowFallback: true } });
   * console.log(plan.estimatedTotalCost);
   */
  plan(requirements: TaskRequirement & { messages?: Array<Record<string, unknown> | Message> }): import("../types/execution.js").ExecutionPlan | null {
    const requestId = this._nextRequestId();
    return this._router.plan(requirements, requestId);
  }

  /** Get fallback candidates for a failed request */
  private _getFallbacks(excludeModels: string[], requirements: { task?: string; needsVision?: boolean; needsTools?: boolean; needsReasoning?: boolean; needsStructuredOutput?: boolean; maxCost?: number; budget?: "low" | "medium" | "high"; excludeModels?: string[]; preferredProvider?: string }): Array<{ provider: string; model: string }> {
    const results = this._router.evaluate(requirements as TaskRequirement, false);
    const candidates: Array<{ provider: string; model: string }> = [];
    for (const result of results) {
      if (excludeModels.includes(result.model)) continue;
      // A fallback must be a model its provider actually declares, matching
      // the primary path's ModelNotFoundError allowlist. Without this filter
      // the router's global catalog can select an undeclared model.
      const config = this._registry.get(result.provider);
      if (!config || !config.models.some((model) => model.id === result.model)) continue;
      candidates.push({ provider: result.provider, model: result.model });
      if (candidates.length === 3) break;
    }
    return candidates;
  }

  // ─── Cost Tracking ──────────────────────────────────────────────────────

  /** Access the cost tracker */
  get cost(): BudgetTracker { return this._budgetTracker; }

  /** Get the current cost report */
  costReport(): CostReport { return this._budgetTracker.report(); }

  /** Check if budget is exhausted */
  isBudgetExhausted(): boolean { return this._budgetTracker.isBudgetExhausted(); }

  findModel(modelId: string) {
    return this._registry.findModel(modelId);
  }

  // ─── Adapter Lookup ─────────────────────────────────────────────────────

  private _getAdapter(providerName: string): AIProvider {
    // Provider names are canonical PascalCase in the catalog ("OpenAI"), but
    // requests may use the lowercase catalog id ("openai"). Resolve through
    // the registry so both spellings reach the same adapter (issue #121).
    const canonical = this._registry.canonicalName(providerName) ?? providerName;
    const adapter = this._adapters.get(canonical);
    if (!adapter) throw new ProviderNotFoundError(providerName, this._registry.list().map((c) => c.name));
    return adapter;
  }

  // ─── Request Pre-Flight (v0.10.0 PR-4) ───────────────────────────────

  /**
   * Resolve the per-request reliability primitives: policy, circuit-breaker,
   * retry config, and timeout-wrapped signal. Both `stream()` and `complete()`
   * did this work inline with near-duplicate code. Now they share this
   * helper. Pure refactor: the returned values are byte-for-byte equivalent
   * to what the inline code produced before PR-4.
   */
  private _prepareRequest(
    requestId: string,
    providerName: string,
    providerConfig: ProviderConfig,
    policy: ExecutionPolicy | undefined,
    userSignal: AbortSignal | undefined,
    operation: RequestOperation = "complete",
  ): {
    resolved: ResolvedPolicy;
    circuitBreaker: CircuitBreakerPort | undefined;
    retryConfig: RetryConfig;
    beginAttempt: () => AbortSignal | undefined;
    dispose: () => void;
  } {
    try {
      const prepared = this._requestExecutor.prepare({
        requestId,
        operation,
        provider: providerName,
        model: providerConfig.models[0]?.id ?? "",
        policy,
        providerTimeoutMs: providerConfig.timeout,
        callerSignal: userSignal,
      });
      return {
        resolved: prepared.context.policy,
        circuitBreaker: prepared.circuitBreaker,
        retryConfig: prepared.retryConfig,
        beginAttempt: prepared.beginAttempt,
        dispose: prepared.dispose,
      };
    } catch (error) {
      if (error instanceof CircuitBreakerOpenError) {
        this._emit({ type: "circuit_breaker.open", requestId, timestamp: performance.now(), provider: providerName });
      }
      throw error;
    }
  }

  // ─── Provider/Model Resolution ──────────────────────────────────────────

  private _resolveProviderModel(params: {
    provider?: string;
    model?: string;
    task?: string;
    needsVision?: boolean;
    needsTools?: boolean;
    needsReasoning?: boolean;
    needsStructuredOutput?: boolean;
    maxCost?: number;
    budget?: "low" | "medium" | "high";
    excludeModels?: string[];
    preferredProvider?: string;
    hasOutput?: boolean;
  }): {
    providerName: string;
    modelId: string;
    score: number;
    reasons: string[];
  } {
    // If explicit provider + model, use them directly. Canonicalize the
    // provider name so a lowercase catalog id ("openai") resolves to the
    // registered PascalCase entry ("OpenAI") — issue #121.
    if (params.provider && params.model) {
      return {
        providerName: this._registry.canonicalName(params.provider) ?? params.provider,
        modelId: params.model,
        score: 0,
        reasons: ["Explicit provider/model"],
      };
    }

    // Auto-connect: structured output requirement → router capability filter
    const needsStructured = params.needsStructuredOutput ?? params.hasOutput ?? false;

    // Route via the model router
    const result = this._router.best({
      task: params.task as import("../types/router.js").TaskType | undefined,
      needsVision: params.needsVision,
      needsTools: params.needsTools,
      needsReasoning: params.needsReasoning,
      needsStructuredOutput: needsStructured,
      maxCost: params.maxCost,
      budget: params.budget,
      excludeModels: params.excludeModels,
      preferredProvider: params.preferredProvider,
    });

    if (!result) {
      throw new Error(
        "No model found matching the given requirements. " +
        "Try relaxing constraints or registering more providers."
      );
    }

    return {
      providerName: result.provider,
      modelId: result.model,
      score: result.score,
      reasons: result.reasons,
    };
  }

  // ─── Message Normalization ──────────────────────────────────────────────

  private _normalizeMessages(raw: Array<Record<string, unknown> | Message>): Message[] {
    return raw.map((m) => {
      if ("role" in m && typeof (m as Message).role === "string") {
        return m as Message;
      }
      return dictToMessage(m as Record<string, unknown>);
    });
  }

  // ─── Streaming ──────────────────────────────────────────────────────────

  async *stream(params: {
    provider?: string;
    model?: string;
    messages: Array<Record<string, unknown> | Message>;
    temperature?: number;
    maxTokens?: number;
    tools?: Tool[];
    extra?: Record<string, unknown>;
    signal?: AbortSignal;
    /** Per-request execution policy (overrides client default) */
    policy?: ExecutionPolicy;
    /** Task requirements for automatic model routing (when provider/model are omitted) */
    task?: string;
    needsVision?: boolean;
    needsTools?: boolean;
    needsReasoning?: boolean;
    needsStructuredOutput?: boolean;
    maxCost?: number;
    budget?: "low" | "medium" | "high";
    excludeModels?: string[];
    preferredProvider?: string;
  }): AsyncGenerator<StreamChunk> {
    const requestId = this._nextRequestId();
    const startTime = performance.now();
    this._emit({ type: "request.start", requestId, timestamp: startTime, provider: params.provider, model: params.model, task: params.task });

    // Resolve provider + model — either explicit or via router
    const { providerName, modelId, score, reasons } = this._resolveProviderModel(params);
    const providerConfig = this._registry.getOrThrow(providerName);
    const model = providerConfig.models.find((m) => m.id === modelId);
    if (!model) throw new ModelNotFoundError(modelId, providerName, providerConfig.models.map((m) => m.id));

    // Tool admission must run on every entry point. complete() and streamText()
    // already do this; stream() previously forwarded a denied schema to the
    // provider (audit finding F-5).
    if (params.tools) {
      this._assertToolsAllowed(params.tools.map((tool) => tool.function.name));
    }

    this._emit({ type: "routing.resolved", requestId, timestamp: performance.now(), provider: providerName, model: modelId, score, reasons });

    const messages = this._normalizeMessages(params.messages);
    const estimatedCost = this._budgetTracker.estimate(
      modelId,
      providerName,
      this._estimateTokens(messages.map((m) => m.content ?? "").join("")),
      params.maxTokens,
    );
    yield* this._requestPipeline.runStream({
      requestId,
      startTime,
      provider: providerName,
      model: modelId,
      messages,
      params: {
        model: modelId,
        messages,
        temperature: params.temperature,
        maxTokens: params.maxTokens,
        tools: params.tools,
        extra: params.extra,
      },
      estimatedCost,
      policy: params.policy,
      providerTimeoutMs: providerConfig.timeout,
      callerSignal: params.signal,
      fallbackCandidates: (excludeModels) => this._getFallbacks(excludeModels, params),
      estimateFallbackCost: (candidate) => this._budgetTracker.estimate(
        candidate.model,
        candidate.provider,
        this._estimateTokens(messages.map((m) => m.content ?? "").join("")),
        params.maxTokens,
      ),
      getProviderTimeout: (provider) => this._registry.get(provider)?.timeout,
    });
  }

  // ─── Non-Streaming Completion ───────────────────────────────────────────

  async complete<T = string>(params: {
    provider?: string;
    model?: string;
    messages: Array<Record<string, unknown> | Message>;
    temperature?: number;
    maxTokens?: number;
    tools?: Tool[];
    extra?: Record<string, unknown>;
    signal?: AbortSignal;
    /** Per-request execution policy (overrides client default) */
    policy?: ExecutionPolicy;
    /** Structured output config — validates and auto-repairs */
    output?: StructuredOutputConfig<T>;
    /** Task requirements for automatic model routing (when provider/model are omitted) */
    task?: string;
    needsVision?: boolean;
    needsTools?: boolean;
    needsReasoning?: boolean;
    needsStructuredOutput?: boolean;
    maxCost?: number;
    budget?: "low" | "medium" | "high";
    excludeModels?: string[];
    preferredProvider?: string;
  }): Promise<T> {
    const requestId = this._nextRequestId();
    const startTime = performance.now();

    // v3.4.0: reject a request that would use a tool the policy forbids before
    // any provider call is made.
    if (params.tools) this._assertToolsAllowed(params.tools.map((tool) => tool.function.name));

    this._emit({ type: "request.start", requestId, timestamp: startTime, provider: params.provider, model: params.model, task: params.task });

    // Resolve provider + model — either explicit or via router
    const resolved_ = this._resolveProviderModel({ ...params, hasOutput: !!params.output });
    const providerConfig = this._registry.getOrThrow(resolved_.providerName);
    const model = providerConfig.models.find((m) => m.id === resolved_.modelId);
    if (!model && providerConfig.models.length > 0) {
      throw new ModelNotFoundError(resolved_.modelId, resolved_.providerName, providerConfig.models.map((m) => m.id));
    }
    const providerName = resolved_.providerName;
    const modelId = resolved_.modelId;

    this._emit({ type: "routing.resolved", requestId, timestamp: performance.now(), provider: providerName, model: modelId, score: resolved_.score, reasons: resolved_.reasons });

    if (!params.output) {
      const messages = this._normalizeMessages(params.messages);
      const estimatedCost = this._budgetTracker.estimate(
        modelId,
        providerName,
        this._estimateTokens(messages.map((m) => m.content ?? "").join("")),
        params.maxTokens,
      );
      return this._requestPipeline.runComplete({
        requestId,
        startTime,
        provider: providerName,
        model: modelId,
        messages,
        params: {
          model: modelId,
          messages,
          temperature: params.temperature,
          maxTokens: params.maxTokens,
          tools: params.tools,
          extra: params.extra,
        },
        estimatedCost,
        policy: params.policy,
        providerTimeoutMs: providerConfig.timeout,
        callerSignal: params.signal,
        fallbackCandidates: (excludeModels) => this._getFallbacks(excludeModels, params),
        estimateFallbackCost: (candidate) => this._budgetTracker.estimate(
          candidate.model,
          candidate.provider,
          this._estimateTokens(messages.map((m) => m.content ?? "").join("")),
          params.maxTokens,
        ),
        getProviderTimeout: (provider) => this._registry.get(provider)?.timeout,
      }) as Promise<T>;
    }

    if (params.output) {
      const messages = this._normalizeMessages(params.messages);
      const estimatedCost = this._budgetTracker.estimate(
        modelId,
        providerName,
        this._estimateTokens(messages.map((m) => m.content ?? "").join("")),
        params.maxTokens,
      );
      return this._requestPipeline.runStructuredComplete({
        requestId,
        startTime,
        provider: providerName,
        model: modelId,
        messages,
        params: {
          model: modelId,
          messages,
          temperature: params.temperature,
          maxTokens: params.maxTokens,
          tools: params.tools,
          extra: params.extra,
        },
        estimatedCost,
        policy: params.policy,
        providerTimeoutMs: providerConfig.timeout,
        callerSignal: params.signal,
        output: params.output,
        jsonModeParams: (provider) => {
          const adapter = this._adapters.get(provider);
          return adapter ? buildJsonModeParams(adapter.id) : {};
        },
        fallbackCandidates: (excludeModels) => this._getFallbacks(excludeModels, { ...params, needsStructuredOutput: true }),
        estimateFallbackCost: (candidate) => this._budgetTracker.estimate(
          candidate.model,
          candidate.provider,
          this._estimateTokens(messages.map((m) => m.content ?? "").join("")),
          params.maxTokens,
        ),
        getProviderTimeout: (provider) => this._registry.get(provider)?.timeout,
      }) as Promise<T>;
    }

    throw new Error("Unreachable completion state");
  }

  // ─── Multi-Modal Reliability Pipeline ──────────────────────────────────

  /**
   * Run a multi-modal adapter method with retry, circuit breaker, timeout,
   * and hook events.
   *
   * v3.2.0 intentionally keeps multimodal calls outside the logical budget
   * pipeline until provider-specific pricing and reservation semantics are
   * defined. They share the one-attempt reliability preparation, but do not
   * silently reserve or settle new costs.
   */
  private async _runMultiModal<T>(
    requestId: string,
    providerName: string,
    modelId: string,
    operation: string,
    fn: (signal: AbortSignal | undefined) => Promise<T>,
    userSignal: AbortSignal | undefined,
    /**
     * Token counts for the reservation.
     *
     * Multi-modal calls were the one path that never touched the budget: an
     * `embed` under a `sessionBudget` recorded `requestCount: 0`, so a budget
     * could not see — let alone refuse — any of the five non-chat operations.
     * The reservation is made from these counts before the provider is called,
     * exactly like `complete`.
     *
     * Output tokens are 0 for embeddings and rerank, which are input-priced.
     * Image, speech and transcription are billed per image/second/character,
     * which this shape cannot represent, so they reserve the input cost only
     * and the docs say so.
     */
    tokens: { input: number; output: number; unitAmount?: number } = { input: 0, output: 0 },
  ): Promise<T> {
    const startTime = performance.now();
    this._emit({ type: "request.start", requestId, timestamp: startTime, provider: providerName, model: modelId });

    const providerConfig = this._registry.get(providerName);
    const { resolved, circuitBreaker, retryConfig, beginAttempt, dispose } = this._prepareRequest(
      requestId, providerName, providerConfig ?? { name: providerName, baseUrl: "", authentication: { type: "none" }, adapter: "openai-compatible" } as ProviderConfig, undefined, userSignal,
    );

    /*
     * Refuse an unpriced model when a budget is configured, on the same rule the
     * pipeline applies to chat: a budget that cannot price a call cannot bound
     * it. Without this, `budget.allowUnpricedModels: false` was silently true
     * for every multi-modal operation.
     */
    /*
     * `BudgetTracker.estimate` prices tokens only, so a per-image model would
     * estimate at $0 here and be refused as unpriced. Add the unit cost from the
     * price table directly: one unit is the floor when the caller cannot say how
     * many images, seconds or characters the request will produce.
     */
    const unitPriced = estimateCost(0, 0, providerName, modelId, tokens.unitAmount).unitCost;
    const estimatedCost = this._budgetTracker.estimate(modelId, providerName, tokens.input, tokens.output) + unitPriced;
    if (estimatedCost === 0 && this._budgetTracker.requiresPricedModels?.() === true) {
      throw new RequestValidationError(
        `No price is known for model "${modelId}" (provider "${providerName}"), so the configured budget cannot be enforced`,
        `Add a pricing entry, or set budget.allowUnpricedModels: true to accept unaccounted spend`,
      );
    }

    const reservation = this._budgetTracker.reserve(requestId, estimatedCost);
    if (!reservation) {
      // Same error the chat pipeline raises, so a caller sees one shape for
      // "the budget refused this" whichever path it came from.
      const remaining = this._budgetTracker.report().remainingBudget;
      throw new ConfigurationError(
        `Budget reservation rejected — ${operation} on "${modelId}" at $${estimatedCost.toFixed(4)} would exceed budget` +
          (remaining === null ? "" : ` (remaining $${remaining.toFixed(4)})`),
        "Raise the budget or reduce the input size",
      );
    }

    let lastError: Error | undefined;
    const maxAttempts = resolved.retry.maxRetries + 1;

    try {
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          const result = await fn(beginAttempt());
          circuitBreaker?.recordSuccess();
          /*
           * Settle at the measured cost. Embeddings report usage, so their real
           * input tokens replace the estimate; everything else settles at the
           * estimate, which is the honest bound for a per-item price this
           * tracker cannot model.
           */
          const usage = (result as { usage?: { inputTokens?: number; totalTokens?: number } }).usage;
          const actualInput = typeof usage?.inputTokens === "number" ? usage.inputTokens : tokens.input;
          const settledCost =
            this._budgetTracker.estimate(modelId, providerName, actualInput, tokens.output) +
            estimateCost(0, 0, providerName, modelId, tokens.unitAmount).unitCost;
          this._budgetTracker.settle(requestId, settledCost, {
            provider: providerName,
            model: modelId,
            phase: operation,
          });
          this._emit({ type: "request.completed", requestId, timestamp: performance.now(), provider: providerName, model: modelId, durationMs: performance.now() - startTime, attempts: attempt + 1, structuredOutput: false });
          return result;
        } catch (err) {
          lastError = err instanceof Error ? err : new Error(String(err));

          // Caller cancellation is not a provider failure: do not retry it, and
          // do not count it against the circuit breaker.
          if (userSignal?.aborted) {
            this._emit({ type: "request.failed", requestId, timestamp: performance.now(), provider: providerName, model: modelId, durationMs: performance.now() - startTime, attempts: attempt + 1, error: lastError.message });
            throw lastError;
          }

          const status = (err as { status?: number }).status ?? 0;
          // Gate on status when there is one. The network classifier ignores the
          // status and defaults on, so `A || B` retried 401/403/404 as well.
          const retryable = status > 0
            ? shouldRetry(status, attempt, retryConfig)
            : shouldRetryNetworkError(attempt, retryConfig);
          circuitBreaker?.recordFailure(lastError);

          if (retryable && attempt < maxAttempts - 1) {
            const delay = calculateBackoff(attempt, resolved.backoff);
            this._emit({ type: "request.retrying", requestId, timestamp: performance.now(), provider: providerName, attempt, delayMs: delay, reason: lastError.message });
            await sleep(delay, userSignal);
            continue;
          }

          this._emit({ type: "request.failed", requestId, timestamp: performance.now(), provider: providerName, model: modelId, durationMs: performance.now() - startTime, attempts: attempt + 1, error: lastError.message });
          throw lastError;
        }
      }
    } finally {
      // A failed multi-modal call must not keep budget held; the path had no
      // reservation at all before this change, so nothing released it.
      this._budgetTracker.release(requestId);
      dispose();
    }

    throw lastError!;
  }

  // ─── Multi-Modal: Embeddings ──────────────────────────────────────────

  async embed(params: {
    provider: string;
    model: string;
    input: string | string[];
    dimensions?: number;
    signal?: AbortSignal;
  }): Promise<EmbeddingResult> {
    this._requireFields("embed", params as unknown as Record<string, unknown>, {
      provider: "string",
      model: "string",
      input: "string|string[]",
    });
    const adapter = this._getAdapter(params.provider);
    if (!adapter.embed) {
      throw new ConfigurationError(
        `Provider "${params.provider}" does not support embeddings`,
        `Providers supporting embeddings: openai, voyageai, cohere, huggingface, google-vertex, google-genai`,
      );
    }
    const requestId = this._nextRequestId();
    const embedInput = Array.isArray(params.input) ? params.input.join("") : params.input;
    return this._runMultiModal(requestId, params.provider, params.model, "embed", (signal) =>
      adapter.embed!({ model: params.model, input: params.input, dimensions: params.dimensions, signal }),
    params.signal, { input: this._estimateTokens(embedInput), output: 0 });
  }

  /**
   * Validate the required fields of a multi-modal request before reaching an
   * adapter. A missing `file` on `transcribe` used to surface as
   * `TypeError: Cannot read properties of undefined (reading 'byteLength')`
   * from inside the adapter (review item 7).
   */
  private _requireFields(
    operation: string,
    params: Record<string, unknown>,
    spec: Record<string, string>,
  ): void {
    for (const [field, expectation] of Object.entries(spec)) {
      const value = params[field];
      const valid =
        expectation === "string" || expectation === "string|string[]"
          ? typeof value === "string" || (expectation === "string|string[]" && Array.isArray(value) && value.every((v) => typeof v === "string"))
          : expectation === "file"
            ? value instanceof File || value instanceof Blob || value instanceof Uint8Array || (typeof value === "object" && value !== null && "byteLength" in (value as object))
            : value !== undefined && value !== null;
      if (!valid) {
        const got = value === undefined ? "undefined" : value === null ? "null" : typeof value;
        throw new RequestValidationError(
          `${operation} requires "${field}" (${expectation}); received ${got}`,
          `Pass ${field} as ${expectation}`,
        );
      }
    }
  }

  // ─── Multi-Modal: Image Generation ────────────────────────────────────

  async generateImage(params: {
    provider: string;
    model: string;
    prompt: string;
    n?: number;
    size?: import("../types/multi-modal.js").ImageSize;
    quality?: import("../types/multi-modal.js").ImageQuality;
    style?: import("../types/multi-modal.js").ImageStyle;
    responseFormat?: "url" | "b64_json";
    signal?: AbortSignal;
  }): Promise<ImageResult> {
    this._requireFields("generateImage", params as unknown as Record<string, unknown>, {
      provider: "string",
      model: "string",
      prompt: "string",
    });
    const adapter = this._getAdapter(params.provider);
    if (!adapter.generateImage) {
      throw new ConfigurationError(
        `Provider "${params.provider}" does not support image generation`,
        `Providers supporting image generation: openai (DALL-E), google-genai, stability-ai`,
      );
    }
    const requestId = this._nextRequestId();
    return this._runMultiModal(requestId, params.provider, params.model, "generateImage", (signal) =>
      adapter.generateImage!({
        model: params.model, prompt: params.prompt, n: params.n, size: params.size,
        quality: params.quality, style: params.style, responseFormat: params.responseFormat, signal,
      }),
    params.signal, { input: this._estimateTokens(params.prompt), output: 0, unitAmount: params.n ?? 1 });
  }

  // ─── Multi-Modal: Speech Synthesis ────────────────────────────────────

  async generateSpeech(params: {
    provider: string;
    model: string;
    input: string;
    voice: import("../types/multi-modal.js").SpeechVoice;
    responseFormat?: import("../types/multi-modal.js").SpeechFormat;
    speed?: number;
    signal?: AbortSignal;
  }): Promise<SpeechResult> {
    this._requireFields("generateSpeech", params as unknown as Record<string, unknown>, {
      provider: "string",
      model: "string",
      input: "string",
      voice: "any",
    });
    const adapter = this._getAdapter(params.provider);
    if (!adapter.generateSpeech) {
      throw new ConfigurationError(
        `Provider "${params.provider}" does not support speech synthesis`,
        `Providers supporting speech synthesis: openai (TTS), elevenlabs`,
      );
    }
    const requestId = this._nextRequestId();
    return this._runMultiModal(requestId, params.provider, params.model, "generateSpeech", (signal) =>
      adapter.generateSpeech!({
        model: params.model, input: params.input, voice: params.voice,
        responseFormat: params.responseFormat, speed: params.speed, signal,
      }),
    params.signal, { input: this._estimateTokens(params.input), output: 0, unitAmount: params.input.length });
  }

  // ─── Multi-Modal: Transcription ───────────────────────────────────────

  async transcribe(params: {
    provider: string;
    model: string;
    file: File | Blob | Uint8Array;
    language?: import("../types/multi-modal.js").TranscriptLanguage;
    prompt?: string;
    responseFormat?: import("../types/multi-modal.js").TranscriptFormat;
    temperature?: number;
    signal?: AbortSignal;
  }): Promise<TranscriptionResult> {
    this._requireFields("transcribe", params as unknown as Record<string, unknown>, {
      provider: "string",
      model: "string",
      file: "file",
    });
    const adapter = this._getAdapter(params.provider);
    if (!adapter.transcribe) {
      throw new ConfigurationError(
        `Provider "${params.provider}" does not support transcription`,
        `Providers supporting transcription: openai (Whisper), deepgram, google-genai, elevenlabs`,
      );
    }
    const requestId = this._nextRequestId();
    return this._runMultiModal(requestId, params.provider, params.model, "transcribe", (signal) =>
      adapter.transcribe!({
        model: params.model, file: params.file, language: params.language,
        prompt: params.prompt, responseFormat: params.responseFormat,
        temperature: params.temperature, signal,
      }),
    params.signal, { input: this._estimateTokens(params.prompt ?? ""), output: 0 });
  }

  // ─── Multi-Modal: Video Generation ────────────────────────────────────

  /**
   * Generate a video from a prompt.
   *
   * Video is asynchronous at every provider that offers it: the call returns a
   * job id and the adapter polls until the clip exists. `timeoutMs` therefore
   * covers the whole job, not one HTTP request — the default in the adapter is
   * ten minutes, which a chat-tuned timeout would long since have beaten.
   *
   * Billed per clip by most providers, so the reservation is one unit when the
   * caller gives no duration.
   */
  async generateVideo(params: {
    provider: string;
    model: string;
    prompt: string;
    durationSeconds?: number;
    aspectRatio?: import("../types/multi-modal.js").VideoAspectRatio;
    seed?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<import("../types/multi-modal.js").VideoResult> {
    this._requireFields("generateVideo", params as unknown as Record<string, unknown>, {
      provider: "string",
      model: "string",
      prompt: "string",
    });
    const adapter = this._getAdapter(params.provider);
    if (!adapter.generateVideo) {
      throw new ConfigurationError(
        `Provider "${params.provider}" does not support video generation`,
        `Providers supporting video generation: fal`,
      );
    }
    const requestId = this._nextRequestId();
    return this._runMultiModal(requestId, params.provider, params.model, "generateVideo", (signal) =>
      adapter.generateVideo!({
        model: params.model,
        prompt: params.prompt,
        durationSeconds: params.durationSeconds,
        aspectRatio: params.aspectRatio,
        seed: params.seed,
        timeoutMs: params.timeoutMs,
        signal,
      }),
    params.signal, { input: this._estimateTokens(params.prompt), output: 0, unitAmount: 1 });
  }

  // ─── Multi-Modal: Reranking ───────────────────────────────────────────

  async rerank(params: {
    provider: string;
    model: string;
    query: string;
    documents: string[];
    topN?: number;
    signal?: AbortSignal;
  }): Promise<RerankResult> {
    this._requireFields("rerank", params as unknown as Record<string, unknown>, {
      provider: "string",
      model: "string",
      query: "string",
      documents: "any",
    });
    const adapter = this._getAdapter(params.provider);
    if (!adapter.rerank) {
      throw new ConfigurationError(
        `Provider "${params.provider}" does not support reranking`,
        `Providers supporting reranking: cohere, voyageai`,
      );
    }
    const requestId = this._nextRequestId();
    return this._runMultiModal(requestId, params.provider, params.model, "rerank", (signal) =>
      adapter.rerank!({ model: params.model, query: params.query, documents: params.documents, topN: params.topN, signal }),
    params.signal, { input: this._estimateTokens([params.query, ...params.documents].join("")), output: 0 });
  }

  // ─── High-Level: streamText with Multi-Step Tool Calling ──────────────

  /**
   * Stream text with automatic multi-step tool calling.
   * Loops through tool calls until the model stops calling tools or maxSteps is reached.
   *
   * @example
   * ```ts
   * for await (const event of client.streamText({
   *   provider: "OpenAI", model: "gpt-4o",
   *   messages: [{ role: "user", content: "What's the weather?" }],
   *   tools: [{ type: "function", function: { name: "getWeather", ... } }],
   *   maxSteps: 5,
   *   onStepFinish: (step) => console.log(`Step ${step.step}: ${step.toolCalls.length} tool calls`),
   * })) {
   *   if (event.type === "text") process.stdout.write(event.text);
   * }
   * ```
   */
  async *streamText(params: {
    provider?: string;
    model?: string;
    messages: Array<Record<string, unknown> | Message>;
    temperature?: number;
    maxTokens?: number;
    tools?: Tool[];
    extra?: Record<string, unknown>;
    signal?: AbortSignal;
    policy?: ExecutionPolicy;
    task?: string;
    needsVision?: boolean;
    needsTools?: boolean;
    needsReasoning?: boolean;
    maxSteps?: number;
    toolExecution?: (name: string, args: Record<string, unknown>) => Promise<unknown> | unknown;
    onStepFinish?: (step: { step: number; text: string; toolCalls: Array<{ name: string; args: Record<string, unknown>; result: unknown }>; usage?: { promptTokens: number; completionTokens: number } }) => void;
  }): AsyncGenerator<StreamChunk> {
    const maxSteps = params.maxSteps ?? 1;
    const messages = this._normalizeMessages(params.messages);
    const allowedToolNames = new Set((params.tools ?? []).map((tool) => tool.function.name));
    // v3.4.0: tool policy is enforced on the tool-execution path, because a
    // denied tool must not run even though the provider already saw its schema.
    if (params.tools) this._assertToolsAllowed([...allowedToolNames]);
    let currentMessages = [...messages];

    for (let step = 0; step < maxSteps; step++) {
      let stepText = "";
      const stepToolCalls: Array<{ name: string; args: Record<string, unknown>; result: unknown }> = [];
      let stepUsage: { promptTokens: number; completionTokens: number } | undefined;

      // Accumulate tool call arguments across incremental deltas (keyed by index)
      const pendingToolCalls = new Map<number, { id: string; name: string; arguments: string }>();
      // An adapter may emit more than one done chunk for the same tool call.
      // Execute at most once per id so a duplicate cannot repeat a side effect.
      const finalizedToolCallIds = new Set<string>();

      for await (const chunk of this.stream({
        ...params,
        messages: currentMessages,
      })) {
        if (chunk.type === "text") {
          stepText += chunk.text;
          yield chunk;
        } else if (chunk.type === "tool_call") {
          const idx = chunk.index ?? 0;

          // Accumulate incremental argument deltas
          if (!pendingToolCalls.has(idx)) {
            pendingToolCalls.set(idx, {
              id: chunk.id,
              name: chunk.name ?? "unknown",
              arguments: "",
            });
          }
          const pending = pendingToolCalls.get(idx)!;
          if (chunk.name) pending.name = chunk.name;
          if (chunk.argumentsDelta) pending.arguments += chunk.argumentsDelta;

          // Only finalize when done=true, or if done field is absent (backwards compat: treat as complete)
          if (chunk.done === true || chunk.done === undefined) {
            if (finalizedToolCallIds.has(pending.id)) {
              pendingToolCalls.delete(idx);
              continue;
            }
            finalizedToolCallIds.add(pending.id);
            let parsedArgs: Record<string, unknown>;
            let argumentError: string | undefined;
            try {
              const parsed = JSON.parse(pending.arguments || "{}");
              if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                throw new Error("Tool arguments must be an object");
              }
              parsedArgs = parsed as Record<string, unknown>;
            } catch (err) {
              argumentError = err instanceof Error ? err.message : String(err);
              parsedArgs = {};
            }

            const toolCall = { name: pending.name, args: parsedArgs, result: undefined as unknown };
            stepToolCalls.push(toolCall);

            if (argumentError) {
              toolCall.result = { error: argumentError };
              yield { type: "error", message: `Invalid arguments for tool ${pending.name}: ${argumentError}`, retryable: false };
            } else if (!allowedToolNames.has(pending.name)) {
              const message = `Tool ${pending.name} is not in the configured allowlist`;
              toolCall.result = { error: message };
              yield { type: "error", message, retryable: false };
            } else if (params.toolExecution) {
              try {
                toolCall.result = await params.toolExecution(pending.name, parsedArgs);
              } catch (err) {
                toolCall.result = { error: (err as Error).message };
              }
            }

            pendingToolCalls.delete(idx);
          }
        } else if (chunk.type === "usage") {
          stepUsage = { promptTokens: chunk.inputTokens ?? 0, completionTokens: chunk.outputTokens ?? 0 };
        } else {
          yield chunk;
        }
      }

      // Flush any remaining pending tool calls (stream ended without done=true)
      for (const [, tc] of pendingToolCalls) {
        let parsedArgs: Record<string, unknown>;
        let argumentError: string | undefined;
        try {
          const parsed = JSON.parse(tc.arguments || "{}");
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("Tool arguments must be an object");
          }
          parsedArgs = parsed as Record<string, unknown>;
        } catch (err) {
          argumentError = err instanceof Error ? err.message : String(err);
          parsedArgs = {};
        }
        const toolCall = { name: tc.name, args: parsedArgs, result: undefined as unknown };
        stepToolCalls.push(toolCall);
        if (argumentError) {
          toolCall.result = { error: argumentError };
          yield { type: "error", message: `Invalid arguments for tool ${tc.name}: ${argumentError}`, retryable: false };
        } else if (!allowedToolNames.has(tc.name)) {
          const message = `Tool ${tc.name} is not in the configured allowlist`;
          toolCall.result = { error: message };
          yield { type: "error", message, retryable: false };
        } else if (params.toolExecution) {
          try {
            toolCall.result = await params.toolExecution(tc.name, parsedArgs);
          } catch (err) {
            toolCall.result = { error: (err as Error).message };
          }
        }
      }

      params.onStepFinish?.({ step, text: stepText, toolCalls: stepToolCalls, usage: stepUsage });

      // If no tool calls, we're done
      if (stepToolCalls.length === 0) return;

      // Build next messages with tool results
      currentMessages = [
        ...currentMessages,
        { role: "assistant", content: stepText, tool_calls: stepToolCalls.map((tc, i) => ({
          id: `call_${step}_${i}`,
          type: "function" as const,
          function: { name: tc.name, arguments: JSON.stringify(tc.args) },
        })) },
      ];

      for (const tc of stepToolCalls) {
        const resultStr = tc.result !== undefined ? JSON.stringify(tc.result) : "No result";
        currentMessages.push({ role: "tool" as const, content: resultStr, tool_call_id: `call_${step}_${stepToolCalls.indexOf(tc)}` });
      }
    }
  }

  // ─── High-Level: streamObject (Streaming Structured Output) ───────────

  /**
   * Stream a structured object with progressive JSON rendering.
   * Yields partial object chunks as they are parsed from the stream.
   * Supports both raw JSON Schema objects and SchemaValidator<T> (Zod/Valibot).
   *
   * @example
   * ```ts
   * import { z } from "zod";
   * for await (const event of client.streamObject({
   *   provider: "OpenAI", model: "gpt-4o",
   *   messages: [{ role: "user", content: "Describe a cat" }],
   *   schema: z.object({ name: z.string(), traits: z.array(z.string()) }),
   * })) {
   *   if (event.type === "object_delta") console.log(event.partialObject);
   * }
   * ```
   */
  async *streamObject<T>(
    params: StreamObjectOptions<T> & {
      messages: Array<Record<string, unknown> | Message>;
      schema: Record<string, unknown> | SchemaValidator<T>;
    },
  ): AsyncGenerator<{ type: "object_delta"; partialObject: Partial<T> } | StreamChunk> {
    const { onPartialObject, onFinalObject, ...streamParams } = params;

    // Detect if schema is a SchemaValidator (has safeParse) or raw JSON Schema
    const isValidator = (s: Record<string, unknown> | SchemaValidator<T>): s is SchemaValidator<T> =>
      typeof s === "object" && s !== null && "safeParse" in s;

    const schemaValidator = isValidator(params.schema) ? params.schema : undefined;
    const rawSchema = schemaValidator
      ? undefined
      : (params.schema as Record<string, unknown>);

    // Build schema description for the system prompt
    const schemaDescription = schemaValidator
      ? JSON.stringify(
          // Try to extract JSON Schema from Zod/Valibot via .toJsonSchema() if available
          typeof (schemaValidator as unknown as Record<string, unknown>).toJsonSchema === "function"
            ? (schemaValidator as unknown as { toJsonSchema: () => Record<string, unknown> }).toJsonSchema()
            : { description: "See schema parameter for details" },
        )
      : JSON.stringify(rawSchema);

    // Build system instruction using the structured output utility
    const { buildJsonSystemInstruction, extractJson } = await import("../output/structured.js");
    const jsonInstruction = buildJsonSystemInstruction(schemaDescription);

    const messages: Message[] = [
      { role: "system", content: jsonInstruction },
      ...this._normalizeMessages(params.messages),
    ];

    // Build JSON mode params based on the first provider's adapter
    let jsonModeExtra: Record<string, unknown> = {};
    if (params.provider) {
      const providerConfig = this._registry.get(params.provider);
      if (providerConfig?.adapter) {
        const { buildJsonModeParams } = await import("../output/structured.js");
        jsonModeExtra = buildJsonModeParams(providerConfig.adapter);
      }
    }

    let accumulatedText = "";
    // Re-parsing the entire accumulator for every delta is O(n^2). Parse at
    // most every 512 characters (or when a closing brace/bracket arrives,
    // which is when a partial object can become valid), and stop emitting
    // partials for very large payloads — the final parse still runs.
    const PARTIAL_PARSE_INTERVAL = 512;
    const MAX_PARTIAL_PARSE_CHARS = 256 * 1024;
    let lastParsedLength = 0;

    for await (const chunk of this.stream({
      ...streamParams,
      messages,
      extra: {
        ...params.extra,
        ...jsonModeExtra,
      },
    })) {
      if (chunk.type === "text") {
        accumulatedText += chunk.text;

        if (accumulatedText.length > MAX_PARTIAL_PARSE_CHARS) continue;

        const tail = accumulatedText.charCodeAt(accumulatedText.length - 1);
        const atBoundary = tail === 0x7d /* } */ || tail === 0x5d /* ] */;
        if (!atBoundary && accumulatedText.length - lastParsedLength < PARTIAL_PARSE_INTERVAL) {
          continue;
        }
        lastParsedLength = accumulatedText.length;

        // Extract JSON from the accumulated text
        const extracted = extractJson(accumulatedText);

        try {
          const partial = JSON.parse(extracted) as Partial<T>;

          // If we have a validator, validate partial objects (best-effort)
          if (schemaValidator) {
            const result = schemaValidator.safeParse(partial);
            if (result.success) {
              onPartialObject?.(result.data as Partial<T>);
              yield { type: "object_delta", partialObject: result.data as Partial<T> };
            } else {
              // Partial not yet valid — yield what we have, skip validation
              onPartialObject?.(partial);
              yield { type: "object_delta", partialObject: partial };
            }
          } else {
            onPartialObject?.(partial);
            yield { type: "object_delta", partialObject: partial };
          }
        } catch {
          // JSON not parseable yet — yield empty partial
          yield { type: "object_delta", partialObject: {} as Partial<T> };
        }
      } else if (chunk.type === "finish") {
        // Final validation of complete object
        const extracted = extractJson(accumulatedText);
        const { ValidationError: VError } = await import("../errors/index.js");
        try {
          const finalObject = JSON.parse(extracted) as T;
          if (schemaValidator) {
            const result = schemaValidator.safeParse(finalObject);
            if (result.success) {
              onFinalObject?.(result.data);
            } else {
              // v2.4.0 BUG-04: throw ValidationError instead of silently dropping
              throw new VError(1, result.error, accumulatedText);
            }
          } else {
            onFinalObject?.(finalObject);
          }
        } catch (err) {
          // Re-throw ValidationError; swallow only JSON parse errors (incomplete stream)
          if (err instanceof VError) throw err;
          // Final parse failed (incomplete JSON) — the stream still completes
        }
        yield chunk;
      } else {
        yield chunk;
      }
    }
  }

  // ─── Cleanup ────────────────────────────────────────────────────────────

  async dispose(): Promise<void> {
    // v3.0.0: Destroy all plugins before transport cleanup
    await this._plugins.destroyAll();
    // v2.4.0: Call destroy() when available to clear timers and pooled
    // connections; fall back to abort() for basic transports.
    if (typeof this._transport.destroy === "function") {
      this._transport.destroy();
    } else {
      this._transport.abort();
    }
    this._adapters.clear();
    this._registry.clear();
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.dispose();
  }
}
