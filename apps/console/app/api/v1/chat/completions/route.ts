import { HilbrasClient } from "@hilbras/sdk";
import type { Message, Tool } from "@hilbras/sdk";
import { NextResponse } from "next/server";
import { authenticateApiKey, hasScope } from "@/auth/api-key";
import { problem } from "@/http";
import { ChatCompletionRequest } from "@/openai/schema";

const CAPABILITIES = {
  streaming: true,
  tools: true,
  vision: false,
  reasoning: false,
  structuredOutput: true,
  parallelTools: true,
  systemPrompts: true,
  embeddings: false,
  imageGeneration: false,
  speech: false,
  transcription: false,
  reranking: false,
};

function modelIds() {
  return (process.env.HILBRAS_MODELS ?? "gpt-4.1-mini,gpt-4.1")
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);
}

function engine(apiKey: string) {
  const baseUrl = process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
  const insecure = baseUrl.startsWith("http://");
  const client = new HilbrasClient({
    allowPrivateNetwork: insecure,
    allowInsecureUrls: insecure,
  });
  client.addProvider({
    name: "openai",
    baseUrl,
    authentication: { type: "bearer", apiKey },
    adapter: "openai",
    allowInsecure: insecure,
    models: modelIds().map((id) => ({
      id,
      contextWindow: 128000,
      capabilities: CAPABILITIES,
    })),
  });
  return client;
}

export async function POST(request: Request) {
  const key = await authenticateApiKey(request.headers.get("authorization"));
  if (!key) return problem(401, "unauthorized", "Invalid or missing API key");
  if (!hasScope(key, "chat")) return problem(403, "forbidden", "API key lacks the chat scope");

  const providerKey = process.env.OPENAI_API_KEY;
  if (!providerKey) return problem(503, "provider-not-configured", "OPENAI_API_KEY is not set");

  const body = await request.json().catch(() => null);
  const parsed = ChatCompletionRequest.safeParse(body);
  if (!parsed.success) {
    return problem(400, "invalid-request", parsed.error.issues.map((issue) => issue.message).join("; "));
  }
  const input = parsed.data;
  if (input.stream) return problem(501, "not-implemented", "Streaming is not enabled yet");

  const client = engine(providerKey);
  let text = "";
  let finish = "stop";
  let inputTokens = 0;
  let outputTokens = 0;

  for await (const chunk of client.stream({
    provider: "openai",
    model: input.model,
    messages: input.messages as Message[],
    temperature: input.temperature,
    maxTokens: input.max_tokens,
    tools: input.tools as Tool[] | undefined,
  })) {
    if (chunk.type === "text") text += chunk.text;
    else if (chunk.type === "finish") finish = chunk.reason ?? finish;
    else if (chunk.type === "usage") {
      inputTokens = chunk.inputTokens;
      outputTokens = chunk.outputTokens;
    } else if (chunk.type === "error") {
      return problem(502, "provider-error", chunk.message);
    }
  }

  return NextResponse.json({
    id: `chatcmpl-${crypto.randomUUID()}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: input.model,
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: finish }],
    usage: {
      prompt_tokens: inputTokens,
      completion_tokens: outputTokens,
      total_tokens: inputTokens + outputTokens,
    },
  });
}
