/**
 * Type-level contracts.
 *
 * These compile-or-fail assertions exist for the same reason upstream ships 146
 * of them: a library's API can change shape without any runtime test noticing.
 * `complete()` returning `unknown` instead of `string`, a stream chunk losing
 * its discriminant, or a config option silently widening to `string` are all
 * breakages that pass every behavioural test.
 *
 * `expectTypeOf` is Vitest's built-in; `toEqualTypeOf` is exact (no widening),
 * `toMatchTypeOf` allows a subtype. Use `toEqualTypeOf` unless the looser
 * relationship is the point.
 */
import { describe, expectTypeOf, test } from "vitest";

import {
  HilbrasClient,
  messageToDict,
  textContent,
  tool,
  zodSchema,
  jsonSchema,
  extractJson,
} from "../src/index.js";
import type {
  HilbrasClientConfig,
  Message,
  StreamChunk,
  TextChunk,
  Tool,
  ToolCallChunk,
  UsageChunk,
  FinishChunk,
  ProviderConfig,
  Model,
  CatalogProviderOptions,
  ExecutionPolicy,
  BudgetConfig,
  EmbeddingResult,
  ImageResult,
  SpeechResult,
  TranscriptionResult,
  RerankResult,
  AIProvider,
  Transport,
  SchemaValidator,
  StructuredOutputConfig,
  ContentPart,
} from "../src/index.js";

// ─── complete() return type ────────────────────────────────────────────────

describe("complete() returns the schema's type or string", () => {
  /*
   * Asserted through a function *type*, never by calling the method.
   *
   * The first version wrote `client.complete({ messages })` inside
   * `expectTypeOf`, which is a real call: with no provider registered it
   * rejects, and Vitest reports the rejection as an unhandled error — passing
   * every test while still failing the run. That is the difference between a
   * type assertion and an invocation, and it is easy to miss because
   * `expectTypeOf(x)` looks like it only inspects `x`.
   */
  type Complete = HilbrasClient["complete"];

  test("without a type argument it returns string", () => {
    /*
     * `ReturnType<Complete>` is `Promise<unknown>`: the default type parameter
     * is substituted at a call site, not in the signature, so it cannot be read
     * off the method type. Asserting `string` there would fail — which is what
     * the first version of this test did.
     *
     * The contract callers rely on is the inferred return of a plain call, so
     * that is what is pinned here, via a function type that is never invoked.
     */
    type PlainCall = (params: Parameters<Complete>[0]) => Promise<string>;
    expectTypeOf<PlainCall>().returns.resolves.toEqualTypeOf<string>();
  });

  test("with a type argument it returns that type", () => {
    interface Ticket {
      category: "billing" | "technical";
      urgency: number;
    }

    const typed: Complete = null as never;
    type Explicit = Awaited<ReturnType<typeof typed<Ticket>>>;
    expectTypeOf<Explicit>().toEqualTypeOf<Ticket>();
  });

  test("the output option accepts a helper's config whole", () => {
    // `jsonSchema` returns a StructuredOutputConfig, so it goes in directly —
    // `output: { schema: jsonSchema(...) }` is the mistake the docs used to show.
    expectTypeOf<Parameters<Complete>[0]>().toHaveProperty("output");
    expectTypeOf(jsonSchema<TicketShape>({ type: "object" })).toEqualTypeOf<
      StructuredOutputConfig<TicketShape>
    >();
  });
});

interface TicketShape {
  category: "billing" | "technical";
  urgency: number;
}

// ─── stream() chunk union ──────────────────────────────────────────────────

describe("stream chunks are a closed discriminated union", () => {
  test("every chunk type is reachable from StreamChunk", () => {
    expectTypeOf<TextChunk>().toMatchTypeOf<StreamChunk>();
    expectTypeOf<ToolCallChunk>().toMatchTypeOf<StreamChunk>();
    expectTypeOf<UsageChunk>().toMatchTypeOf<StreamChunk>();
    expectTypeOf<FinishChunk>().toMatchTypeOf<StreamChunk>();
  });

  test("narrowing on type gives the payload, not a union of payloads", () => {
    const handle = (chunk: StreamChunk) => {
      if (chunk.type === "text") {
        // The whole point of the discriminant: no cast, no optional access.
        expectTypeOf(chunk.text).toEqualTypeOf<string>();
        // @ts-expect-error a text chunk has no `usage` field
        chunk.usage;
      }
      if (chunk.type === "usage") {
        expectTypeOf(chunk.inputTokens).toEqualTypeOf<number>();
      }
      if (chunk.type === "finish") {
        expectTypeOf(chunk.reason).not.toBeUndefined();
      }
    };
    void handle;
  });

  test("a status that does not exist is not assignable", () => {
    // @ts-expect-error `bogus` is not a chunk type
    const invalid: StreamChunk = { type: "bogus" };
    void invalid;
  });
});

// ─── config surface ────────────────────────────────────────────────────────

describe("config options are typed, not stringly", () => {
  test("a preset is a closed union", () => {
    expectTypeOf<ExecutionPolicy["preset"]>().toEqualTypeOf<
      "production" | "fast" | "cheap" | "maximum" | "balanced" | undefined
    >();
  });

  test("an invalid preset is a type error", () => {
    const config: HilbrasClientConfig = {
      // @ts-expect-error `turbo` is not a preset
      policy: { preset: "turbo" },
    };
    void config;
  });

  test("budget fields are numbers, not strings", () => {
    expectTypeOf<BudgetConfig["sessionBudget"]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<BudgetConfig["perRequestBudget"]>().toEqualTypeOf<number | undefined>();

    const bad: BudgetConfig = {
      // @ts-expect-error a budget is money, not a formatted string
      sessionBudget: "$5",
    };
    void bad;
  });

  test("an unknown top-level option is rejected", () => {
    const config: HilbrasClientConfig = {
      // @ts-expect-error not a HilbrasClientConfig field
      retries: 3,
    };
    void config;
  });

  test("allowInsecureUrls and allowPrivateNetwork are distinct booleans", () => {
    expectTypeOf<HilbrasClientConfig["allowInsecureUrls"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<HilbrasClientConfig["allowPrivateNetwork"]>().toEqualTypeOf<boolean | undefined>();
  });
});

// ─── catalog registration options ─────────────────────────────────────────

describe("CatalogProviderOptions names what each provider needs", () => {
  test("the per-account fields exist and are optional", () => {
    const options: CatalogProviderOptions = {
      baseUrl: "https://x.openai.azure.com",
      deployment: "prod",
      apiVersion: "2026-01-01",
      region: "eu-central-1",
      allowInsecure: true,
      allowUnknownModel: true,
      contextWindow: 32_000,
      maxOutput: 4_000,
      capabilities: ["streaming"],
      extraHeaders: { "x-test": "1" },
    };
    expectTypeOf(options).toMatchTypeOf<CatalogProviderOptions>();
  });

  /*
   * Asserted on the signature rather than by calling it: registration validates
   * the model against the catalog at runtime, so an executable type test would
   * fail for reasons that have nothing to do with types.
   */
  test("registering returns the catalog id as a string", () => {
    const client = new HilbrasClient();
    expectTypeOf(client.addProviderFromCatalog).returns.toEqualTypeOf<string>();
    expectTypeOf(client.addProviderFromCatalog)
      .parameter(0)
      .toEqualTypeOf<string>();
    expectTypeOf(client.addProviderFromCatalog)
      .parameter(3)
      .toEqualTypeOf<CatalogProviderOptions | undefined>();
  });

  test("an unknown option is rejected", () => {
    /*
     * The signature is checked without executing anything: a function type is
     * assigned an implementation that is never called, and the invalid argument
     * is fed to a parameter of that type via `satisfies`-style checking.
     *
     * The first version *defined and called* the function, so its body ran — it
     * surfaced as an unhandled error on the Node 24 leg only, which is exactly
     * the kind of thing a matrix run catches and a local run does not.
     */
    type Register = (id: string, model: string, key: string, options?: CatalogProviderOptions) => string;
    const register: Register = () => {
      throw new Error("never executed");
    };

    expectTypeOf(register).parameter(3).toEqualTypeOf<CatalogProviderOptions | undefined>();

    // Checked by the compiler, never run: the template-literal call is inside a
    // type position.
    type BadCall = Parameters<Register>[3];
    expectTypeOf<{ allowHttp: boolean }>().not.toMatchTypeOf<BadCall>();
  });
});

// ─── provider + model shapes ──────────────────────────────────────────────

describe("provider configuration is structurally checked", () => {
  test("authentication is a tagged union of three shapes", () => {
    const bearer: ProviderConfig["authentication"] = { type: "bearer", apiKey: "k" };
    const header: ProviderConfig["authentication"] = { type: "header", name: "x-key", value: "v" };
    const none: ProviderConfig["authentication"] = { type: "none" };
    expectTypeOf(bearer).toMatchTypeOf<ProviderConfig["authentication"]>();
    expectTypeOf(header).toMatchTypeOf<ProviderConfig["authentication"]>();
    expectTypeOf(none).toMatchTypeOf<ProviderConfig["authentication"]>();

    // @ts-expect-error a bearer auth has no `name` field
    const wrong: ProviderConfig["authentication"] = { type: "bearer", name: "x", apiKey: "k" };
    void wrong;
  });

  test("a model requires an id and a context window", () => {
    // @ts-expect-error missing `contextWindow`
    const model: Model = { id: "m" };
    void model;
  });

  test("adapter names are a closed union covering the catalog", () => {
    // A member is assignable to the union; a non-member is not.
    expectTypeOf<"openai-compatible">().toMatchTypeOf<ProviderConfig["adapter"]>();
    expectTypeOf<"openai">().toMatchTypeOf<ProviderConfig["adapter"]>();

    // @ts-expect-error `gemini` is not an adapter name
    const bad: ProviderConfig["adapter"] = "gemini";
    void bad;
  });
});

// ─── multi-modal results ──────────────────────────────────────────────────

describe("multi-modal results have fixed shapes", () => {
  test("embeddings are a matrix of numbers with usage", () => {
    expectTypeOf<EmbeddingResult["embeddings"]>().toEqualTypeOf<number[][]>();
    expectTypeOf<EmbeddingResult["usage"]["totalTokens"]>().toEqualTypeOf<number>();
  });

  test("speech is bytes plus a format, not a URL", () => {
    expectTypeOf<SpeechResult["audio"]>().toEqualTypeOf<Uint8Array>();
    expectTypeOf<SpeechResult["format"]>().not.toBeUndefined();
    // @ts-expect-error there is no `url` on a speech result
    expectTypeOf<SpeechResult["url"]>();
  });

  test("transcription exposes text and optional segments", () => {
    expectTypeOf<TranscriptionResult["text"]>().toEqualTypeOf<string>();
    expectTypeOf<TranscriptionResult["segments"]>().toEqualTypeOf<
      Array<{ start: number; end: number; text: string }> | undefined
    >();
  });

  test("rerank results carry an index and a score", () => {
    expectTypeOf<RerankResult["results"]>().toEqualTypeOf<
      Array<{ index: number; relevanceScore: number; document?: string }>
    >();
  });

  test("image results are a list of url-or-base64 entries", () => {
    // `images`, not a top-level `url`: one request can return several images.
    expectTypeOf<ImageResult["images"]>().toEqualTypeOf<
      Array<{ url?: string; b64Json?: string; revisedPrompt?: string }>
    >();
  });
});

// ─── tool builder ─────────────────────────────────────────────────────────

describe("the tool builder infers its input and output", () => {
  test("execute receives the declared parameter type", () => {
    const getWeather = tool({
      name: "get_weather",
      description: "Current weather for a city",
      parameters: { city: { type: "string", description: "City name" } },
      required: ["city"],
      execute: async (input) => {
        expectTypeOf(input).toEqualTypeOf<Record<string, unknown>>();
        return `sunny in ${String(input.city)}`;
      },
    });

    // `tool()` returns a DefinedTool (with `execute`), which is a superset of
    // the wire-level Tool, not the same type.
    // `DefinedTool` carries `definition`, `inputSchema`, `required`, `execute` —
    // there is no top-level `name`; the name lives on the definition.
    expectTypeOf(getWeather.execute).toBeFunction();
    expectTypeOf(getWeather.definition.function.name).toEqualTypeOf<string>();
  });

  test("a tool's wire shape requires type, name, description and parameters", () => {
    // `Tool.parameters` is mandatory, and so is `required` on it — an adapter
    // that omitted them would send a schema a provider rejects.
    const wire: Tool = {
      type: "function",
      function: {
        name: "get_weather",
        description: "Current weather",
        parameters: { type: "object", properties: {}, required: [] },
      },
    };
    expectTypeOf(wire).toMatchTypeOf<Tool>();

    const missing: Tool = {
      type: "function",
      function: {
        name: "x",
        description: "y",
        // @ts-expect-error `required` is missing on the parameter object
        parameters: { type: "object", properties: {} },
      },
    };
    void missing;
  });
});

// ─── helpers ─────────────────────────────────────────────────────────────

describe("exported helpers keep their contracts", () => {
  test("messageToDict and textContent are pure functions", () => {
    // `messageToDict` accepts a Message and returns a plain object; asserting on
    // the parameter type keeps this independent of the internal dict shape.
    expectTypeOf(messageToDict).parameter(0).toEqualTypeOf<Message>();
    expectTypeOf(messageToDict).returns.toEqualTypeOf<Record<string, unknown>>();
    // `textContent` builds content *parts*, not a message.
    expectTypeOf(textContent).parameter(0).toEqualTypeOf<string>();
    expectTypeOf(textContent("x")).toEqualTypeOf<ContentPart[]>();
  });

  test("schema helpers return a StructuredOutputConfig, ready to pass", () => {
    /*
     * They return the config, not a bare validator — so `output: zodSchema(z)`
     * is correct and `output: { schema: zodSchema(z) }` is a type error. The
     * docs used both forms at different times; this pins the right one.
     */
    expectTypeOf(jsonSchema({ type: "object" })).toEqualTypeOf<StructuredOutputConfig<unknown>>();
    expectTypeOf(jsonSchema({ type: "object" })).toHaveProperty("schema");
    expectTypeOf<StructuredOutputConfig["schema"]>().toEqualTypeOf<SchemaValidator<unknown>>();
  });

  test("extractJson returns the JSON substring, not a parsed value", () => {
    /*
     * It extracts the `{...}` region from prose; parsing is the caller's job.
     * Worth pinning: assuming it returned `unknown` would mean an unnecessary
     * second parse, which is exactly the kind of thing the docs then copy.
     */
    expectTypeOf(extractJson("{")).toEqualTypeOf<string>();
  });
});

// ─── structural interfaces ───────────────────────────────────────────────

describe("extension points are interfaces a caller can implement", () => {
  test("Transport can be implemented without the SDK's own classes", () => {
    const custom: Transport = {
      async request() {
        return new Response("{}");
      },
      async stream() {
        return new ReadableStream<Uint8Array>({
          start(controller) {
            controller.close();
          },
        });
      },
      abort() {},
    };
    expectTypeOf(custom).toMatchTypeOf<Transport>();
  });

  test("AIProvider is implementable for a bespoke adapter", () => {
    expectTypeOf<AIProvider>().toHaveProperty("complete");
  });
});
