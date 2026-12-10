/**
 * @hilbras/sdk — AWS Bedrock Adapter
 *
 * Handles AWS Bedrock Converse API. Supports Claude, Llama, Mistral,
 * and other models available through Bedrock.
 *
 * Authentication: AWS SigV4 signing with access key + secret key.
 * Configure via ProviderConfig:
 *   - baseUrl: "https://bedrock-runtime.{region}.amazonaws.com"
 *   - authentication: { type: "bearer", apiKey: AWS_SECRET_ACCESS_KEY }
 *   - extraHeaders: { "x-aws-access-key-id": ACCESS_KEY_ID, "x-aws-session-token": SESSION_TOKEN? }
 *
 * API format:
 * - Chat: POST /model/{modelId}/converse-stream (streaming)
 * - Chat: POST /model/{modelId}/converse (non-streaming)
 * - Embeddings: POST /model/{modelId}/invoke (for embedding models)
 */

import type { Transport } from "../transport/transport.js";
import type { ProviderConfig } from "../types/providers.js";
import type { Message } from "../types/messages.js";
import type { Tool } from "../types/tools.js";
import type { StreamChunk } from "../types/streams.js";
import type { AIProvider, AdapterConfig } from "../types/adapter.js";
import type { EmbeddingParams, EmbeddingResult } from "../types/multi-modal.js";
import { ProviderRequestError } from "../errors/index.js";
import { ReasoningNormalizer } from "../reasoning/normalizer.js";
import { MAX_SSE_FRAME_BYTES, splitSseFrames, type SseScanState } from "../utils/sse.js";
import { parseToolArguments } from "./tool-arguments.js";
import { safePathSegment } from "../utils/path-safety.js";

export interface BedrockAdapterConfig extends AdapterConfig {
  /** AWS region (default: extracted from baseUrl or us-east-1) */
  region?: string;
}

/** AWS SigV4 signing helper */
export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(data: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(data));
  return toHex(new Uint8Array(digest));
}

export async function hmacSha256(key: string | Uint8Array, data: string): Promise<Uint8Array> {
  const keyBytes = typeof key === "string" ? new TextEncoder().encode(key) : new Uint8Array(key);
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await globalThis.crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(data));
  return new Uint8Array(signature);
}

export class AwsSigV4 {
  private _accessKeyId: string;
  private _secretAccessKey: string;
  private _sessionToken?: string;
  private _region: string;
  private _service = "bedrock";

  constructor(opts: { accessKeyId: string; secretAccessKey: string; sessionToken?: string; region: string }) {
    this._accessKeyId = opts.accessKeyId;
    this._secretAccessKey = opts.secretAccessKey;
    this._sessionToken = opts.sessionToken;
    this._region = opts.region;
  }

  private _sha256(data: string): Promise<string> {
    return sha256Hex(data);
  }

  private _hmacSha256(key: string | Uint8Array, data: string): Promise<Uint8Array> {
    return hmacSha256(key, data);
  }

  private async _getSigningKey(date: string): Promise<Uint8Array> {
    const kDate = await this._hmacSha256(`AWS4${this._secretAccessKey}`, date);
    const kRegion = await this._hmacSha256(kDate, this._region);
    const kService = await this._hmacSha256(kRegion, this._service);
    return this._hmacSha256(kService, "aws4_request");
  }

  async sign(method: string, url: string, body: string, headers: Record<string, string>): Promise<Record<string, string>> {
    const now = new Date();
    const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, "");
    const amzDate = dateStamp + "T" + now.toISOString().slice(11, 19).replace(/:/g, "") + "Z";

    const parsed = new URL(url);
    const payloadHash = await this._sha256(body);

    // Normalize headers
    const normalized: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      normalized[k.toLowerCase().trim()] = v.trim();
    }
    normalized["host"] = parsed.host;
    normalized["x-amz-date"] = amzDate;
    normalized["x-amz-content-sha256"] = payloadHash;
    if (this._sessionToken) {
      normalized["x-amz-security-token"] = this._sessionToken;
    }

    const signedHeaders = Object.keys(normalized).sort();
    const canonicalHeaders = signedHeaders.map((h) => `${h}:${normalized[h]}`).join("\n") + "\n";
    const signedHeadersStr = signedHeaders.join(";");

    const canonicalRequest = [
      method.toUpperCase(),
      parsed.pathname,
      parsed.searchParams.toString(),
      canonicalHeaders,
      signedHeadersStr,
      payloadHash,
    ].join("\n");

    const credentialScope = `${dateStamp}/${this._region}/${this._service}/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      await this._sha256(canonicalRequest),
    ].join("\n");

    const signingKey = await this._getSigningKey(dateStamp);
    const signature = toHex(await this._hmacSha256(signingKey, stringToSign));

    const authHeader = `AWS4-HMAC-SHA256 Credential=${this._accessKeyId}/${credentialScope}, SignedHeaders=${signedHeadersStr}, Signature=${signature}`;

    const result: Record<string, string> = { ...headers };
    result["Authorization"] = authHeader;
    result["X-Amz-Date"] = amzDate;
    result["X-Amz-Content-Sha256"] = payloadHash;
    if (this._sessionToken) {
      result["X-Amz-Security-Token"] = this._sessionToken;
    }
    return result;
  }
}

export class BedrockAdapter implements AIProvider {
  readonly id = "bedrock";
  private _provider: ProviderConfig;
  private _transport: Transport;
  private _region: string;
  private _signer: AwsSigV4;

  constructor(config: BedrockAdapterConfig) {
    this._provider = config.provider;
    this._transport = config.transport;
    this._region = config.region ?? this._extractRegion() ?? "us-east-1";

    const auth = this._provider.authentication;
    if (auth.type !== "bearer" || !auth.apiKey) {
      throw new Error("Bedrock requires 'bearer' authentication with AWS secret access key as apiKey. Pass access key ID via extraHeaders['x-aws-access-key-id'].");
    }

    // Extract AWS credentials:
    // - secretAccessKey: from authentication.apiKey
    // - accessKeyId: from extraHeaders['x-aws-access-key-id']
    // - sessionToken: from extraHeaders['x-aws-session-token'] (optional)
    const extraHeaders = this._provider.extraHeaders ?? {};
    const accessKeyId = extraHeaders["x-aws-access-key-id"] ?? "";
    const sessionToken = extraHeaders["x-aws-session-token"];

    if (!accessKeyId) {
      throw new Error("Bedrock requires x-aws-access-key-id in extraHeaders. Set extraHeaders: { 'x-aws-access-key-id': 'YOUR_KEY_ID' } on your provider config.");
    }

    this._signer = new AwsSigV4({
      accessKeyId,
      secretAccessKey: auth.apiKey,
      sessionToken,
      region: this._region,
    });
  }

  private _extractRegion(): string | undefined {
    const url = this._provider.baseUrl;
    const match = url.match(/bedrock-runtime\.([a-z0-9-]+)\.amazonaws\.com/);
    return match?.[1];
  }

  private _modelId(model: string): string {
    // Bedrock uses full model IDs like "anthropic.claude-3-5-sonnet-20241022-v2:0"
    // Allow users to pass short names that we map
    if (model.includes(".")) return model;

    // Common shorthand mappings
    const mappings: Record<string, string> = {
      "claude-sonnet": "anthropic.claude-3-5-sonnet-20241022-v2:0",
      "claude-haiku": "anthropic.claude-3-haiku-20240307-v1:0",
      "claude-opus": "anthropic.claude-3-opus-20240229-v1:0",
      "llama-3.1-70b": "meta.llama3-1-70b-instruct-v1:0",
      "llama-3.1-8b": "meta.llama3-1-8b-instruct-v1:0",
      "mistral-large": "mistral.mistral-large-2402-v1:0",
      "mistral-7b": "mistral.mistral-7b-instruct-v0:2",
    };
    return mappings[model] ?? model;
  }

  private _convertMessages(messages: Message[]): { system?: string; messages: Array<Record<string, unknown>> } {
    let system: string | undefined;
    const converted: Array<Record<string, unknown>> = [];

    for (const msg of messages) {
      if (msg.role === "system") {
        system = typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content);
        continue;
      }

      const bedrockMsg: Record<string, unknown> = {
        role: msg.role,
        content: [],
      };

      // Convert tool calls (assistant messages with tool_calls)
      if (msg.tool_calls) {
        for (const tc of msg.tool_calls) {
          (bedrockMsg.content as Array<Record<string, unknown>>).push({
            toolUse: {
              id: tc.id,
              name: tc.function.name,
              input: parseToolArguments(tc.id, tc.function.arguments),
            },
          });
        }
      }

      // Convert tool results
      if (msg.tool_call_id) {
        bedrockMsg.role = "user";
        (bedrockMsg.content as Array<Record<string, unknown>>).push({
          toolResult: {
            toolUseId: msg.tool_call_id,
            content: [{ text: typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content) }],
          },
        });
      } else {
        // Assistant text must survive alongside toolUse blocks; the previous
        // `&& !msg.tool_calls` guard dropped it entirely.
        if (typeof msg.content === "string" && (msg.content.length > 0 || !msg.tool_calls)) {
          (bedrockMsg.content as Array<Record<string, unknown>>).push({ text: msg.content });
        } else if (msg.content == null && !msg.tool_calls) {
          (bedrockMsg.content as Array<Record<string, unknown>>).push({ text: "" });
        }
      }

      converted.push(bedrockMsg);
    }

    return { system, messages: converted };
  }

  private _convertTools(tools?: Tool[]): Array<Record<string, unknown>> | undefined {
    if (!tools?.length) return undefined;
    return tools.map((t) => ({
      toolSpec: {
        name: t.function.name,
        description: t.function.description,
        inputSchema: {
          json: t.function.parameters,
        },
      },
    }));
  }

  private _buildConverseBody(params: {
    model: string;
    messages: Message[];
    temperature?: number;
    maxTokens?: number;
    tools?: Tool[];
    stream: boolean;
  }): Record<string, unknown> {
    const { system, messages } = this._convertMessages(params.messages);
    const body: Record<string, unknown> = {
      modelId: this._modelId(params.model),
      messages,
    };

    if (system) {
      body.system = [{ text: system }];
    }

    if (params.temperature != null) {
      body.inferenceConfig = {
        ...(body.inferenceConfig as Record<string, unknown>),
        temperature: params.temperature,
      };
    }

    if (params.maxTokens != null && params.maxTokens > 0) {
      body.inferenceConfig = {
        ...(body.inferenceConfig as Record<string, unknown>),
        maxTokens: params.maxTokens,
      };
    }

    const bedrockTools = this._convertTools(params.tools);
    if (bedrockTools) {
      body.tools = bedrockTools;
    }

    return body;
  }

  async *stream(params: {
    model: string;
    messages: Message[];
    temperature?: number;
    maxTokens?: number;
    tools?: Tool[];
    extra?: Record<string, unknown>;
    signal?: AbortSignal;
  }): AsyncGenerator<StreamChunk> {
    const reasoningNormalizer = new ReasoningNormalizer();
    const modelId = this._modelId(params.model);
    const url = `${this._provider.baseUrl}/model/${safePathSegment(modelId, "model")}/converse-stream`;
    const body = this._buildConverseBody({
      model: params.model,
      messages: params.messages,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
      tools: params.tools,
      stream: true,
    });

    const bodyStr = JSON.stringify(body);
    const headers = await this._signer.sign("POST", url, bodyStr, {
      "Content-Type": "application/json",
      "Accept": "application/json",
    });

    const res = await this._transport.request(url, {
      method: "POST",
      headers,
      body: bodyStr,
      signal: params.signal,
    });

    if (!res.ok) {
      const errorBody = await res.text().catch(() => "");
      throw new ProviderRequestError(res.status, errorBody, this._provider.name);
    }

    if (!res.body) {
      throw new ProviderRequestError(500, "Response body is null", this._provider.name);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let scanState: SseScanState | undefined;
    // Tool-use blocks, keyed by content block index. Only the start event
    // carries the real toolUseId and name; the delta and stop events must look
    // them up rather than synthesise `call_<index>` with an empty name.
    const toolBlocks = new Map<number, { id: string; name: string }>();

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const decoded = splitSseFrames(
          buffer,
          decoder.decode(value, { stream: true }),
          MAX_SSE_FRAME_BYTES,
          scanState,
        );
        buffer = decoded.buffer;
        scanState = decoded.state;

        for (const frame of decoded.frames) {
          const rawData = frame.data.trim();
          if (!rawData || rawData === "[DONE]") continue;

          let data: Record<string, unknown>;
          try { data = JSON.parse(rawData); } catch { continue; }

          // Bedrock Converse Stream events
          const eventType = data.$type as string;

          if (eventType === "contentBlockStart") {
            const contentBlock = data.contentBlockIndex as number;
            const start = data.start as Record<string, unknown> | undefined;
            if (start?.toolUse) {
              const toolUse = start.toolUse as Record<string, unknown>;
              const id = (toolUse.toolUseId as string) ?? `call_${contentBlock}`;
              const name = (toolUse.name as string) ?? "";
              toolBlocks.set(contentBlock, { id, name });
              yield {
                type: "tool_call",
                id,
                name,
                argumentsDelta: "",
                index: contentBlock,
                done: false,
              };
            }
          } else if (eventType === "contentBlockDelta") {
            const delta = data.delta as Record<string, unknown> | undefined;
            if (!delta) continue;

            if (delta.text) {
              const text = delta.text as string;
              const reasoningParts = reasoningNormalizer.feedText(text);
              if (reasoningParts.length > 0) {
                for (const part of reasoningParts) yield part;
              } else if (!ReasoningNormalizer.looksLikeReasoningTag(text)) {
                yield { type: "text", text };
              }
            } else if (delta.reasoningContent) {
              const rc = delta.reasoningContent as Record<string, unknown>;
              if (rc.text) yield { type: "reasoning", text: rc.text as string };
            } else if (delta.toolUse) {
              const toolUse = delta.toolUse as Record<string, unknown>;
              const contentBlock = data.contentBlockIndex as number;
              const block = toolBlocks.get(contentBlock);
              // `input` arrives as a partial-JSON string fragment and must be
              // passed through as-is: re-stringifying it produced doubly-quoted
              // fragments that concatenated into invalid JSON.
              const fragment = toolUse.input;
              yield {
                type: "tool_call",
                id: block?.id ?? `call_${contentBlock}`,
                name: block?.name ?? "",
                argumentsDelta: typeof fragment === "string" ? fragment : JSON.stringify(fragment ?? {}),
                index: contentBlock,
                done: false,
              };
            }
          } else if (eventType === "contentBlockStop") {
            const contentBlock = data.contentBlockIndex as number;
            const block = toolBlocks.get(contentBlock);
            // Only tool-use blocks produce a call. Emitting unconditionally made
            // every plain text reply end with a phantom tool call named "".
            if (block) {
              toolBlocks.delete(contentBlock);
              yield {
                type: "tool_call",
                id: block.id,
                name: block.name,
                argumentsDelta: "",
                index: contentBlock,
                done: true,
              };
            }
          } else if (eventType === "messageStop") {
            yield { type: "finish", reason: "end_turn" } as any;
          } else if (eventType === "metadata") {
            const usage = data.usage as Record<string, number> | undefined;
            if (usage) {
              yield {
                type: "usage",
                inputTokens: usage.inputTokens ?? 0,
                outputTokens: usage.outputTokens ?? 0,
                totalTokens: (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0),
              };
            }
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  async complete(params: {
    model: string;
    messages: Message[];
    temperature?: number;
    maxTokens?: number;
    tools?: Tool[];
    extra?: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<string> {
    const modelId = this._modelId(params.model);
    const url = `${this._provider.baseUrl}/model/${safePathSegment(modelId, "model")}/converse`;
    const body = this._buildConverseBody({
      model: params.model,
      messages: params.messages,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
      tools: params.tools,
      stream: false,
    });

    const bodyStr = JSON.stringify(body);
    const headers = await this._signer.sign("POST", url, bodyStr, {
      "Content-Type": "application/json",
      "Accept": "application/json",
    });

    const res = await this._transport.request(url, {
      method: "POST",
      headers,
      body: bodyStr,
      signal: params.signal,
    });

    if (!res.ok) {
      const errorBody = await res.text().catch(() => "");
      throw new ProviderRequestError(res.status, errorBody, this._provider.name);
    }

    const data = await res.json() as Record<string, unknown>;
    const output = data.output as Record<string, unknown> | undefined;
    if (!output) return "";

    const content = output.content as Array<Record<string, unknown>> | undefined;
    if (!content?.length) return "";

    // Extract text from content blocks
    const textParts: string[] = [];
    for (const block of content) {
      if (block.text) textParts.push(block.text as string);
    }
    return textParts.join("");
  }

  async embed(params: EmbeddingParams): Promise<EmbeddingResult> {
    const modelId = this._modelId(params.model);
    const url = `${this._provider.baseUrl}/model/${safePathSegment(modelId, "model")}/invoke`;

    const input = Array.isArray(params.input) ? params.input[0] : params.input;
    const body = JSON.stringify({
      inputText: input,
    });

    const headers = await this._signer.sign("POST", url, body, {
      "Content-Type": "application/json",
      "Accept": "application/json",
    });

    const res = await this._transport.request(url, {
      method: "POST",
      headers,
      body,
      signal: params.signal,
    });

    if (!res.ok) {
      const errorBody = await res.text().catch(() => "");
      throw new ProviderRequestError(res.status, errorBody, this._provider.name);
    }

    const data = await res.json() as Record<string, unknown>;
    const embedding = data.embedding as number[] | undefined;

    return {
      embeddings: embedding ? [embedding] : [],
      usage: {
        inputTokens: (data.inputTextTokenCount as number) ?? 0,
        totalTokens: (data.inputTextTokenCount as number) ?? 0,
      },
    };
  }
}
