/**
 * @hilbras/sdk — tests/agent-schema.test.ts
 *
 * v4.0.0 runtime schema enforcement: tool arguments produced by the model
 * are validated against the tool's declared JSON Schema before execution.
 */

import { describe, expect, it, vi } from "vitest";
import { ToolLoopAgent } from "../src/features/agent/tool-loop.js";
import { validateAgainstSchema } from "../src/features/agent/schema-validator.js";
import type { AgentTool } from "../src/features/agent/index.js";

describe("validateAgainstSchema (v4 agent schema enforcement)", () => {
  const schema = {
    type: "object",
    properties: {
      city: { type: "string" },
      units: { type: "string", enum: ["c", "f"] },
      count: { type: "integer", minimum: 1, maximum: 10 },
    },
    required: ["city"],
    additionalProperties: false,
  };

  it("accepts a valid argument object", () => {
    expect(validateAgainstSchema({ city: "Paris", units: "c", count: 3 }, schema).valid).toBe(true);
  });

  it("rejects missing required fields, bad types, out-of-range values and extra properties", () => {
    expect(validateAgainstSchema({}, schema).errors).toContain("args.city: required");
    expect(validateAgainstSchema({ city: 5 }, schema).valid).toBe(false);
    expect(validateAgainstSchema({ city: "Paris", units: "k" }, schema).valid).toBe(false);
    expect(validateAgainstSchema({ city: "Paris", count: 99 }, schema).valid).toBe(false);
    expect(validateAgainstSchema({ city: "Paris", extra: true }, schema).valid).toBe(false);
  });

  // v4.0.2: tool arguments come from model output. Without a depth bound a
  // deeply nested payload overflows the call stack and kills the agent loop
  // with a RangeError instead of being rejected as bad input.
  it("fails closed on deeply nested arguments instead of overflowing the stack", () => {
    const DEPTH = 5000;

    // Build `{a:{a:{a:...}}}` DEPTH levels deep.
    const value: Record<string, unknown> = {};
    let valueCursor = value;
    for (let i = 0; i < DEPTH; i++) {
      const next: Record<string, unknown> = {};
      valueCursor.a = next;
      valueCursor = next;
    }

    // A schema that recurses to the same depth.
    const root: Record<string, unknown> = { type: "object", properties: {} };
    let schemaCursor = root;
    for (let i = 0; i < DEPTH; i++) {
      const child: Record<string, unknown> = { type: "object", properties: {} };
      (schemaCursor.properties as Record<string, unknown>).a = child;
      schemaCursor = child;
    }

    // Must not throw RangeError; must report invalid.
    const deep = validateAgainstSchema(value, root);
    expect(deep.valid).toBe(false);
    expect(deep.errors.some((e) => e.includes("nesting deeper"))).toBe(true);
  });
});

describe("ToolLoopAgent rejects invalid tool arguments before execution", () => {
  it("records a tool error and never calls the tool implementation", async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const tool: AgentTool = {
      name: "lookup",
      description: "Look up information",
      parameters: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
      },
      execute,
    };

    const agent = new ToolLoopAgent({
      provider: "test",
      model: "test-model",
      tools: [tool],
      maxSteps: 2,
      llm: async (call) => {
        if (call[call.length - 1]?.role !== "assistant") {
          return {
            content: "",
            toolCalls: [{ name: "lookup", arguments: { wrongField: 123 } }],
            usage: { promptTokens: 10, completionTokens: 5 },
          };
        }
        return {
          content: "Done",
          usage: { promptTokens: 10, completionTokens: 5 },
        };
      },
    });

    const result = await agent.run("hello");
    expect(execute).not.toHaveBeenCalled();
    expect(result.steps[0].toolCalls[0].error).toMatch(/Invalid arguments/);
  });
});
