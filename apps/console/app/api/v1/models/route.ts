import { NextResponse } from "next/server";
import { authenticateApiKey } from "@/auth/api-key";
import { problem } from "@/http";
import { apiRateLimiter } from "@/rate-limit/limiter";

export async function GET(request: Request) {
  const key = await authenticateApiKey(request.headers.get("authorization"));
  if (!key) return problem(401, "unauthorized", "Invalid or missing API key");

  const limit = apiRateLimiter().check(key.keyId);
  if (!limit.allowed) {
    return problem(429, "rate-limited", "Too many requests", {
      "retry-after": String(Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 1000))),
    });
  }

  const models = (process.env.HILBRAS_MODELS ?? "gpt-4.1-mini,gpt-4.1")
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);

  return NextResponse.json({
    object: "list",
    data: models.map((id) => ({
      id,
      object: "model",
      created: 0,
      owned_by: "hilbras",
    })),
  });
}
