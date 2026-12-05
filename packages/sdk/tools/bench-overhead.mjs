import http from "node:http";
import { HilbrasClient } from "@hilbras/sdk";

const CHUNKS = 20;
const ITERATIONS = Number(process.env.BENCH_ITERATIONS ?? 150);
const WARMUP = 20;
const BUDGET_MS = Number(process.env.OVERHEAD_BUDGET_MS ?? 5);

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (let i = 0; i < CHUNKS; i += 1) {
      res.write(`data: ${JSON.stringify({
        id: "bench", object: "chat.completion.chunk", created: 0,
        model: "bench", choices: [{ index: 0, delta: { content: "x" }, finish_reason: null }],
      })}\n\n`);
    }
    res.write(`data: ${JSON.stringify({
      id: "bench", object: "chat.completion.chunk", created: 0,
      model: "bench", choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    })}\n\n`);
    res.write("data: [DONE]\n\n");
    res.end();
  });
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/v1`;

const client = new HilbrasClient({ allowPrivateNetwork: true, allowInsecureUrls: true });
client.addProvider({
  name: "bench",
  baseUrl,
  authentication: { type: "bearer", apiKey: "bench-key" },
  adapter: "openai",
  allowInsecure: true,
  models: [{
    id: "bench",
    contextWindow: 128000,
    capabilities: {
      streaming: true, tools: true, vision: false, reasoning: false,
      structuredOutput: false, parallelTools: false, systemPrompts: true,
      embeddings: false, imageGeneration: false, speech: false,
      transcription: false, reranking: false,
    },
  }],
});

const params = { provider: "bench", model: "bench", messages: [{ role: "user", content: "hi" }] };

async function raw() {
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "bench", messages: params.messages, stream: true }),
  });
  const reader = response.body.getReader();
  while (!(await reader.read()).done) {}
}

async function engine() {
  for await (const _ of client.stream(params)) {}
}

async function measure(fn) {
  for (let i = 0; i < WARMUP; i += 1) await fn();
  const samples = [];
  for (let i = 0; i < ITERATIONS; i += 1) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return {
    p50: samples[Math.floor(samples.length * 0.5)],
    p95: samples[Math.floor(samples.length * 0.95)],
  };
}

const rawStats = await measure(raw);
const engineStats = await measure(engine);
server.close();

const p50Overhead = engineStats.p50 - rawStats.p50;
const p95Overhead = engineStats.p95 - rawStats.p95;

console.log(`iterations=${ITERATIONS} chunks=${CHUNKS}`);
console.log(`raw     p50=${rawStats.p50.toFixed(2)}ms p95=${rawStats.p95.toFixed(2)}ms`);
console.log(`engine  p50=${engineStats.p50.toFixed(2)}ms p95=${engineStats.p95.toFixed(2)}ms`);
console.log(`overhead p50=${p50Overhead.toFixed(2)}ms p95=${p95Overhead.toFixed(2)}ms (p50 budget ${BUDGET_MS}ms)`);

if (p50Overhead > BUDGET_MS) {
  console.error("engine p50 overhead exceeded budget");
  process.exit(1);
}
