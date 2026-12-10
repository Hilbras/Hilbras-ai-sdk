/**
 * @hilbras/sdk — Groq Adapter
 *
 * Handles Groq's OpenAI-compatible API (ultra-fast inference).
 * Extends OpenAI wire format with Groq-specific headers.
 *
 * Groq is OpenAI-compatible but:
 * - Uses Authorization: Bearer (like OpenAI)
 * - Has its own model names (llama-3.3-70b-versatile, mixtral-8x7b, etc.)
 * - Stricter rate limits
 * - Native tool calling via the OpenAI `tools` field
 */

import type { Transport } from "../transport/transport.js";
import type { ProviderConfig } from "../types/providers.js";
import type { Message } from "../types/messages.js";
import type { Tool } from "../types/tools.js";
import type { StreamChunk } from "../types/streams.js";
import type { AIProvider, AdapterConfig } from "../types/adapter.js";
import type { TranscriptionParams, TranscriptionResult } from "../types/multi-modal.js";
import { ProviderRequestError } from "../errors/index.js";
import { ReasoningNormalizer } from "../reasoning/normalizer.js";
import { MAX_SSE_FRAME_BYTES, splitSseFrames, type SseScanState } from "../utils/sse.js";
import { mergeExtraParams } from "./extra.js";

export type GroqAdapterConfig = AdapterConfig;

/**
 * GroqAdapter — OpenAI-compatible adapter for Groq's fast inference.
 * Tool calling is native: `tools` goes out in the OpenAI shape and the model
 * replies with `tool_calls`.
 */
export class GroqAdapter implements AIProvider {
  readonly id = "groq";
  private _provider: ProviderConfig;
  private _transport: Transport;

  constructor(config: GroqAdapterConfig) {
    this._provider = config.provider;
    this._transport = config.transport;
  }

  private _headers(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Accept": "text/event-stream",
    };
    const auth = this._provider.authentication;
    if (auth.type === "bearer" && auth.apiKey) {
      headers["Authorization"] = `Bearer ${auth.apiKey}`;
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
    const body: Record<string, unknown> = {
      model: params.model,
      messages: params.messages.map((m) => ({
        role: m.role,
        content: m.content,
        ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}),
        ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
      })),
      temperature: params.temperature,
      stream: params.stream,
    };

    if (params.maxTokens != null && params.maxTokens > 0) {
      body.max_tokens = params.maxTokens;
    }

    if (params.stream) {
      body.stream_options = { include_usage: true };
    }

    // Groq speaks the OpenAI wire format and supports native tool calling, but
    // the field was never sent — so `tools` reached the model not at all, while
    // the stream loop's native `tool_calls` branch sat unreachable.
    if (params.tools?.length) {
      body.tools = params.tools.map((t) => ({
        type: "function",
        function: {
          name: t.function.name,
          description: t.function.description,
          parameters: t.function.parameters,
        },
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
    const url = `${this._provider.baseUrl}/chat/completions`;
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
      headers: this._headers(),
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
    let scanState: SseScanState | undefined;
    let toolCallIdx = 0;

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

          if (data.usage) {
            const usage = data.usage as Record<string, number>;
            yield {
              type: "usage",
              inputTokens: usage.prompt_tokens ?? 0,
              outputTokens: usage.completion_tokens ?? 0,
              totalTokens: usage.total_tokens ?? 0,
            };
          }

          const choices = data.choices as Array<Record<string, unknown>> | undefined;
          if (!choices?.length) continue;
          const choice = choices[0];

          const finishReason = choice.finish_reason as string | undefined;
          if (finishReason) {
            yield { type: "finish", reason: finishReason };
          }

          const delta = choice.delta as Record<string, unknown> | undefined;
          if (!delta) continue;

          const content = delta.content as string | undefined;
          if (content) {
            const reasoningParts = reasoningNormalizer.feedText(content);
            if (reasoningParts.length > 0) {
              for (const part of reasoningParts) yield part;
            } else if (!ReasoningNormalizer.looksLikeReasoningTag(content)) {
              yield { type: "text", text: content };
            }
            continue;
          }

          const toolCalls = delta.tool_calls as Array<Record<string, unknown>> | undefined;
          if (toolCalls) {
            for (const tc of toolCalls) {
              const idx = (tc.index as number) ?? toolCallIdx++;
              let parsedInput: Record<string, unknown>;
              const fn = tc.function as Record<string, unknown> | undefined;
              try { parsedInput = JSON.parse((fn?.arguments as string) ?? "{}"); } catch { parsedInput = {}; }
              yield {
                type: "tool_call",
                id: (tc.id as string) ?? `call_groq_${idx}`,
                name: (fn?.name as string) ?? "",
                argumentsDelta: JSON.stringify(parsedInput),
                index: idx,
                done: true,
              };
            }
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
  }): Promise<string> {
    const url = `${this._provider.baseUrl}/chat/completions`;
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
      headers: this._headers(),
      body: JSON.stringify(body),
      signal: params.signal,
    });

    if (!res.ok) {
      const errorBody = await res.text().catch(() => "");
      throw new ProviderRequestError(res.status, errorBody, this._provider.name);
    }

    const data = await res.json() as Record<string, unknown>;
    const choices = data.choices as Array<Record<string, unknown>> | undefined;
    if (!choices?.length) return "";
    const message = choices[0].message as Record<string, unknown> | undefined;
    return (message?.content as string) ?? "";
  }

  // ─── Multi-Modal: Transcription ─────────────────────────────────────────

  async transcribe(params: TranscriptionParams): Promise<TranscriptionResult> {
    const url = `${this._provider.baseUrl}/audio/transcriptions`;
    const form = new FormData();
    form.append("model", params.model);

    if (params.file instanceof File) {
      form.append("file", params.file);
    } else if (params.file instanceof Blob) {
      form.append("file", new File([params.file], "audio.wav"));
    } else {
      const buf = new ArrayBuffer(params.file.byteLength);
      new Uint8Array(buf).set(params.file);
      form.append("file", new File([buf], "audio.wav", { type: "audio/wav" }));
    }

    if (params.language) form.append("language", params.language);
    if (params.prompt) form.append("prompt", params.prompt);
    if (params.responseFormat) form.append("response_format", params.responseFormat);
    if (params.temperature != null) form.append("temperature", String(params.temperature));

    const res = await this._transport.request(url, {
      method: "POST",
      headers: {
        ...this._headers(),
        "Content-Type": undefined,
      },
      body: form,
      signal: params.signal,
    });

    if (!res.ok) {
      const errorBody = await res.text().catch(() => "");
      throw new ProviderRequestError(res.status, errorBody, this._provider.name);
    }

    const format = params.responseFormat ?? "json";
    if (format === "json" || format === "text") {
      const text = await res.text();
      return { text };
    }

    const data = await res.json() as Record<string, unknown>;
    return {
      text: (data.text as string) ?? "",
      language: data.language as string | undefined,
      duration: data.duration as number | undefined,
      segments: data.segments as TranscriptionResult["segments"],
    };
  }
}
