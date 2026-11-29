# API Reference

Complete reference for all public types, functions, and classes exported by `@hilbras/sdk`.

## Table of Contents

- [Client](#client)
- [Types](#types)
- [Security and runtime helpers](#security-and-runtime-helpers)
- [Adapters](#adapters)
- [Transport](#transport)
- [Reliability](#reliability)
- [Middleware](#middleware)
- [Tokens](#tokens)
- [Config](#config)
- [Credentials](#credentials)
- [Reasoning](#reasoning)
- [Errors](#errors)
- [Logging](#logging)
- [Catalog](#catalog)

## Entry points

Everything ships in one package. Pick the subpath you need; you do not have to
install anything per provider or per framework.

<!-- subpath-table:start -->

_Counts are names declared in the emitted `.d.ts`, so type-only exports are
counted too — the runtime surface is smaller. Use it to find a symbol, then read
the section below for its contract._

| Subpath | Type exports | Notes |
| --- | --- | --- |
| **Core** | | |
| `@hilbras/sdk` | 181 | |
| `@hilbras/sdk/types` | 53 | |
| `@hilbras/sdk/adapter` | 3 | |
| **Configuration & transport** | | |
| `@hilbras/sdk/config` | 11 | |
| `@hilbras/sdk/transport` | 2 | |
| `@hilbras/sdk/transport/fetch` | 2 | |
| `@hilbras/sdk/reliability/*` | pattern | |
| **Cost & tokens** | | |
| `@hilbras/sdk/tokens` | 9 | |
| **Catalog** | | |
| `@hilbras/sdk/catalog` | 8 | |
| **Adapters** | | |
| `@hilbras/sdk/adapters/openai` | 2 | |
| `@hilbras/sdk/adapters/anthropic` | 2 | |
| `@hilbras/sdk/adapters/google-genai` | 2 | |
| `@hilbras/sdk/adapters/azure` | 2 | |
| `@hilbras/sdk/adapters/groq` | 2 | |
| `@hilbras/sdk/adapters/ollama` | 2 | |
| `@hilbras/sdk/adapters/openai-compatible` | 3 | |
| `@hilbras/sdk/adapters/mistral` | 2 | |
| `@hilbras/sdk/adapters/deepseek` | 2 | |
| `@hilbras/sdk/adapters/xai` | 2 | |
| `@hilbras/sdk/adapters/together` | 2 | |
| `@hilbras/sdk/adapters/fireworks` | 2 | |
| `@hilbras/sdk/adapters/cohere` | 2 | |
| `@hilbras/sdk/adapters/perplexity` | 2 | |
| `@hilbras/sdk/adapters/cerebras` | 2 | |
| `@hilbras/sdk/adapters/deepinfra` | 2 | |
| `@hilbras/sdk/adapters/bedrock` | 2 | |
| `@hilbras/sdk/adapters/google-vertex` | 2 | |
| `@hilbras/sdk/adapters/huggingface` | 2 | |
| `@hilbras/sdk/adapters/deepgram` | 2 | |
| `@hilbras/sdk/adapters/elevenlabs` | 2 | |
| `@hilbras/sdk/adapters/voyageai` | 2 | |
| `@hilbras/sdk/adapters/cohere-rerank` | 2 | |
| **Frameworks** | | |
| `@hilbras/sdk/react` | 8 | |
| `@hilbras/sdk/react-client` | 5 | |
| `@hilbras/sdk/vue` | 4 | |
| `@hilbras/sdk/svelte` | 4 | |
| `@hilbras/sdk/solid` | 4 | |
| `@hilbras/sdk/angular` | 3 | |
| `@hilbras/sdk/qwik` | 3 | |
| `@hilbras/sdk/nextjs` | 6 | |
| `@hilbras/sdk/nextjs/api` | 2 | |
| `@hilbras/sdk/nextjs/edge` | 2 | |
| `@hilbras/sdk/astro` | 3 | |
| `@hilbras/sdk/remix` | 3 | |
| **Agent & AI features** | | |
| `@hilbras/sdk/agent` | 4 | |
| `@hilbras/sdk/eval` | 8 | |
| `@hilbras/sdk/rag` | 5 | |
| `@hilbras/sdk/fine-tune` | 5 | |
| `@hilbras/sdk/realtime` | 4 | |
| `@hilbras/sdk/devtools` | 5 | |

_50 subpaths. Generated from `package.json#exports` and the emitted `.d.ts` files by `tools/gen-subpath-table.mjs` — do not edit by hand._

<!-- subpath-table:end -->


---

## Client

### `HilbrasClient`

The main entry point. Manages providers, adapters, and the reliability pipeline.

```typescript
import { HilbrasClient, type HilbrasClientConfig } from "@hilbras/sdk";

const config: HilbrasClientConfig = {
  // Swap the default fetch-based transport for your own.
  // transport: myTransport,
  policy: {
    retry: { maxRetries: 3 },
    timeout: { requestTimeoutMs: 30_000 },
  },
};

const client = new HilbrasClient(config);
```

#### `client.addProvider(config: ProviderConfig): void`

Register a provider. Automatically creates the appropriate adapter based on `config.adapter`.

#### `client.removeProvider(name: string): void`

Unregister a provider and dispose its adapter.

#### `client.getProvider(name: string): ProviderConfig | undefined`

Look up a provider by name.

#### `client.listProviders(): ProviderConfig[]`

List all registered providers.

#### `client.findModel(modelId: string): { provider, model } | null`

Search all registered providers for a model by ID.

#### `client.stream(params): AsyncGenerator<StreamChunk>`

Stream a chat completion. Retries on transient failures with exponential backoff.

**Params:**
```typescript
{
  provider: string;          // Provider name
  model: string;             // Model ID
  messages: Array<Record<string, unknown> | Message>;
  temperature?: number;
  maxTokens?: number;
  tools?: Tool[];
  extra?: Record<string, unknown>;  // Provider-specific params
  signal?: AbortSignal;
}
```

**Yields:** `TextChunk | ReasoningChunk | ToolCallChunk | UsageChunk | ErrorChunk | FinishChunk`

#### `client.complete(params): Promise<string>`

Non-streaming chat completion. Same params as `stream()`, returns the full text response.

#### `client.dispose(): Promise<void>`

Abort in-flight requests, clear providers and adapters. Also available via `await using client`.

---

## Types

### `Message`

```typescript
interface Message {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
}
```

### `Tool`

```typescript
interface Tool {
  type: "function";
  function: ToolFunction;
}

interface ToolFunction {
  name: string;
  description: string;
  parameters: ToolParameters;
}

interface ToolParameters {
  type: "object";
  properties: Record<string, ToolParameter>;
  required: string[];
}
```

### `StreamChunk` (Discriminated Union)

```typescript
type StreamChunk =
  | TextChunk          // { type: "text", text: string }
  | ReasoningChunk     // { type: "reasoning", text: string }
  | ToolCallChunk      // { type: "tool_call", id, name?, argumentsDelta?, index?, done? }
  | UsageChunk         // { type: "usage", inputTokens, outputTokens, totalTokens }
  | ErrorChunk         // { type: "error", message, retryable }
  | FinishChunk;       // { type: "finish", reason }
```

### `ProviderConfig`

```typescript
interface ProviderConfig {
  name: string;
  baseUrl: string;
  authentication: Authentication;
  models: Model[];
  adapter: AdapterName;
  timeout?: number;          // ms, enforced via AbortSignal
  extraHeaders?: Record<string, string>;
}
```

### Request timeout semantics

`ExecutionPolicy.timeout.requestTimeoutMs` is a **logical-request deadline**.
The deadline starts before the first provider attempt and is shared by the
primary retry chain. Fallback candidates are also constrained by that same
logical deadline; they cannot extend a request beyond the original timeout.
Caller cancellation remains distinct from an internal timeout and is not
recorded as a provider failure.

A timeout of `0` disables the internal deadline. A provider-level timeout is
used only when the resolved policy does not provide a positive request timeout.

### Authorization

```typescript
type AuthorizationEnforcement = "permissive" | "strict";

interface AuthorizationDiagnostic {
  code: string;
  message: string;
  path: string;
  severity: "info" | "warning" | "error";
  role?: string;
  userId?: string;
}

interface AuthorizationVerdict {
  allow: boolean;
  status?: 403 | 429;
  reason?: string;
  retryAfterMs?: number;
  role?: string;
  /** True when the verdict came from an unresolvable context, not a violation. */
  unresolved: boolean;
}
```

`createRBACMiddleware(config, getUserId, options)` enforces provider, model,
token, and tool restrictions. Pass `options.resolveRole` to map caller identity
onto a role; without it, `config.defaultRole` always applies.
`options.enforcement` selects `"permissive"` (allow an unresolvable context and
record a diagnostic) or `"strict"` (deny it with 403).

```typescript
validateRbacConfig(value: unknown, basePath?: string): AuthorizationDiagnostic[];
resolveRequestFromContext(ctx, resolveProviderByUrl?): RBACRequestContext | null;
evaluateAuthorization(input): AuthorizationVerdict;
```

### Tool policy

```typescript
class ToolPolicy {
  constructor(input?: { allowedTools?: readonly string[]; deniedTools?: readonly string[] });
  isEmpty(): boolean;
  check(toolName: string): { allowed: boolean; reason?: string };
  isAllowed(toolName: string): boolean;
  checkAll(toolNames: readonly string[]): { allowed: boolean; reason?: string } | null;
  assertAllowed(toolName: string): void;
  narrow(other: ToolPolicyInput | ToolPolicy | undefined): ToolPolicy;
}
```

`narrow` only ever removes permissions, so a per-user policy can restrict a
client policy but never widen it. `client.getToolPolicy()` returns the policy
derived from `allowedTools` / `deniedTools`.

### Request signing

```typescript
type SignatureProfile = "v1" | "v2";

class RequestSigner {
  readonly profile: SignatureProfile;
  constructor(config: RequestSignerConfig);
  sign(url, request): SignedRequest;
  signAsync(url, request): Promise<SignedRequest>;
  verify(url, request, receivedSignature): boolean;
  verifyFresh(url, request, receivedSignature, options?): { valid: boolean; reason?: string };
}

class ReplayGuard {
  constructor(options?: { maxAgeMs?, maxSkewMs?, maxEntries?, dateHeader?, now? });
  verify(headers, signature): { valid: boolean; reason?: string };
}
```

`profile` defaults to `"v2"` since v4.0.0; pass `profile: "v1"` only to
interoperate with a verifier that has not been upgraded.

`v1` is the frozen pre-v3.4.0 wire format and does not authenticate the body.
`v2` binds the body digest, key id, and nonce, and recomputes the digest from
the received bytes during verification. Neither profile provides replay
protection; use `ReplayGuard` or `verifyFresh`.

`signAsync()` produces a byte-identical signature over WebCrypto, falling back
to the sync path when `crypto.subtle` is unavailable, so the same signer works
in browsers, edge workers, Bun and Deno.

### Configuration resolver

```typescript
interface ConfigDiagnostic {
  code: string;
  message: string;
  path: string;
  severity: "info" | "warning" | "error";
  source: "defaults" | "file" | "environment" | "runtime";
}

interface ResolvedSDKConfig {
  values: SDKConfig;
  sources: ConfigSourceKind[];
  diagnostics: ConfigDiagnostic[];
  fieldSources: Partial<Record<keyof SDKConfig, ConfigSourceKind>>;
  safeSnapshot(): SafeSDKConfig;
}
```

`resolveConfig()` applies defaults, file sources, environment sources, and
runtime values in that order. Client configuration is resolved once during
construction. `getConfigSnapshot()` returns a redacted projection; raw
credentials are never included.

### `AdapterName`

```typescript
type AdapterName = "openai" | "anthropic" | "google-genai" | "azure" | "groq" | "ollama" | "mistral" | "deepseek" | "xai" | "together" | "fireworks" | "cohere" | "perplexity" | "cerebras" | "deepinfra" | "bedrock" | "google-vertex" | "huggingface" | "deepgram" | "elevenlabs" | "voyageai" | "cohere-rerank" | "openai-compatible";
```

### `Model`

```typescript
interface Model {
  id: string;
  contextWindow: number;
  maxOutputTokens?: number;
  capabilities: ModelCapabilities;
}

interface ModelCapabilities {
  streaming: boolean;
  tools: boolean;
  vision: boolean;
  reasoning: boolean;
  structuredOutput: boolean;
  parallelTools: boolean;
  systemPrompts: boolean;
}
```

### Helper Functions

- `messageToDict(msg: Message): Record<string, unknown>` — Convert Message to API-ready dict
- `dictToMessage(raw: Record<string, unknown>): Message` — Convert dict to Message
- `chunk.text(text)` / `chunk.reasoning(text)` / `chunk.toolCall(id, name, args)` / `chunk.usage(input, output)` / `chunk.error(msg)` — Stream chunk constructors

---

## Security and runtime helpers

Added across v4.0.0–v4.0.5. All are exported from the root entry.

```typescript
// ─── SSRF guards (string-level) ───────────────────────────────────────────
validateBaseUrl(url: string, options?: UrlGuardOptions): { ok: boolean; reason?: string };
validateResolvedAddress(address: string): { ok: boolean; reason?: string };
validateUrlForTransport(url: string): { ok: boolean; reason?: string };
normalizeHostname(host: string): string;

// ─── DNS resolution guard (opt-in) ────────────────────────────────────────
validateResolvedHostname(
  hostname: string,
  options?: UrlGuardOptions,
): Promise<{ ok: boolean; addresses: string[]; blocked?: string[]; reason?: string }>;

class PinnedDnsTransport {
  constructor(options?: { onBlocked?: (hostname: string, address: string) => void });
  request(url: string, init: TransportRequestInit): Promise<Response>;
  stream(url: string, init: TransportRequestInit): Promise<ReadableStream<Uint8Array>>;
  abort(): void;
}

// ─── Runtime detection ────────────────────────────────────────────────────
isServerRuntime(): boolean;        // host process with versions.node|bun|deno
isBrowserRuntime(): boolean;       // DOM document and no host runtime
hasAmbientEnvironment(): boolean;  // safe to read process.env

// ─── Bounded SSE parsing ──────────────────────────────────────────────────
const MAX_SSE_FRAME_BYTES: number; // 1 MiB

class SseFrameTooLargeError extends Error {
  readonly bytes: number;
  readonly limit: number;
}

parseSSEStream(
  stream: ReadableStream<Uint8Array>,
  options?: { maxFrameBytes?: number },
): AsyncGenerator<SSEEvent>;
```

`validateResolvedHostname` checks **every** answer a resolver returns, not just
the first, and reports the offending addresses in `blocked`.
`PinnedDnsTransport` validates the address at connect time, closing the window
between a preflight check and the socket. Details in
[Security](security.md#dns-rebinding-and-resolution-time-checks).

`MAX_SSE_FRAME_BYTES` bounds a single unterminated frame so a hostile upstream
cannot grow the buffer without limit; exceeding it throws
`SseFrameTooLargeError`. Raise it per call for providers that legitimately emit
very large frames.

### Budget option added in v4.0.5

```typescript
interface BudgetConfig {
  sessionBudget?: number;
  perRequestBudget?: number;
  /** Output tokens assumed when a request declares no maxTokens. Default 256. */
  estimatedOutputTokens?: number;
}
```

A request's own `maxTokens` takes precedence over `estimatedOutputTokens`.
See [Cost & Budget](cost-and-budget.md).

---

## Adapters

All adapters implement the same interface:

```typescript
{
  stream(params: StreamParams): AsyncGenerator<StreamChunk>;
  complete(params: CompleteParams): Promise<string>;
}
```

### `OpenAIAdapter`

Handles the OpenAI Chat Completions API and any OpenAI-compatible provider.

- Detects native tool call deltas (`tool_calls` in response)
- Falls back to text-embedded tool call parsing (`<tool_call>` markup)
- Retries without `max_tokens` if provider rejects it as too large
- Normalizes reasoning via `ReasoningNormalizer`

### `AnthropicAdapter`

Handles the Anthropic Messages API.

- Extracts system prompt to top-level `system` field (not a message)
- Converts tools to `input_schema` format
- Uses `x-api-key` header instead of `Authorization: Bearer`
- Parses `content_block_start`, `content_block_delta`, `content_block_stop` events

### `GoogleGenAIAdapter`

Handles Google Gemini (Vertex AI / AI Studio) API.

- System instruction as top-level `systemInstruction` field
- Maps `assistant` role to `model` role
- Tool calls via `functionCall` parts
- SSE streaming with `alt=sse` query parameter

### `AzureAdapter`

Handles Azure OpenAI deployments.

- Routes through `/openai/deployments/{deployment}/chat/completions`
- Uses `api-key` header instead of `Authorization: Bearer`
- Requires `api-version` query parameter (default: `2024-10-21-preview`)

### `GroqAdapter`

OpenAI-compatible adapter for Groq's fast inference.

- Bearer token auth (like OpenAI)
- No native tool calling — uses text-embedded `<tool_call>` parsing
- Supports reasoning tag detection

### `OllamaAdapter`

OpenAI-compatible adapter for Ollama local models.

- No API key required
- Uses `options.num_predict` for max tokens
- Passes through to OpenAI-compatible `/v1/chat/completions`

### `TextToolCallParser`

Parses `<tool_call>` blocks from content stream. Supports:

1. **XML variant:** `<function=NAME><parameter=KEY>VALUE