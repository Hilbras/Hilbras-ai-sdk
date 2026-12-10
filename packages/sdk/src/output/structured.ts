/**
 * @hilbras/sdk — Structured Output with Auto-Repair
 *
 * Validates LLM output against a schema and automatically repairs
 * invalid JSON by retrying with repair prompts.
 *
 * Usage:
 *   import { z } from "zod";
 *   const result = await client.complete({
 *     ...params,
 *     output: { schema: z.object({ name: z.string() }) },
 *   });
 *   // result is typed as { name: string }
 */

import type { SchemaValidator, StructuredOutputConfig } from "../types/schema.js";
import { ValidationError } from "../errors/index.js";

/** Build system instruction for JSON output */
export function buildJsonSystemInstruction(schemaDescription: string): string {
  return [
    "You must respond with a single valid JSON object. No markdown, no explanations, no code fences.",
    "The JSON must match this schema:",
    "```json",
    schemaDescription,
    "```",
  ].join("\n");
}

/** Build repair prompt for invalid output */
export function buildRepairPrompt(
  validationError: unknown,
  originalRaw: string,
  schemaDescription: string,
  repairInstructions?: string,
): string {
  const errorMsg = validationError instanceof Error
    ? validationError.message
    : String(validationError);

  const parts = [
    "The previous response was invalid JSON. Fix it and respond with ONLY valid JSON matching this schema:",
    "```json",
    schemaDescription,
    "```",
    "",
    "Validation error:",
    errorMsg.slice(0, 500),
    "",
    "Previous response (fix the issues):",
    originalRaw.slice(0, 2000),
  ];

  if (repairInstructions) {
    parts.push("", "Additional instructions:", repairInstructions);
  }

  return parts.join("\n");
}

/** Extract JSON from a raw LLM response (strips markdown fences, surrounding text) */
export function extractJson(raw: string): string {
  let text = raw.trim();

  if (text.length === 0) {
    return text;
  }

  // Strip markdown code fences: ```json ... ``` or ``` ... ```
  //
  // String operations rather than a regex. The equivalent pattern
  // (`^```(?:json)?\s*\n?([\s\S]*?)\n?\s*```$`) partitions the leading
  // whitespace ambiguously, so a response that opens a fence and then runs on
  // in spaces without ever closing it makes the engine backtrack
  // quadratically — tens of thousands of spaces is enough to hang the process.
  // `extractJson` runs on model output, so an upstream response could trigger
  // it.
  if (text.length >= 6 && text.startsWith("```") && text.endsWith("```")) {
    // Drop the opening fence and its optional language token (```json).
    const body = text.slice(3, -3).replace(/^(?:json)?[ \t]*\r?\n?/, "");
    return body.trim();
  }

  // Try to find a JSON object or array in the text by bracket matching
  const objStart = text.indexOf("{");
  const arrStart = text.indexOf("[");
  let start = -1;
  let openChar = "";
  let closeChar = "";
  if (objStart >= 0 && (arrStart < 0 || objStart < arrStart)) {
    start = objStart;
    openChar = "{";
    closeChar = "}";
  } else if (arrStart >= 0) {
    start = arrStart;
    openChar = "[";
    closeChar = "]";
  }

  if (start >= 0) {
    // Find matching closing bracket with proper JSON-string awareness.
    // The escape logic is: on `\`, mark the next char as escaped. The next
    // char is consumed regardless of what it is (valid JSON allows `\<any>`
    // as an escape sequence). The string-mode toggle for `"` only happens
    // when the char is NOT escaped.
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (escape) {
        // Previous char was `\`, consume this one as part of the escape.
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === openChar) depth++;
      if (ch === closeChar) {
        depth--;
        if (depth === 0) {
          return text.slice(start, i + 1);
        }
      }
    }
    // v0.9.3: When the model emits a JSON object followed by prose (e.g.
    // `{"name":"John"} hope this helps`), the old code returned everything
    // from `{` to end-of-string, which then failed JSON.parse with a
    // confusing error. Instead, scan forward looking for a balanced substring
    // that JSON.parse accepts. If none, return the original `text` so the
    // downstream ValidationError surfaces a clear "completely invalid JSON"
    // rather than "garbage at the end of a partial parse".
    // Bound the fallback scan. Adversarial model output can contain thousands
    // of `}` characters, and each candidate triggers a fresh JSON.parse; that
    // made the whole function O(n^2) (16 KB of closers took ~7 s). Trying at
    // most 64 candidates within 256 KiB keeps the worst case bounded while
    // still extracting normal payloads.
    const MAX_FALLBACK_CANDIDATES = 64;
    const MAX_FALLBACK_CHARS = 256 * 1024;
    const scanEnd = Math.min(text.length, start + MAX_FALLBACK_CHARS);
    let candidates = 0;
    for (let end = start + 1; end < scanEnd && candidates < MAX_FALLBACK_CANDIDATES; end++) {
      if (text[end] === closeChar) {
        candidates++;
        const candidate = text.slice(start, end + 1);
        try {
          JSON.parse(candidate);
          return candidate;
        } catch {
          // keep scanning
        }
      }
    }
    return text;
  }

  return text;
}

/**
 * Validate output against a schema. Returns parsed data or throws ValidationError.
 *
 * @param raw - Raw LLM output string
 * @param schema - Schema validator to validate against
 * @param attempt - Current attempt number (for error reporting)
 */
export function validateOutput<T>(
  raw: string,
  schema: SchemaValidator<T>,
  attempt: number,
): T {
  let json: string;
  try {
    json = extractJson(raw);
  } catch (err) {
    throw new ValidationError(attempt, err, raw);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new ValidationError(attempt, err, raw);
  }

  const result = schema.safeParse(parsed);
  if (result.success) {
    return result.data;
  }

  throw new ValidationError(attempt, result.error, raw);
}

/**
 * Build the extra params that tell a provider to return JSON.
 * Returns provider-specific body overrides.
 */
export function buildJsonModeParams(providerAdapter: string): Record<string, unknown> {
  switch (providerAdapter) {
    case "openai":
    case "azure":
      return { response_format: { type: "json_object" } };
    case "google-genai":
      return { responseMimeType: "application/json" };
    case "anthropic":
    case "groq":
    case "ollama":
    default:
      // No native JSON mode — the system instruction handles it
      return {};
  }
}

/**
 * Execute a structured output request with validation and auto-repair.
 *
 * @param rawResponse - The raw text response from the LLM
 * @param config - Structured output configuration
 * @param attempt - Current attempt number (1-based)
 */
export function processStructuredOutput<T>(
  rawResponse: string,
  config: StructuredOutputConfig<T>,
    attempt: number,
): { data: T; raw: string } | { error: ValidationError; raw: string } {
  try {
    const data = validateOutput(rawResponse, config.schema, attempt);
    return { data, raw: rawResponse };
  } catch (err) {
    if (err instanceof ValidationError) {
      return { error: err, raw: rawResponse };
    }
    throw err;
  }
}
