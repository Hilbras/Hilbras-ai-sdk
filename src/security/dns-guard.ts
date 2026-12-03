/**
 * @hilbras/sdk — opt-in DNS-resolution SSRF guard (v4.0.0)
 *
 * `validateBaseUrl()` checks the URL string. A hostname can still resolve to
 * a private/link-local address at request time (DNS rebinding). This module
 * adds an opt-in preflight: resolve the hostname and validate every returned
 * address with `validateResolvedAddress()` before registering the provider.
 *
 * The `node:dns` import is dynamic so that importing this module in a browser
 * or edge bundle does not pull in a Node builtin. It is only loaded when the
 * caller actually opts into the strict check.
 */

import { validateResolvedAddress } from "./url-guard.js";
import type { UrlGuardOptions } from "./url-guard.js";

export interface DnsValidationResult {
  ok: boolean;
  addresses: string[];
  blocked?: string[];
  reason?: string;
}

/**
 * Resolve `hostname` and reject if ANY resolved address is disallowed.
 *
 * Checking every answer (not just the first) prevents an attacker from
 * publishing one public A record and one private AAAA record and hoping the
 * runtime picks the safe one.
 */
export async function validateResolvedHostname(
  hostname: string,
  _options: UrlGuardOptions = {},
): Promise<DnsValidationResult> {
  let lookup: (host: string, opts: { all: true }) => Promise<Array<{ address: string; family: number }>>;
  try {
    // Dynamic import keeps the Node builtin out of browser bundles.
    const dns = await import("node:dns/promises");
    lookup = dns.lookup as typeof lookup;
  } catch {
    return {
      ok: false,
      addresses: [],
      reason: "DNS resolution is not available in this runtime",
    };
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookup(hostname, { all: true });
  } catch (error) {
    return {
      ok: false,
      addresses: [],
      reason: `DNS resolution failed for '${hostname}': ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const addresses = records.map((record) => record.address);
  const blocked: string[] = [];
  for (const address of addresses) {
    const result = validateResolvedAddress(address);
    if (!result.ok) blocked.push(address);
  }

  if (blocked.length > 0) {
    return {
      ok: false,
      addresses,
      blocked,
      reason: `Hostname '${hostname}' resolves to a disallowed address: ${blocked.join(", ")}`,
    };
  }
  return { ok: true, addresses };
}
