/**
 * @hilbras/sdk — Anthropic Adapter
 *
 * Handles the Anthropic Messages API (Claude models).
 * Converts between Hilbras' universal types and Anthropic's wire format.
 *
 * Key differences from OpenAI:
 * - System prompt is a top-level `system` field, not a message
 * - Tool calls use a different schema (input_schema vs parameters)
 * - Streaming uses Server-Sent Events with different event types
 * - Max tokens is required (not optional)
 */

import type { Transport } from "../transport/transport.js";
import type { ProviderConfig } from "../types/providers.js";
import type { Message } from "../types/messages.js";
import type { Tool } from "../types/tools.js";
import type { StreamChunk } from "../types/streams.js";
import type { AIProvider, AdapterConfig } from "../types/adapter.js";
import { ProviderRequestError, RequestValidationError } from "../errors/index.js";
import { ReasoningNormalizer } from "../reasoning/normalizer.js";
import { splitSseFrames } from "../utils/sse.js";
import { mergeExtraParams } from "./extra.js";
export type AnthropicAdapterConfig = AdapterConfig;

export class AnthropicAdapter implements AIProvider {
  readonly id = "anthropic";
  private _provider: ProviderConfig;
  private _transport: Transport;

  constructor(config: AnthropicAdapterConfig) {
    this._provider = config.provider;
    this._transport = config.transport;
  }

  private _headers(extraHeaders?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Accept": "text/event-stream",
      "anthropic-version": "2023-06-01",
      ...extraHeaders,
    };
    const auth = this._provider.authentication;
    if (auth.type === "bearer" && auth.apiKey) {
      headers["x-api-key"] = auth.apiKey;
    } else if (auth.type === "header") {
      headers[auth.name] = auth.value;
    }
    return headers;
  }

  private _buildBody(params: {
    model: string;
    messages: Message[];
    temperature: number;
    maxTokens?: number;
    tools?: Tool[];
    stream: boolean;
    extra?: Record<string, unknown>;
  }): Record<string, unknown> {
    // Extract system message (Anthropic uses top-level system field)
    let systemPrompt = "";
    const nonSystemMessages = params.messages.filter((m) => {
      if (m.role === "system") {
        systemPrompt += (systemPrompt ? "\n\n" : "") + m.content;
        return false;
      }
      return true;
    });

    const body: Record<string, unknown> = {
      model: params.model,
      max_tokens: params.maxTokens ?? 4096,
      temperature: params.temperature,
      stream: params.stream,
    };

    if (systemPrompt) body.system = systemPrompt;
    body.messages = toAnthropicMessages(nonSystemMessages);

    // Convert tools to Anthropic format
    if (params.tools?.length) {
      body.tools = params.tools.map((t) => ({
        name: t.function.name,
        description: t.function.description,
        input_schema: t.function.parameters,
      }));
    }

    if (params.extra) {
      mergeExtraParams(body, params.extra);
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
    const url = `${this._provider.baseUrl}/messages`;
    const body = this._buildBody({
      model: params.model,
      messages: params.messages,
      temperature: params.temperature ?? 0.7,
      maxTokens: params.maxTokens,
      tools: params.tools,
      stream: true,
      extra: params.extra,
    });

    const res = await this._transport.request(url, {
      method: "POST",
      headers: this._headers(this._provider.extraHeaders),
      body: JSON.stringify(body),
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
    let inputTokens = 0;
    let finishReason: string | undefined;
    const toolCalls = new Map<number, { id: string; name: string; inputJson: string }>();

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const decoded = splitSseFrames(buffer, decoder.decode(value, { stream: true }));
        buffer = decoded.buffer;

        for (const frame of decoded.frames) {
          const eventType = frame.event;
          const rawData = frame.data.trim();
          if (!rawData || rawData === "[DONE]") continue;

          let data: Record<string, unknown>;
          try { data = JSON.parse(rawData); } catch { continue; }

          // Content block delta (text or tool_use input)
          if (eventType === "content_block_delta" || data.type === "content_block_delta") {
            const delta = data.delta as Record<string, unknown> | undefined;
            if (!delta) continue;

            if (delta.type === "text_delta" && typeof delta.text === "string") {
              const reasoningParts = reasoningNormalizer.feedText(delta.text);
              if (reasoningParts.length > 0) {
                for (const part of reasoningParts) yield part;
              } else if (!ReasoningNormalizer.looksLikeReasoningTag(delta.text)) {
                yield { type: "text", text: delta.text };
              }
            }

            if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
              const idx = (data.index as number) ?? 0;
              const existing = toolCalls.get(idx);
              if (existing) {
                existing.inputJson += delta.partial_json;
              }
            }
          }

          // Content block start (tool_use)
          if (eventType === "content_block_start" || data.type === "content_block_start") {
            const block = data.content_block as Record<string, unknown> | undefined;
            if (block?.type === "tool_use") {
              toolCalls.set(data.index as number, {
                id: block.id as string,
                name: block.name as string,
                inputJson: "",
              });
            }
          }

          // Content block stop — flush tool call
          if (eventType === "content_block_stop" || data.type === "content_block_stop") {
            const idx = data.index as number;
            const tc = toolCalls.get(idx);
            if (tc) {
              yield {
                type: "tool_call",
                id: tc.id,
                name: tc.name,
                argumentsDelta: tc.inputJson,
                index: idx,
                done: true,
              };
              toolCalls.delete(idx);
            }
          }

          // Prompt tokens arrive on message_start; message_delta carries only
          // output_tokens, so reading input_tokens there always yielded 0.
          if (data.type === "message_start") {
            const message = data.message as Record<string, unknown> | undefined;
            const usage = message?.usage as Record<string, number> | undefined;
            if (usage?.input_tokens) inputTokens = usage.input_tokens;
          }

          if (data.type === "message_delta") {
            const delta = data.delta as Record<string, unknown> | undefined;
            if (typeof delta?.stop_reason === "string") finishReason = delta.stop_reason;

            if (data.usage) {
              const usage = data.usage as Record<string, number>;
              const outputTokens = usage.output_tokens ?? 0;
              yield {
                type: "usage",
                inputTokens,
                outputTokens,
                totalTokens: inputTokens + outputTokens,
              };
            }
          }

          // End of message
          if (eventType === "message_stop" || data.type === "message_stop") {
            yield { type: "finish", reason: finishReason ?? "stop" };
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  /** Non-streaming completion */
  async complete(params: {
    model: string;
    messages: Message[];
    temperature?: number;
    maxTokens?: number;
    tools?: Tool[];
    extra?: Record<string, unknown>;
    signal?: AbortSignal;
    onUsage?: (usage: { inputTokens?: number; outputTokens?: number }) => void;
  }): Promise<string> {
    const url = `${this._provider.baseUrl}/messages`;
    const body = this._buildBody({
      model: params.model,
      messages: params.messages,
      temperature: params.temperature ?? 0.7,
      maxTokens: params.maxTokens,
      tools: params.tools,
      stream: false,
      extra: params.extra,
    });

    const res = await this._transport.request(url, {
      method: "POST",
      headers: this._headers(this._provider.extraHeaders),
      body: JSON.stringify(body),
      signal: params.signal,
    });

    if (!res.ok) {
      const errorBody = await res.text().catch(() => "");
      throw new ProviderRequestError(res.status, errorBody, this._provider.name);
    }

    const data = await res.json() as Record<string, unknown>;

    // Report usage so the pipeline settles budgets against the real cost
    // rather than the pre-flight estimate. OpenAI-compatible adapters do the
    // same; without it, Anthropic requests were reserved but never reconciled.
    const usage = data.usage as Record<string, unknown> | undefined;
    if (usage && params.onUsage) {
      params.onUsage({
        inputTokens: typeof usage.input_tokens === "number" ? usage.input_tokens : undefined,
        outputTokens: typeof usage.output_tokens === "number" ? usage.output_tokens : undefined,
      });
    }

    const content = data.content as Array<Record<string, unknown>> | undefined;
    if (!content?.length) return "";
    const textBlock = content.find((b) => b.type === "text");
    return (textBlock?.text as string) ?? "";
  }
}

/**
 * Map canonical messages onto Anthropic's Messages API shape.
 *
 * Three differences from the OpenAI wire format matter here:
 *
 *  - tool calls are `tool_use` blocks inside the assistant turn's `content`,
 *    not a sibling `tool_calls` field;
 *  - tool results are `tool_result` blocks inside a *user* message;
 *  - roles must alternate, and every `tool_result` answering one assistant
 *    turn has to arrive in a single user message.
 *
 * The previous inline mapping read `(m as any).toolCallId`, a field that does
 * not exist on `Message` (it is `tool_call_id`), so it fell back to the tool
 * *name* as the id — and it dropped assistant `tool_calls` entirely. Any
 * multi-turn tool conversation therefore failed upstream with
 * "unexpected tool_use_id" because the referenced block was never sent.
 */
function toAnthropicMessages(messages: Message[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];

  for (const message of messages) {
    if (message.role === "tool") {
      if (!message.tool_call_id) {
        throw new RequestValidationError(
          `tool message for "${message.name ?? "unknown"}" is missing tool_call_id`,
          "Anthropic matches a tool_result to the tool_use block by id; " +
            "pass the id from the assistant's tool call as tool_call_id",
        );
      }
      const block = {
        type: "tool_result",
        tool_use_id: message.tool_call_id,
        content:
          typeof message.content === "string" ? message.content : JSON.stringify(message.content),
      };
      // Merge into the preceding user turn when it already holds results, so
      // parallel tool calls do not produce consecutive user messages.
      const previous = out[out.length - 1];
      if (previous && previous.role === "user" && Array.isArray(previous.content)) {
        (previous.content as unknown[]).push(block);
      } else {
        out.push({ role: "user", content: [block] });
      }
      continue;
    }

    if (message.role === "assistant") {
      const text = typeof message.content === "string" ? message.content : "";
      const blocks: Array<Record<string, unknown>> = [];
      if (text) blocks.push({ type: "text", text });
      for (const call of message.tool_calls ?? []) {
        blocks.push({
          type: "tool_use",
          id: call.id,
          name: call.function.name,
          input: parseToolArguments(call.id, call.function.arguments),
        });
      }
      out.push({ role: "assistant", content: blocks.length > 0 ? blocks : text });
      continue;
    }

    out.push({ role: "user", content: toAnthropicContent(message.content) });
  }

  return out;
}

/** Anthropic expects `tool_use.input` to be an object, not a JSON string. */
function parseToolArguments(id: string, raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    throw new Error("arguments are not a JSON object");
  } catch (error) {
    throw new RequestValidationError(
      `tool call "${id}" has arguments that are not a JSON object: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/**
 * Convert a canonical content value into Anthropic content blocks.
 *
 * Images use `image_url` in the universal format and
 * `{ type: "image", source: ... }` here — a base64 data URL becomes a
 * `base64` source, an http(s) URL becomes a `url` source.
 */
function toAnthropicContent(
  content: Message["content"],
): string | Array<Record<string, unknown>> {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";

  const blocks: Array<Record<string, unknown>> = [];
  for (const part of content) {
    if (part.type === "text") {
      blocks.push({ type: "text", text: part.text });
      continue;
    }
    if (part.type === "image_url") {
      blocks.push({ type: "image", source: toImageSource(part.image_url.url) });
      continue;
    }
    throw new RequestValidationError(
      `Anthropic does not accept "${part.type}" content`,
      "Supported content parts are text and image_url",
    );
  }
  return blocks;
}

function toImageSource(url: string): Record<string, unknown> {
  const dataUrl = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  if (dataUrl) {
    return { type: "base64", media_type: dataUrl[1], data: dataUrl[2] };
  }
  return { type: "url", url };
}
