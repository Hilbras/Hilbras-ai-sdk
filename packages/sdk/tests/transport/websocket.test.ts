/**
 * @hilbras/sdk — tests/transport/websocket.test.ts
 *
 * Coverage for the public WebSocketTransport export (F-02): request/response
 * correlation, streaming, error propagation, abort and missing-WebSocket
 * handling. Uses a deterministic fake WebSocket; no network or `ws` dep.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocketTransport } from "../../src/transport/websocket.js";

type Listener = (event: { data?: string | ArrayBuffer; message?: string }) => void;

class FakeWebSocket {
  static OPEN = 1;
  readyState = FakeWebSocket.OPEN;
  binaryType = "blob";
  onmessage: Listener | null = null;
  onerror: Listener | null = null;
  sent: string[] = [];
  static instances: FakeWebSocket[] = [];

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(payload: string): void {
    this.sent.push(payload);
  }

  close(): void {
    this.readyState = 3;
  }

  /** Simulate a server reply to the last request. */
  reply(body: Record<string, unknown>): void {
    const last = JSON.parse(this.sent[this.sent.length - 1]);
    this.onmessage?.({ data: JSON.stringify({ id: last.id, status: 200, body: JSON.stringify(body) }) });
  }

  fail(message: string): void {
    this.onerror?.({ message });
  }
}

describe("WebSocketTransport (F-02)", () => {
  const OriginalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    globalThis.WebSocket = OriginalWebSocket;
  });

  it("correlates a request with its response", async () => {
    const transport = new WebSocketTransport("wss://example.test/ws");
    const promise = transport.request("https://example.test/v1/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const ws = FakeWebSocket.instances[0];
    expect(ws.url).toBe("wss://example.test/ws");
    const frame = JSON.parse(ws.sent[0]);
    expect(frame.method).toBe("POST");
    expect(frame.id).toMatch(/^req_\d+$/);

    ws.reply({ ok: true });
    const response = await promise;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("streams the response body", async () => {
    const transport = new WebSocketTransport("wss://example.test/ws");
    const promise = transport.stream("https://example.test/v1/stream", { method: "GET" });
    FakeWebSocket.instances[0].reply({ chunk: "data" });
    const stream = await promise;
    const reader = stream.getReader();
    const { value, done } = await reader.read();
    expect(new TextDecoder().decode(value)).toContain("chunk");
    expect(done).toBe(false);
  });

  it("rejects pending requests on error and on abort", async () => {
    const transport = new WebSocketTransport("wss://example.test/ws");
    const first = transport.request("https://example.test/a", { method: "GET" });
    FakeWebSocket.instances[0].fail("boom");
    await expect(first).rejects.toThrow(/WebSocket error: boom/);

    const second = transport.request("https://example.test/b", { method: "GET" });
    transport.abort();
    await expect(second).rejects.toThrow(/Transport aborted/);
  });

  it("throws a helpful error when WebSocket is unavailable", async () => {
    vi.stubGlobal("WebSocket", undefined);
    const transport = new WebSocketTransport("wss://example.test/ws");
    await expect(transport.request("https://example.test", { method: "GET" })).rejects.toThrow(
      /WebSocket is not available/,
    );
  });
});
