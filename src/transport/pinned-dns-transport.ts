/**
 * @hilbras/sdk — DNS-pinned HTTP transport (v4.0.1 follow-up)
 *
 * `validateResolvedHostname()` is a preflight: a hostile DNS server can still
 * return a public address during validation and a private one on the socket
 * opened milliseconds later (DNS rebinding). PinnedDnsTransport closes that
 * window by validating the address at connection time, using Node's `lookup`
 * option on http/https requests. The callback runs for each new socket, so a
 * rebinding answer is rejected before a connection is established.
 *
 * The transport is Node-only and opt-in. Node builtins are loaded with dynamic
 * imports so importing the SDK in a browser bundle stays clean. It implements
 * the same Transport contract as FetchTransport and returns a WHATWG Response
 * with a stream body, so adapters need no changes.
 */

import type { Transport, TransportRequestInit } from "./transport.js";
import { validateResolvedAddress } from "../security/url-guard.js";

type LookupFn = (
  hostname: string,
  options: { all: true },
  callback: (error: Error | null, records: Array<{ address: string; family: number }>) => void,
) => void;

export interface PinnedDnsTransportOptions {
  /** Called when a resolved address is rejected (for logging/metrics). */
  onBlocked?: (hostname: string, address: string) => void;
}

/**
 * Find the first resolved address rejected by the SSRF guard, if any.
 * Exported for direct testing without opening a socket.
 */
export function firstBlockedAddress(
  hostname: string,
  records: Array<{ address: string; family: number }>,
): { address: string; family: number } | undefined {
  return records.find((record) => !validateResolvedAddress(record.address).ok);
}

/** Perform a request whose DNS resolution is validated at connect time. */
export class PinnedDnsTransport implements Transport {
  private readonly _onBlocked: ((hostname: string, address: string) => void) | undefined;

  constructor(options: PinnedDnsTransportOptions = {}) {
    this._onBlocked = options.onBlocked;
  }

  async request(url: string, init: TransportRequestInit): Promise<Response> {
    const [{ default: http }, { default: https }, dns] = await Promise.all([
      import("node:http"),
      import("node:https"),
      import("node:dns"),
    ]);
    const { URL: NodeURL } = await import("node:url");

    const target = new NodeURL(url);
    if (target.protocol !== "http:" && target.protocol !== "https:") {
      throw new Error(`PinnedDnsTransport supports only http(s), got ${target.protocol}`);
    }
    const client = target.protocol === "https:" ? https : http;

    // Node's HTTP client calls this callback with `options.all` set when
    // `autoSelectFamily` is on (the default since Node 20). In that case it
    // expects an array of records; otherwise a single (address, family) pair.
    type LookupCallback = (
      error: Error | null,
      addressOrRecords: string | Array<{ address: string; family: number }>,
      family?: number,
    ) => void;
    const lookup = (hostname: string, options: unknown, callback: LookupCallback): void => {
      (dns.lookup as LookupFn)(hostname, { all: true }, (error, records) => {
        if (error || !records || records.length === 0) {
          callback(error ?? new Error(`No DNS records for ${hostname}`), [], 0);
          return;
        }
        const blocked = firstBlockedAddress(hostname, records);
        if (blocked) {
          this._onBlocked?.(hostname, blocked.address);
          callback(new Error(`DNS SSRF guard blocked ${hostname} -> ${blocked.address}`), [], 0);
          return;
        }
        const wantsAll = Boolean((options as { all?: boolean } | undefined)?.all);
        if (wantsAll) callback(null, records, 0);
        else callback(null, records[0].address, records[0].family);
      });
    };

    return new Promise<Response>((resolve, reject) => {
      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries(init.headers ?? {})) {
        if (value !== undefined) headers[key] = value;
      }
      if (typeof init.body === "string" && headers["content-length"] === undefined) {
        headers["content-length"] = String(Buffer.byteLength(init.body));
      }

      const req = client.request(
        target,
        { method: init.method, headers, lookup: lookup as never },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("error", reject);
          res.on("end", () => {
            const body = Buffer.concat(chunks);
            resolve(
              new Response(new Uint8Array(body), {
                status: res.statusCode ?? 200,
                statusText: res.statusMessage ?? "",
                headers: Object.fromEntries(
                  Object.entries(res.headers).filter(([, value]) => typeof value === "string") as [string, string][],
                ),
              }),
            );
          });
        },
      );
      req.on("error", reject);
      if (init.signal) {
        if (init.signal.aborted) req.destroy(init.signal.reason);
        else {
          const signal = init.signal;
          signal.addEventListener("abort", () => req.destroy(signal.reason), { once: true });
        }
      }
      if (init.body !== undefined) req.write(init.body);
      req.end();
    });
  }

  async stream(url: string, init: TransportRequestInit): Promise<ReadableStream<Uint8Array>> {
    const response = await this.request(url, init);
    if (!response.body) throw new Error(`Response body is null for ${url}`);
    return response.body;
  }

  abort(): void {
    // Requests are short-lived; no shared controllers to abort.
  }
}
