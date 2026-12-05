import { HilbrasClient } from "@hilbras/sdk";
import type { Message, Tool } from "@hilbras/sdk";
import { NextResponse } from "next/server";
import { authenticateApiKey, hasScope } from "@/auth/api-key";
import { problem } from "@/http";
import { apiRateLimiter } from "@/rate-limit/limiter";
import { ChatCompletionRequest } from "@hilbras/protocol";
import { currentPeriod, getBudget, reserve, settle } from "@/budgets/service";
import { recordUsage } from "@/usage/service";
import { estimateCostUsd, estimateMaxCostUsd } from "@/usage/pricing";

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

  const limit = apiRateLimiter().check(key.keyId);
  if (!limit.allowed) {
    return problem(429, "rate-limited", "Too many requests", {
      "retry-after": String(Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 1000))),
    });
  }
  if (!hasScope(key, "chat")) return problem(403, "forbidden", "API key lacks the chat scope");

  const providerKey = process.env.OPENAI_API_KEY;
  if (!providerKey) return problem(503, "provider-not-configured", "OPENAI_API_KEY is not set");

  const body = await request.json().catch(() => null);
  const parsed = ChatCompletionRequest.safeParse(body);
  if (!parsed.success) {
    return problem(400, "invalid-request", parsed.error.issues.map((issue) => issue.message).join("; "));
  }
  const input = parsed.data;
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  const period = currentPeriod();
  const budget = await getBudget(key.workspaceId, period);
  const estimate = estimateMaxCostUsd(input.model, input.max_tokens ?? 1024);
  if (budget && !(await reserve(key.workspaceId, estimate, period))) {
    return problem(402, "budget-exceeded", "Monthly budget exhausted");
  }
  const client = engine(providerKey);
  const params = {
    provider: "openai",
    model: input.model,
    messages: input.messages as Message[],
    temperature: input.temperature,
    maxTokens: input.max_tokens,
    tools: input.tools as Tool[] | undefined,
  };

  if (input.stream) {
    const id = `chatcmpl-${crypto.randomUUID()}`;
    const created = Math.floor(Date.now() / 1000);
    const encoder = new TextEncoder();
    let inputTokens = 0;
    let outputTokens = 0;
    let status: "success" | "error" = "success";
    const frame = (delta: object, finish: string | null = null) =>
      `data: ${JSON.stringify({
        id,
        object: "chat.completion.chunk",
        created,
        model: input.model,
        choices: [{ index: 0, delta, finish_reason: finish }],
      })}\n\n`;

    const body = new ReadableStream({
      async start(controller) {
        const send = (text: string) => controller.enqueue(encoder.encode(text));
        try {
          send(frame({ role: "assistant" }));
          for await (const chunk of client.stream(params)) {
            if (chunk.type === "text") send(frame({ content: chunk.text }));
            else if (chunk.type === "finish") send(frame({}, chunk.reason ?? "stop"));
            else if (chunk.type === "usage") {
              inputTokens = chunk.inputTokens;
              outputTokens = chunk.outputTokens;
            } else if (chunk.type === "error") {
              status = "error";
              send(`data: ${JSON.stringify({ error: { message: chunk.message } })}\n\n`);
            }
          }
          send("data: [DONE]\n\n");
        } catch (error) {
          status = "error";
          const message = error instanceof Error ? error.message : "stream failed";
          send(`data: ${JSON.stringify({ error: { message } })}\n\n`);
          send("data: [DONE]\n\n");
        } finally {
          const cost = estimateCostUsd(input.model, inputTokens, outputTokens);
          if (budget) {
            try {
              await settle(key.workspaceId, estimate, cost, period);
            } catch {}
          }
          try {
            await recordUsage({
              workspaceId: key.workspaceId,
              apiKeyId: key.keyId,
              requestId,
              provider: "openai",
              model: input.model,
              inputTokens,
              outputTokens,
              latencyMs: Date.now() - startedAt,
              status,
              costUsd: cost,
            });
          } catch {}
          controller.close();
        }
      },
    });

    return new Response(body, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-request-id": requestId,
      },
    });
  }
  let text = "";
  let finish = "stop";
  let inputTokens = 0;
  let outputTokens = 0;

  for await (const chunk of client.stream(params)) {
    if (chunk.type === "text") text += chunk.text;
    else if (chunk.type === "finish") finish = chunk.reason ?? finish;
    else if (chunk.type === "usage") {
      inputTokens = chunk.inputTokens;
      outputTokens = chunk.outputTokens;
    } else if (chunk.type === "error") {
      return problem(502, "provider-error", chunk.message);
    }
  }

  const cost = estimateCostUsd(input.model, inputTokens, outputTokens);
  if (budget) {
    try {
      await settle(key.workspaceId, estimate, cost, period);
    } catch {}
  }
  try {
    await recordUsage({
      workspaceId: key.workspaceId,
      apiKeyId: key.keyId,
      requestId,
      provider: "openai",
      model: input.model,
      inputTokens,
      outputTokens,
      latencyMs: Date.now() - startedAt,
      status: "success",
      costUsd: cost,
    });
  } catch {}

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
  }, { headers: { "x-request-id": requestId } });
}
