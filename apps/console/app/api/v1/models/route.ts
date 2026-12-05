import { NextResponse } from "next/server";
import { authenticateApiKey } from "@/auth/api-key";
import { problem } from "@/http";

export async function GET(request: Request) {
  const key = await authenticateApiKey(request.headers.get("authorization"));
  if (!key) return problem(401, "unauthorized", "Invalid or missing API key");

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
