/**
 * @hilbras/sdk — Structured Output tests
 */

import { describe, it, expect } from "vitest";
import { extractJson, buildJsonSystemInstruction, buildRepairPrompt, buildJsonModeParams } from "../src/output/structured.js";
import { validateOutput } from "../src/output/structured.js";
import { ValidationError } from "../src/errors/index.js";
import type { SchemaValidator } from "../src/types/schema.js";

/** Simple test schema validator */
function testSchema<T>(expected: T): SchemaValidator<T> {
  return {
    safeParse(data: unknown) {
      if (JSON.stringify(data) === JSON.stringify(expected)) {
        return { success: true, data: data as T };
      }
      return { success: false, error: new Error("Schema mismatch") };
    },
  };
}

describe("extractJson", () => {
  it("extracts plain JSON", () => {
    expect(extractJson('{"name":"John"}')).toBe('{"name":"John"}');
  });

  it("bounds the fallback scan on adversarial output", () => {
    // Each `}` used to trigger a fresh JSON.parse of a growing slice, making
    // this O(n^2): 40k closers took seconds. The candidate/length caps keep
    // it in the low milliseconds.
    const adversarial = `{${"}".repeat(40_000)}`;
    const started = performance.now();
    const result = extractJson(adversarial);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(typeof result).toBe("string");
  });

  it("strips markdown code fences", () => {
    expect(extractJson('```json\n{"name":"John"}\n```')).toBe('{"name":"John"}');
  });

  it("strips code fences without language tag", () => {
    expect(extractJson('```\n{"name":"John"}\n```')).toBe('{"name":"John"}');
  });

  it("finds JSON object in surrounding text", () => {
    expect(extractJson('Here is the result: {"name":"John"} hope this helps!')).toBe('{"name":"John"}');
  });

  it("finds JSON array", () => {
    expect(extractJson('Result: [1,2,3]')).toBe('[1,2,3]');
  });

  it("handles whitespace", () => {
    expect(extractJson('  {"name":"John"}  ')).toBe('{"name":"John"}');
  });
});

describe("validateOutput", () => {
  it("validates correct JSON", () => {
    const schema = testSchema({ name: "John", age: 24 });
    const result = validateOutput('{"name":"John","age":24}', schema, 1);
    expect(result).toEqual({ name: "John", age: 24 });
  });

  it("throws ValidationError for invalid JSON", () => {
    const schema = testSchema({ name: "John" });
    expect(() => validateOutput("not json at all", schema, 1)).toThrow(ValidationError);
  });

  it("throws ValidationError when schema doesn't match", () => {
    const schema = testSchema({ name: "John", age: 24 });
    expect(() => validateOutput('{"name":"John","age":"twenty-four"}', schema, 1)).toThrow(ValidationError);
  });

  it("includes attempt number in error", () => {
    const schema = testSchema({});
    try {
      validateOutput("invalid", schema, 3);
      expect.fail("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationError);
      expect((err as ValidationError).attempts).toBe(3);
    }
  });

  it("extracts JSON from markdown fences before validating", () => {
    const schema = testSchema({ name: "John" });
    const result = validateOutput('```json\n{"name":"John"}\n```', schema, 1);
    expect(result).toEqual({ name: "John" });
  });
});

describe("buildJsonSystemInstruction", () => {
  it("produces instruction mentioning JSON and schema", () => {
    const instruction = buildJsonSystemInstruction('{"type":"object","properties":{"name":{"type":"string"}}}');
    expect(instruction).toContain("JSON");
    expect(instruction).toContain("schema");
    expect(instruction).toContain("name");
  });
});

describe("buildRepairPrompt", () => {
  it("includes error message and previous response", () => {
    const prompt = buildRepairPrompt(
      new Error("Type mismatch"),
      '{"name": "John", "age": "old"}',
      '{"type":"object"}',
    );
    expect(prompt).toContain("Type mismatch");
    expect(prompt).toContain("John");
    expect(prompt).toContain("schema");
  });

  it("includes custom repair instructions", () => {
    const prompt = buildRepairPrompt(
      new Error("bad"),
      "{}",
      "{}",
      "Always use lowercase keys",
    );
    expect(prompt).toContain("Always use lowercase keys");
  });
});

describe("buildJsonModeParams", () => {
  it("returns response_format for openai", () => {
    const params = buildJsonModeParams("openai");
    expect(params).toEqual({ response_format: { type: "json_object" } });
  });

  it("returns response_format for azure", () => {
    const params = buildJsonModeParams("azure");
    expect(params).toEqual({ response_format: { type: "json_object" } });
  });

  it("returns responseMimeType for google-genai", () => {
    const params = buildJsonModeParams("google-genai");
    expect(params).toEqual({ responseMimeType: "application/json" });
  });

  it("returns empty for anthropic", () => {
    const params = buildJsonModeParams("anthropic");
    expect(params).toEqual({});
  });

  it("returns empty for unknown adapter", () => {
    const params = buildJsonModeParams("unknown");
    expect(params).toEqual({});
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PHASE 12: extractJson escape and truncated handling (v0.9.3 fix)
// ═══════════════════════════════════════════════════════════════════════════

describe("Phase 12: extractJson robustness (v0.9.3 hardening)", () => {
  it("does not backtrack catastrophically on an unclosed fence", () => {
    // The fence-stripping pattern used to be
    // `^```(?:json)?\s*\n?([\s\S]*?)\n?\s*```$`, whose leading whitespace can be
    // partitioned ambiguously. A response that opens a fence and then runs on in
    // newlines without ever closing it made the engine backtrack
    // super-linearly: 500 newlines took ~4s, 2000 exceeded 20s. extractJson
    // parses model output, so an upstream response could hang the process.
    const raw = "```" + "\n".repeat(5000) + "x";

    const started = Date.now();
    const result = extractJson(raw);
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(1000);
    // No JSON in it, so the input comes back unchanged.
    expect(result).toBe(raw);
  });

  it("extracts JSON with escaped quotes", () => {
    const input = '{"msg":"He said \\"hello\\""}';
    expect(extractJson(input)).toBe(input);
  });

  it("extracts JSON with escaped backslash", () => {
    const input = '{"path":"C:\\\\Users\\\\test"}';
    expect(extractJson(input)).toBe(input);
  });

  it("extracts JSON with escaped forward slash", () => {
    const input = '{"url":"https:\\/\\/example.com"}';
    expect(extractJson(input)).toBe(input);
  });

  it("extracts JSON with braces inside string values", () => {
    const input = '{"template":"if (a) { b } else { c }"}';
    expect(extractJson(input)).toBe(input);
  });

  it("extracts JSON with both escaped quote and braces inside string", () => {
    const input = '{"note":"He said \\"hi\\" and { smiled }"}';
    expect(extractJson(input)).toBe(input);
  });

  it("JSON followed by trailing prose is truncated to valid parseable substring", () => {
    // Old behavior: returned `{"name":"John"} hope this helps` → JSON.parse failed.
    // New behavior: scans forward looking for a balanced parseable substring
    // starting from the first `{`. The first balanced `}` is at index 16, so
    // the result is the well-formed `{"name":"John"}` portion.
    const input = '{"name":"John"} hope this helps';
    const result = extractJson(input);
    expect(result).toBe('{"name":"John"}');
    expect(() => JSON.parse(result)).not.toThrow();
  });

  it("JSON array followed by prose is also truncated to balanced parseable", () => {
    const input = '[1,2,3] and then some text';
    const result = extractJson(input);
    expect(() => JSON.parse(result)).not.toThrow();
  });

  it("nested objects with braces in inner string values parse correctly", () => {
    const input = '{"a":"has { brace }","b":{"c":"deep"}}';
    expect(extractJson(input)).toBe(input);
  });
});
