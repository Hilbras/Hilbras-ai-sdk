import { RequestValidationError } from "../errors/index.js";

/**
 * Provider tool arguments arrive as a JSON string, but most provider APIs
 * expect an object. Parsing is centralised here so every adapter reports a
 * malformed argument payload as a RequestValidationError instead of leaking a
 * raw SyntaxError.
 */
export function parseToolArguments(
  id: string,
  raw: string | undefined,
): Record<string, unknown> {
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
 * Gemini requires `functionResponse.response` to be an object. Tool results
 * are often JSON strings, so parse them when possible and otherwise wrap the
 * text so the request stays valid.
 */
export function geminiFunctionResponse(content: unknown): Record<string, unknown> {
  if (typeof content === "string") {
    try {
      const parsed = JSON.parse(content) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Fall through to wrapping the text.
    }
    return { content };
  }
  if (content && typeof content === "object") return { content };
  return { content: String(content ?? "") };
}
