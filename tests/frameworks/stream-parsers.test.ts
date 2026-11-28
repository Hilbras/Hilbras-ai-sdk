/**
 * @hilbras/sdk — tests/frameworks/stream-parsers.test.ts
 *
 * Coverage for the pure UIProtocol stream parsers shared by the React, Vue,
 * Solid and Qwik bindings (F-04, framework coverage floor). No framework
 * runtime is needed to exercise these generators.
 */

import { describe, expect, it } from "vitest";
import { parseUIStream as parseQwik } from "../../src/frameworks/qwik/stream-parser.js";
import { parseUIStream as parseSolid } from "../../src/frameworks/solid/stream-parser.js";
import { parseUIStream as parseReact } from "../../src/frameworks/react/stream-parser.js";
import { parseUIStream as parseVue } from "../../src/frameworks/vue/stream-parser.js";

const ENCODER = new TextEncoder();
function stream(...chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(ENCODER.encode(chunk));
      controller.close();
    },
  });
}

const parsers = [
  ["qwik", parseQwik],
  ["solid", parseSolid],
  ["react", parseReact],
  ["vue", parseVue],
] as const;

describe.each(parsers)("parseUIStream (%s)", (_name, parse) => {
  it("parses a complete data frame", async () => {
    const messages = [];
    for await (const message of parse(stream('data: {"type":"text","content":"hi"}\n\n'))) {
      messages.push(message);
    }
    expect(messages).toEqual([{ type: "text", content: "hi" }]);
  });

  it("handles chunk boundaries inside a frame and ignores malformed/[DONE] data", async () => {
    const messages = [];
    for await (const message of parse(
      stream('data: {"type":"tex', 't","content":"hi"}\n\ndata: not-json\n\ndata: [DONE]\n\n'),
    )) {
      messages.push(message);
    }
    expect(messages).toEqual([{ type: "text", content: "hi" }]);
  });

  it("returns nothing for an empty stream", async () => {
    const messages = [];
    for await (const message of parse(stream())) messages.push(message);
    expect(messages).toEqual([]);
  });
});
