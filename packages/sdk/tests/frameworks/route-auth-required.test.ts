/**
 * Regression tests for audit leads N-4/N-7: route-helper factories must not
 * produce an unauthenticated operator-funded endpoint by default.
 */
import { describe, expect, it, vi } from "vitest";
import { createChatHandler, createCompletionHandler } from "../../src/frameworks/nextjs/route-handlers.js";
import {
  createStreamCompletionHandler,
  createStreamHandler,
} from "../../src/frameworks/nextjs/api/stream.js";

const base = { provider: "openai", model: "gpt-4o" };

describe("route factories require an authorization decision", () => {
  it("throws at factory time when no hook or opt-in is supplied", () => {
    expect(() => createChatHandler(base)).toThrow(/authentication hook/);
    expect(() => createCompletionHandler(base)).toThrow(/authentication hook/);
    expect(() => createStreamHandler(base)).toThrow(/authentication hook/);
    expect(() => createStreamCompletionHandler(base)).toThrow(/authentication hook/);
  });

  it("accepts an explicit allowUnauthenticated opt-in", () => {
    const handler = createChatHandler({ ...base, allowUnauthenticated: true });
    expect(handler.POST).toBeTypeOf("function");
    handler.dispose();
  });
});

function request(body: unknown) {
  return {
    json: async () => body,
    signal: undefined,
  };
}

describe("stream helper request-aware authorization", () => {
  it("passes the request and messages to authorize", async () => {
    const authorize = vi.fn();
    const client = {
      stream: async function* () {
        yield { type: "text", text: "ok" };
        yield { type: "finish", reason: "stop" };
      },
    };
    const handler = createStreamHandler({
      ...base,
      client: client as never,
      authorize,
    });

    const req = request({ messages: [{ role: "user", content: "hi" }] });
    const res = await handler.POST(req as never);
    expect(res.status).toBe(200);
    expect(authorize).toHaveBeenCalledWith(req, [{ role: "user", content: "hi" }]);
  });

  it("does not call the provider when authorize throws", async () => {
    const stream = vi.fn();
    const client = { stream };
    const handler = createStreamHandler({
      ...base,
      client: client as never,
      authorize: () => {
        throw new Error("Unauthorized");
      },
    });

    const req = request({ messages: [{ role: "user", content: "hi" }] });
    const res = await handler.POST(req as never);
    expect(res.status).toBe(400);
    expect(stream).not.toHaveBeenCalled();
  });

  it("bounds the messages array", async () => {
    const client = {
      stream: async function* () {
        yield { type: "text", text: "ok" };
      },
    };
    const handler = createStreamHandler({
      ...base,
      client: client as never,
      allowUnauthenticated: true,
    });
    const messages = Array.from({ length: 201 }, () => ({ role: "user", content: "hi" }));
    const res = await handler.POST(request({ messages }) as never);
    expect(res.status).toBe(400);
  });

  it("authorizes the completion variant with the prompt", async () => {
    const authorize = vi.fn();
    const client = {
      stream: async function* () {
        yield { type: "text", text: "ok" };
      },
    };
    const handler = createStreamCompletionHandler({
      ...base,
      client: client as never,
      authorize,
    });
    const req = request({ prompt: "hi" });
    const res = await handler.POST(req as never);
    expect(res.status).toBe(200);
    expect(authorize).toHaveBeenCalledWith(req, "hi");
  });
});
