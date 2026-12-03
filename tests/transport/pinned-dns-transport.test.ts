/**
 * @hilbras/sdk — tests/transport/pinned-dns-transport.test.ts
 *
 * v4.0.1: the DNS guard must be enforced at connection time (not only as a
 * preflight), so a hostname that rebinds to a private address between the
 * check and the socket is rejected before any connection is made.
 */

import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PinnedDnsTransport, firstBlockedAddress } from "../../src/transport/pinned-dns-transport.js";

let server: Server;
let port: number;

beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("PinnedDnsTransport (connect-time DNS SSRF guard)", () => {
  it("allows only public-resolution addresses", () => {
    expect(firstBlockedAddress("example.com", [{ address: "93.184.216.34", family: 4 }])).toBeUndefined();
    expect(firstBlockedAddress("example.com", [{ address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 }])).toBeUndefined();
  });

  it("rejects at connect time when the resolver returns a private address", async () => {
    const onBlocked = vi.fn();
    vi.doMock("node:dns", () => ({
      lookup: (_host: string, _opts: unknown, cb: (e: Error | null, r: Array<{ address: string; family: number }>) => void) =>
        cb(null, [{ address: "169.254.169.254", family: 4 }]),
    }));
    const transport = new PinnedDnsTransport({ onBlocked });
    await expect(transport.request(`http://localhost:${port}/`, { method: "GET" })).rejects.toThrow(
      /DNS SSRF guard blocked/,
    );
    expect(onBlocked).toHaveBeenCalledWith("localhost", "169.254.169.254");
    vi.doUnmock("node:dns");
  });

  it("rejects NAT64-mapped metadata addresses at connect time", async () => {
    vi.doMock("node:dns", () => ({
      lookup: (_host: string, _opts: unknown, cb: (e: Error | null, r: Array<{ address: string; family: number }>) => void) =>
        cb(null, [{ address: "64:ff9b::a9fe:a9fe", family: 6 }]),
    }));
    const transport = new PinnedDnsTransport();
    await expect(transport.request(`http://localhost:${port}/`, { method: "GET" })).rejects.toThrow(
      /DNS SSRF guard blocked/,
    );
    vi.doUnmock("node:dns");
  });
});
