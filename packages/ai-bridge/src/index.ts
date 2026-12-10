import type {
  AIProvider,
  GenerateParams,
  Message,
  StreamChunk,
  Tool,
} from "@hilbras/sdk";
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4FinishReason,
  LanguageModelV4FunctionTool,
  LanguageModelV4Prompt,
  LanguageModelV4StreamPart,
  LanguageModelV4ToolResultOutput,
} from "@ai-sdk/provider";

export interface AiSdkProviderOptions {
  /** Provider identifier exposed to the engine. */
  id?: string;
}

type AssistantMessage = Extract<LanguageModelV4Prompt[number], { role: "assistant" }>;
type UserMessage = Extract<LanguageModelV4Prompt[number], { role: "user" }>;

export function createAiSdkProvider(
  model: LanguageModelV4,
  options: AiSdkProviderOptions = {},
): AIProvider {
  return {
    id: options.id ?? `ai-sdk:${model.provider}`,

    async complete(params: GenerateParams): Promise<string> {
      const result = await model.doGenerate(toCallOptions(params));
      let text = "";
      for (const part of result.content) {
        if (part.type === "text") text += part.text;
      }
      if (result.usage) {
        params.onUsage?.({
          inputTokens: result.usage.inputTokens.total ?? undefined,
          outputTokens: result.usage.outputTokens.total ?? undefined,
        });
      }
      return text;
    },

    async *stream(params: GenerateParams): AsyncGenerator<StreamChunk> {
      const result = await model.doStream(toCallOptions(params));
      const reader = result.stream.getReader();
      const toolState: ToolCallState = {
        indices: new Map(),
        nextIndex: 0,
        inputEnded: new Set(),
        finalized: new Set(),
        sawDelta: new Set(),
        providerExecuted: new Set(),
      };
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) return;
          for (const chunk of mapStreamPart(value, toolState)) yield chunk;
        }
      } finally {
        reader.releaseLock();
      }
    },
  };
}

function toCallOptions(params: GenerateParams): LanguageModelV4CallOptions {
  const extra = (params.extra ?? {}) as Partial<LanguageModelV4CallOptions>;
  return {
    ...extra,
    prompt: toPrompt(params.messages),
    temperature: params.temperature,
    maxOutputTokens: params.maxTokens,
    abortSignal: params.signal,
    tools: params.tools?.map(toFunctionTool),
  };
}

function toPrompt(messages: Message[]): LanguageModelV4Prompt {
  const prompt: LanguageModelV4Prompt = [];

  for (const message of messages) {
    switch (message.role) {
      case "system":
        prompt.push({ role: "system", content: extractText(message.content) });
        break;

      case "tool":
        prompt.push({
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: message.tool_call_id ?? "",
              toolName: message.name ?? "",
              output: toToolOutput(message.content),
            },
          ],
        });
        break;

      case "assistant": {
        const content: AssistantMessage["content"] = [];
        const text = extractText(message.content);
        if (text) content.push({ type: "text", text });
        for (const call of message.tool_calls ?? []) {
          content.push({
            type: "tool-call",
            toolCallId: call.id,
            toolName: call.function.name,
            input: parseArguments(call.function.arguments),
          });
        }
        prompt.push({ role: "assistant", content });
        break;
      }

      case "user":
      default:
        prompt.push({ role: "user", content: toUserContent(message.content) });
        break;
    }
  }

  return prompt;
}

function toUserContent(content: Message["content"]): UserMessage["content"] {
  if (content == null) return [{ type: "text", text: "" }];
  if (typeof content === "string") return [{ type: "text", text: content }];

  return content.map((part) => {
    if (part.type === "text") return { type: "text", text: part.text };

    if (part.type === "image_url") {
      const { url } = part.image_url;
      const dataUri = /^data:([^;,]+);base64,(.*)$/.exec(url);
      if (dataUri) {
        return {
          type: "file",
          mediaType: dataUri[1] ?? "application/octet-stream",
          data: { type: "data", data: dataUri[2] ?? "" },
        };
      }
      return {
        type: "file",
        mediaType: "image/*",
        data: { type: "url", url: new URL(url) },
      };
    }

    return {
      type: "file",
      mediaType: part.input_audio.format === "wav" ? "audio/wav" : "audio/mpeg",
      data: { type: "data", data: part.input_audio.data },
    };
  });
}

function toFunctionTool(tool: Tool): LanguageModelV4FunctionTool {
  return {
    type: "function",
    name: tool.function.name,
    description: tool.function.description,
    inputSchema: tool.function.parameters as unknown as LanguageModelV4FunctionTool["inputSchema"],
  };
}

function toToolOutput(content: Message["content"]): LanguageModelV4ToolResultOutput {
  return {
    type: "text",
    value: typeof content === "string" ? content : JSON.stringify(content ?? ""),
  } as LanguageModelV4ToolResultOutput;
}

function extractText(content: Message["content"]): string {
  if (content == null) return "";
  if (typeof content === "string") return content;
  return content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}

function parseArguments(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

interface ToolCallState {
  /** Stable engine accumulation index per tool-call id. */
  indices: Map<string, number>;
  nextIndex: number;
  /** Provider input-end seen, authoritative tool-call not yet emitted. */
  inputEnded: Set<string>;
  /** A done chunk has been emitted for this id. */
  finalized: Set<string>;
  /** At least one input delta was forwarded; the engine already holds it. */
  sawDelta: Set<string>;
  /** Tool calls the provider executes itself; never dispatch these locally. */
  providerExecuted: Set<string>;
}

function toolCallIndex(state: ToolCallState, id: string): number {
  const existing = state.indices.get(id);
  if (existing !== undefined) return existing;
  const index = state.nextIndex;
  state.nextIndex += 1;
  state.indices.set(id, index);
  return index;
}

function mapStreamPart(part: LanguageModelV4StreamPart, state: ToolCallState): StreamChunk[] {
  switch (part.type) {
    case "text-delta":
      return [{ type: "text", text: part.delta }];

    case "reasoning-delta":
      return [{ type: "reasoning", text: part.delta }];

    case "tool-input-start":
      if (part.providerExecuted) {
        state.providerExecuted.add(part.id);
        return [];
      }
      return [
        {
          type: "tool_call",
          id: part.id,
          name: part.toolName,
          done: false,
          index: toolCallIndex(state, part.id),
        },
      ];

    case "tool-input-delta":
      if (state.providerExecuted.has(part.id)) return [];
      state.sawDelta.add(part.id);
      return [
        {
          type: "tool_call",
          id: part.id,
          argumentsDelta: part.delta,
          done: false,
          index: toolCallIndex(state, part.id),
        },
      ];

    case "tool-input-end":
      if (state.providerExecuted.has(part.id)) return [];
      // Do not finalize here. The spec follows this with a tool-call part
      // carrying the authoritative JSON input; finalizing both executed the
      // tool twice, the second time with {} (audit finding F-3).
      state.inputEnded.add(part.id);
      return [];

    case "tool-call": {
      if (part.providerExecuted) {
        state.providerExecuted.add(part.toolCallId);
        return [];
      }
      if (state.providerExecuted.has(part.toolCallId)) return [];
      if (state.finalized.has(part.toolCallId)) return [];
      state.finalized.add(part.toolCallId);
      state.inputEnded.delete(part.toolCallId);
      // When deltas were forwarded the engine already holds the arguments;
      // appending the final input again would double-encode them. Use the
      // authoritative input only when no delta arrived.
      const argumentsDelta =
        state.sawDelta.has(part.toolCallId) ? undefined : part.input || "{}";
      return [
        {
          type: "tool_call",
          id: part.toolCallId,
          name: part.toolName,
          ...(argumentsDelta === undefined ? {} : { argumentsDelta }),
          done: true,
          index: toolCallIndex(state, part.toolCallId),
        },
      ];
    }

    case "finish": {
      // A provider that ends the tool input without a trailing tool-call part:
      // finalize once so the deltas the engine already accumulated execute.
      const flushed: StreamChunk[] = [];
      for (const id of state.inputEnded) {
        if (state.finalized.has(id)) continue;
        state.finalized.add(id);
        flushed.push({ type: "tool_call", id, done: true, index: toolCallIndex(state, id) });
      }
      state.inputEnded.clear();
      return [...flushed, ...finishChunks(part.finishReason, part.usage)];
    }

    case "error":
      return [{ type: "error", message: errorMessage(part.error), retryable: false }];

    case "source":
      return [{ type: "data", data: part }];

    case "file":
      return [{ type: "data", data: part }];

    default:
      return [];
  }
}

function finishChunks(
  finishReason: LanguageModelV4FinishReason,
  usage: { inputTokens: { total?: number | undefined }; outputTokens: { total?: number | undefined } } | undefined,
): StreamChunk[] {
  const chunks: StreamChunk[] = [{ type: "finish", reason: finishReason.unified }];
  if (usage) {
    const inputTokens = usage.inputTokens.total ?? 0;
    const outputTokens = usage.outputTokens.total ?? 0;
    chunks.push({
      type: "usage",
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
    });
  }
  return chunks;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
