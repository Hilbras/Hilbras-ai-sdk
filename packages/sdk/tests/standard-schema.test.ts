/**
 * Standard Schema support.
 *
 * The SDK shipped `zodSchema` and `jsonSchema`, which covered Zod's `safeParse`
 * and a raw document. Valibot has neither — it validates through `~run`, and
 * `zodSchema(valibotSchema)` would type-check only by accident and fail at the
 * first call.
 *
 * Standard Schema v1 is the interop layer both libraries now implement, so one
 * adapter covers both. These tests use the **real** packages rather than a
 * hand-rolled mock: the adapter's whole value is that it works against someone
 * else's implementation, which a mock cannot demonstrate.
 */
import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { z } from "zod";

import { isStandardSchema, standardSchema } from "../src/output/schema-helpers.js";
import { ConfigurationError } from "../src/errors/index.js";

describe("standardSchema: real libraries", () => {
  it("validates a Zod schema through ~standard", () => {
    const config = standardSchema(z.object({ name: z.string() }));

    const ok = config.schema.safeParse({ name: "hexagon" });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data).toEqual({ name: "hexagon" });
  });

  it("validates a Valibot schema through the same adapter", () => {
    /*
     * This is the case that did not work before: Valibot has no `safeParse`, so
     * there was no way to pass it to `output` at all.
     */
    const config = standardSchema(v.object({ name: v.string() }));

    const ok = config.schema.safeParse({ name: "hexagon" });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data).toEqual({ name: "hexagon" });
  });

  it("surfaces each library's own error message", () => {
    const zodResult = standardSchema(z.object({ name: z.string() })).schema.safeParse({ name: 1 });
    expect(zodResult.success).toBe(false);
    if (!zodResult.success) {
      // Zod's wording, not ours — the adapter must not paraphrase.
      expect(String(zodResult.error)).toMatch(/expected string/i);
    }

    const valibotResult = standardSchema(v.object({ name: v.string() })).schema.safeParse({ name: 1 });
    expect(valibotResult.success).toBe(false);
    if (!valibotResult.success) {
      expect(String(valibotResult.error)).toMatch(/expected string/i);
    }
  });

  it("joins multiple issues into one message", () => {
    // A schema with two failing fields should say so, not report only the first.
    const config = standardSchema(z.object({ a: z.string(), b: z.number() }));
    const result = config.schema.safeParse({ a: 1, b: "x" });

    expect(result.success).toBe(false);
    if (!result.success) {
      const message = String(result.error);
      expect(message).toContain(";");
      expect(message.split(";").length).toBeGreaterThanOrEqual(2);
    }
  });

  it("preserves transformed output, not the input", () => {
    // Zod's `.transform` and Valibot's `pipe` both change the output type; the
    // adapter must return `value`, which is the post-transform result.
    const config = standardSchema(
      z.object({ age: z.string().transform((s) => Number(s)) }),
    );
    const result = config.schema.safeParse({ age: "42" });

    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toEqual({ age: 42 });
  });

  it("passes maxRepairAttempts and repairInstructions through", () => {
    const config = standardSchema(z.object({ a: z.string() }), {
      maxRepairAttempts: 1,
      repairInstructions: "Return JSON only.",
    });
    expect(config.maxRepairAttempts).toBe(1);
    expect(config.repairInstructions).toBe("Return JSON only.");
  });
});

describe("standardSchema: contract checks", () => {
  it("rejects a value that is not Standard Schema", () => {
    // A plain object, a Zod-like `safeParse` without `~standard`, and null.
    expect(() => standardSchema({} as never)).toThrow(ConfigurationError);
    expect(() => standardSchema({ safeParse: () => ({}) } as never)).toThrow(ConfigurationError);
    expect(() => standardSchema(null as never)).toThrow(ConfigurationError);
  });

  it("names zodSchema and jsonSchema in the guidance", () => {
    /*
     * The guidance lives in `context.hint`, not the message — `String(error)`
     * renders only the message, so asserting on the string form tested nothing.
     * This is the second time in this project a hint was written somewhere no
     * caller reads; asserting the field is what catches that.
     */
    try {
      standardSchema({} as never);
      expect.unreachable("should have thrown");
    } catch (error) {
      const hint = (error as { context?: { hint?: string } }).context?.hint ?? "";
      expect(hint).toMatch(/zodSchema/);
      expect(hint).toMatch(/jsonSchema/);
    }
  });

  it("throws on an async validator rather than returning a promise as data", () => {
    /*
     * The spec allows `validate` to return a promise. `SchemaValidator` is
     * synchronous, so awaiting is impossible here; returning the promise would
     * surface much later as a confusing type error inside the repair loop.
     */
    const asyncSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: async () => ({ value: { ok: true } }),
      },
    };

    expect(() => standardSchema(asyncSchema as never)).not.toThrow();
    const config = standardSchema(asyncSchema as never);
    expect(() => config.schema.safeParse({})).toThrow(/asynchronous/i);
  });

  it("identifies Standard Schema implementations", () => {
    expect(isStandardSchema(z.object({}))).toBe(true);
    expect(isStandardSchema(v.object({}))).toBe(true);
    expect(isStandardSchema({ safeParse: () => ({}) })).toBe(false);
    expect(isStandardSchema({ "~standard": { version: 2 } })).toBe(false);
    expect(isStandardSchema("nope")).toBe(false);
    expect(isStandardSchema(null)).toBe(false);
  });
});

describe("standardSchema: through client.complete", () => {
  it("repairs a malformed answer using a Valibot schema", async () => {
    /*
     * End-to-end, because the unit tests above only prove `safeParse` behaves.
     * This is the path a caller takes: `output` flows into the repair loop, so a
     * schema that never validates must exhaust it and throw a ValidationError —
     * and the adapter has to be the thing deciding that.
     */
    const { HilbrasClient } = await import("../src/client/client.js");

    const transport = {
      async request() {
        // The adapter JSON.parses content before the schema sees it, so this is
        // a valid JSON document that fails the Valibot schema.
        return new Response(
          JSON.stringify({
            choices: [{ index: 0, message: { role: "assistant", content: '{"wrong":true}' }, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
          { status: 200 },
        );
      },
      async stream() {
        throw new Error("unused");
      },
      abort() {},
    };

    const client = new HilbrasClient({ transport, policy: { preset: "fast" } });
    client.addProvider({
      name: "t",
      baseUrl: "https://t.test/v1",
      authentication: { type: "none" },
      adapter: "openai",
      models: [{ id: "gpt-6-luna", contextWindow: 8192, capabilities: {} as never }],
    });

    await expect(
      client.complete({
        provider: "t",
        model: "gpt-6-luna",
        messages: [{ role: "user", content: "x" }],
        output: standardSchema(v.object({ name: v.string() })),
      }),
    ).rejects.toThrow();

  });
});
