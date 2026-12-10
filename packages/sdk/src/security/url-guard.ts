/**
 * @hilbras/sdk — baseUrl SSRF guard
 *
 * Validates a provider's `baseUrl` before any HTTP request is constructed.
 * Default policy: only `https://` is allowed. Localhost and loopback
 * (`http://localhost`, `http://127.0.0.1`, `http://[::1]`, `http://*.local`)
 * are always allowed when `allowInsecure: true`. Private network ranges
 * (`10.*`, `192.168.*`, `172.16-31.*`) require `allowPrivateNetwork: true`
 * on top of `allowInsecure`. Anything else is rejected.
 *
 * Hostname safety checks (loopback, link-local, private ranges) apply to
 * BOTH http: and https: URLs — an attacker cannot bypass the guard by
 * switching to https. Only the "http requires allowInsecure" rule is
 * https-exempt.
 *
 * Scope notes:
 * - Link-local range covers 169.254.0.0/16 (AWS, GCP, Azure, Alibaba metadata).
 * - IPv6 private ranges (fc00::/7, fe80::/10) are checked.
 * - Obfuscated IP literals (hex, octal, decimal) are normalized before checks.
 * - DNS-rebinding (hostname resolving to private IP at request time) is out
 *   of scope — it requires resolve-time checking, not string parsing.
 */

export interface UrlGuardOptions {
  /** Allow non-https URLs (for local development, Ollama, proxies). */
  allowInsecure?: boolean;
  /** On top of `allowInsecure`, allow private network ranges (RFC 1918). */
  allowPrivateNetwork?: boolean;
}

export type UrlGuardResult =
  | { ok: true }
  | { ok: false; reason: string };

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * Normalize an IP literal by decoding hex, octal, and decimal forms.
 * Returns the dotted-decimal (v4) or lowercase hex (v6) form, or null
 * if the input is not an IP literal.
 */
function normalizeIpLiteral(host: string): string | null {
  // IPv6 bracketed: [::1] → ::1
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }

  // Strip IPv6 scope ID (e.g., fe80::1%25eth0 → fe80::1).
  // %25 is the URL-encoded form of '%'.
  if (host.includes("%")) {
    host = host.split("%")[0];
  }

  // IPv6 hex — just lowercase it (no mixed notation expansion for simplicity)
  if (host.includes(":")) {
    // Basic validation: hex groups, colons, and an optional embedded IPv4 tail
    if (/^[0-9a-fA-F:.]+$/.test(host)) return host.toLowerCase();
    return null;
  }

  // IPv4 — check for hex, octal, or decimal obfuscation
  // Hex: 0x7f000001 or 7f000001
  const hexMatch = host.match(/^(?:0x)?([0-9a-fA-F]{1,8})$/);
  if (hexMatch && hexMatch[1].length >= 2) {
    const num = parseInt(hexMatch[1], 16);
    if (num <= 0xffffffff) {
      return `${(num >>> 24) & 0xff}.${(num >>> 16) & 0xff}.${(num >>> 8) & 0xff}.${num & 0xff}`;
    }
  }

  // Decimal: 2130706433 = 127.0.0.1
  if (/^\d{1,10}$/.test(host)) {
    const num = parseInt(host, 10);
    if (num <= 0xffffffff) {
      return `${(num >>> 24) & 0xff}.${(num >>> 16) & 0xff}.${(num >>> 8) & 0xff}.${num & 0xff}`;
    }
  }

  // Octal: 0177.0.0.1 or 017700000001 — each octet must contain only octal digits (0-7);
  // "08" and "09" are not valid octal and must not be misparsed as decimal.
  if (/^(?:0[0-7]{1,3}\.){3}0?[0-7]{1,3}$/.test(host)) {
    const parts = host.split(".");
    const decimal = parts.map((p) => parseInt(p, 8));
    if (decimal.every((p) => p >= 0 && p <= 255)) {
      return decimal.join(".");
    }
  }

  // Plain dotted decimal
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) {
    const parts = host.split(".").map(Number);
    if (parts.every((p) => p >= 0 && p <= 255)) return host;
  }

  return null;
}

/**
 * Check if an IPv4 address is in the link-local range 169.254.0.0/16.
 * Covers AWS, GCP, Azure, and Alibaba metadata endpoints.
 */
function isLinkLocalIPv4(normalized: string): boolean {
  const parts = normalized.split(".").map(Number);
  if (parts.length !== 4) return false;
  return parts[0] === 169 && parts[1] === 254;
}

/**
 * Check if an IPv4 address is in an RFC 1918 private range.
 * 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16
 */
function isPrivateIPv4(normalized: string): boolean {
  const parts = normalized.split(".").map(Number);
  if (parts.length !== 4) return false;
  if (parts[0] === 10) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  // IETF protocol assignments (RFC 6890). Includes Oracle Cloud IMDS at
  // 192.0.0.192 and Azure's 192.0.0.0/24 endpoints.
  if (parts[0] === 192 && parts[1] === 0 && parts[2] === 0) return true;
  // 6to4 relay anycast (RFC 3068, deprecated) 192.88.99.0/24.
  if (parts[0] === 192 && parts[1] === 88 && parts[2] === 99) return true;
  // Reserved 240.0.0.0/4; includes the limited broadcast 255.255.255.255.
  if (parts[0] >= 240) return true;
  return false;
}

/**
 * Check if an IPv4 address is in the CGNAT / shared address space (100.64.0.0/10).
 */
function isCgnatIPv4(normalized: string): boolean {
  const parts = normalized.split(".").map(Number);
  if (parts.length !== 4) return false;
  return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

/**
 * Check if an IPv4 address is in the benchmarking range (198.18.0.0/15).
 */
function isBenchmarkingIPv4(normalized: string): boolean {
  const parts = normalized.split(".").map(Number);
  if (parts.length !== 4) return false;
  return parts[0] === 198 && (parts[1] === 18 || parts[1] === 19);
}

/**
 * Check if an IPv4 address is in the multicast range (224.0.0.0/4).
 */
function isMulticastIPv4(normalized: string): boolean {
  const parts = normalized.split(".").map(Number);
  if (parts.length !== 4) return false;
  return parts[0] >= 224 && parts[0] <= 239;
}

/**
 * Check if an IPv4 address is 0.0.0.0 (unspecified).
 */
function isUnspecifiedIPv4(normalized: string): boolean {
  return normalized === "0.0.0.0";
}

/**
 * Expand an inet_aton-style abbreviated IPv4 tail inside an IPv6 literal.
 *
 * `::ffff:127.1` is a valid textual spelling of `::ffff:127.0.0.1`, but a
 * strict four-octet parser rejects it. Expanding the tail here closes that
 * bypass while leaving ordinary IPv6 input untouched.
 */
function expandAbbreviatedIPv4Tail(host: string): string {
  const colon = host.lastIndexOf(":");
  if (colon < 0) return host;
  const tail = host.slice(colon + 1);
  if (!tail.includes(".")) return host;

  const parts = tail.split(".");
  if (parts.length >= 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return host;
  const nums = parts.map(Number);
  if (nums.some((part) => part > 255)) return host;

  let value: number;
  if (parts.length === 1) value = nums[0];
  else if (parts.length === 2) value = (nums[0] << 24) | nums[1];
  else value = (nums[0] << 24) | (nums[1] << 16) | nums[2];

  const dotted = `${(value >>> 24) & 0xff}.${(value >>> 16) & 0xff}.${(value >>> 8) & 0xff}.${value & 0xff}`;
  return host.slice(0, colon + 1) + dotted;
}

/** Parse an IPv6 literal into eight 16-bit groups. */
function parseIPv6(value: string): number[] | null {
  let host = value.startsWith("[") && value.endsWith("]") ? value.slice(1, -1) : value;
  if (host.includes("%")) host = host.split("%")[0];
  if (!host.includes(":")) return null;
  host = expandAbbreviatedIPv4Tail(host);

  const doubleColon = host.indexOf("::");
  if (doubleColon !== host.lastIndexOf("::")) return null;

  const parsePart = (part: string): number[] | null => {
    if (part.includes(".")) {
      const octets = part.split(".");
      if (octets.length !== 4 || !octets.every((part) => /^\d{1,3}$/.test(part))) return null;
      const numbers = octets.map(Number);
      if (!numbers.every((part) => part >= 0 && part <= 255)) return null;
      return [(numbers[0] << 8) | numbers[1], (numbers[2] << 8) | numbers[3]];
    }
    if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
    return [parseInt(part, 16)];
  };

  const parseSide = (text: string): number[] | null => {
    if (!text) return [];
    const groups: number[] = [];
    for (const part of text.split(":")) {
      const parsed = parsePart(part);
      if (parsed === null) return null;
      groups.push(...parsed);
    }
    return groups;
  };

  const leftText = doubleColon >= 0 ? host.slice(0, doubleColon) : host;
  const rightText = doubleColon >= 0 ? host.slice(doubleColon + 2) : "";
  const left = parseSide(leftText);
  const right = parseSide(rightText);
  if (left === null || right === null) return null;

  if (doubleColon < 0) return left.length === 8 ? left : null;
  const fill = 8 - left.length - right.length;
  if (fill < 1) return null;
  return [...left, ...Array(fill).fill(0), ...right];
}

function isLoopbackIPv4(normalized: string): boolean {
  const first = Number(normalized.split(".")[0]);
  return first === 127;
}

function isLoopbackIPv6(groups: number[]): boolean {
  return groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1;
}

/**
 * Extract an embedded IPv4 address from translation-prefix IPv6 forms.
 *
 * Three RFC-defined prefixes carry an IPv4 address in their low 32 bits:
 *
 *   ::ffff:0:0/96  SIIT / IPv4-translated  (RFC 6052 §2.1)  e.g. ::ffff:0:127.0.0.1
 *   ::ffff:0:0/96  IPv4-mapped             (RFC 4291)       e.g. ::ffff:127.0.0.1
 *   64:ff9b::/96   NAT64 well-known prefix (RFC 6052 §2.2)  e.g. 64:ff9b::a9fe:a9fe
 *
 * Without decoding these, a literal such as `64:ff9b::a9fe:a9fe` (cloud
 * metadata 169.254.169.254) passes the string-level guard, and a resolver
 * returning `::ffff:0:127.0.0.1` passes the resolved-address guard.
 */
function embeddedIPv4FromIPv6(groups: number[]): string | null {
  const high = groups.slice(0, 5);

  // IPv4-mapped (::ffff:a.b.c.d) and SIIT-translated (::ffff:0:a.b.c.d).
  // `::ffff:127.1` is already expanded by expandAbbreviatedIPv4Tail().
  if (high.every((group) => group === 0) && groups[5] === 0xffff) {
    return `${(groups[6] >> 8) & 0xff}.${groups[6] & 0xff}.${(groups[7] >> 8) & 0xff}.${groups[7] & 0xff}`;
  }

  // SIIT / IPv4-translated prefix ::ffff:0:0:0/96 (RFC 6052 §2.1, RFC 6145):
  // groups[0..3] === 0, groups[4] === 0xffff, groups[5] === 0, IPv4 in 6..7.
  // Note the `ffff` is one group earlier than in the IPv4-mapped form above.
  if (
    groups.slice(0, 4).every((group) => group === 0) &&
    groups[4] === 0xffff &&
    groups[5] === 0 &&
    (groups[6] !== 0 || groups[7] !== 0)
  ) {
    return `${(groups[6] >> 8) & 0xff}.${groups[6] & 0xff}.${(groups[7] >> 8) & 0xff}.${groups[7] & 0xff}`;
  }

  // Generic IPv4-embedded addresses in the "low groups" position (the
  // ::ffff:0:a.b.c.d spelling without the ffff group) — covered by the
  // IPv4-compatible branch below as well, but be explicit here.
  if (high.every((group) => group === 0) && groups[5] === 0 && (groups[6] !== 0 || groups[7] !== 0)) {
    return `${(groups[6] >> 8) & 0xff}.${groups[6] & 0xff}.${(groups[7] >> 8) & 0xff}.${groups[7] & 0xff}`;
  }

  // NAT64 well-known prefix.
  if (
    groups[0] === 0x64 &&
    groups[1] === 0xff9b &&
    high.slice(2).every((group) => group === 0) &&
    groups[5] === 0
  ) {
    return `${(groups[6] >> 8) & 0xff}.${groups[6] & 0xff}.${(groups[7] >> 8) & 0xff}.${groups[7] & 0xff}`;
  }

  // RFC 8215 local-use NAT64 prefix 64:ff9b:1::/48. Bits 48..95 are reserved
  // as zero and the embedded IPv4 address occupies the low 32 bits.
  if (
    groups[0] === 0x64 &&
    groups[1] === 0xff9b &&
    groups[2] === 1 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0
  ) {
    return `${(groups[6] >> 8) & 0xff}.${groups[6] & 0xff}.${(groups[7] >> 8) & 0xff}.${groups[7] & 0xff}`;
  }

  // 6to4 (RFC 3056): 2002:VVVV:VVVV::/48 carries the IPv4 address in bits
  // 16..47 (groups 1 and 2). A 6to4-capable host relays traffic to that
  // address, so `2002:a9fe:a9fe::` reaches 169.254.169.254.
  if (groups[0] === 0x2002) {
    return `${(groups[1] >> 8) & 0xff}.${groups[1] & 0xff}.${(groups[2] >> 8) & 0xff}.${groups[2] & 0xff}`;
  }

  // Teredo (RFC 4380): 2001:0000::/32. The client's IPv4 is stored inverted
  // (XOR 0xffffffff) in the last two groups.
  if (groups[0] === 0x2001 && groups[1] === 0x0000) {
    const a = ~groups[6] & 0xffff;
    const b = ~groups[7] & 0xffff;
    return `${(a >> 8) & 0xff}.${a & 0xff}.${(b >> 8) & 0xff}.${b & 0xff}`;
  }

  // ISATAP (RFC 5214): the interface identifier is 0:5efe and the IPv4 address
  // occupies the low 32 bits, under any site prefix (for example
  // 2001:db8::5efe:a9fe:a9fe). A host with an ISATAP interface routes the
  // address over IPv4, so the embedded address must be checked like the other
  // translation prefixes (audit lead N-5).
  if (groups[4] === 0x0000 && groups[5] === 0x5efe) {
    return `${(groups[6] >> 8) & 0xff}.${groups[6] & 0xff}.${(groups[7] >> 8) & 0xff}.${groups[7] & 0xff}`;
  }

  // IPv4-compatible (deprecated but still parsed by some stacks): ::a.b.c.d,
  // excluding :: and ::1 which are handled as special cases above.
  if (high.every((group) => group === 0) && groups[5] === 0) {
    return `${(groups[6] >> 8) & 0xff}.${groups[6] & 0xff}.${(groups[7] >> 8) & 0xff}.${groups[7] & 0xff}`;
  }

  return null;
}

/**
 * Check if an IPv6 address is :: (unspecified), loopback, an IPv4-mapped /
 * IPv4-translated / NAT64 address carrying a forbidden IPv4 address, or an
 * IPv4-compatible address. Mapped/translated addresses must be checked as
 * IPv4 against the same private/link-local ranges as plain IPv4 literals.
 */
function isSpecialIPv6(normalized: string): boolean {
  const groups = parseIPv6(normalized);
  if (!groups) return false;
  if (groups.every((group) => group === 0)) return true;
  if (isLoopbackIPv6(groups)) return true;

  const embedded = embeddedIPv4FromIPv6(groups);
  if (embedded) {
    if (
      isUnspecifiedIPv4(embedded) ||
      isLoopbackIPv4(embedded) ||
      isLinkLocalIPv4(embedded) ||
      isCgnatIPv4(embedded) ||
      isBenchmarkingIPv4(embedded) ||
      isMulticastIPv4(embedded) ||
      isPrivateIPv4(embedded)
    ) {
      return true;
    }
  }

  // IPv4-compatible addresses (::a.b.c.d) were historically interpreted as
  // IPv4 by dual-stack implementations; treat all of them as special.
  const compatible = groups.slice(0, 6).every((group) => group === 0) && groups[6] !== 0;
  return compatible;
}

function isLinkLocalIPv6(normalized: string): boolean {
  const groups = parseIPv6(normalized);
  return !!groups && groups[0] >= 0xfe80 && groups[0] <= 0xfebf;
}

/** Check if an IPv6 address is in a private or link-local range. */
function isPrivateIPv6(normalized: string): boolean {
  const groups = parseIPv6(normalized);
  if (!groups) return false;
  const first = groups[0];
  if (first >= 0xfc00 && first <= 0xfdff) return true;
  return isLinkLocalIPv6(normalized);
}

function isLocalhostish(host: string): boolean {
  if (LOOPBACK_HOSTS.has(host)) return true;
  if (host.endsWith(".local")) return true;
  return false;
}

/**
 * Normalize a hostname by stripping zero-width characters, normalizing
 * common unicode confusables used for SSRF bypass, and handling `.local` variants.
 */
export function normalizeHostname(host: string): string {
  let h = host.toLowerCase();

  // Strip zero-width characters (U+200B–U+200F, U+FEFF, etc.)
  h = h.replace(/[\u200b-\u200f\u2028-\u202f\u2060-\u2069\ufeff]/g, "");

  // Normalize common fullwidth / confusable characters that map to ASCII.
  // Fullwidth full stop U+FF0E → '.', fullwidth colon U+FF1A → ':'
  h = h.replace(/\uff0e/g, ".");
  h = h.replace(/\uff1a/g, ":");

  // Strip trailing dots (DNS FQDN notation)
  if (h.length > 1 && h.endsWith(".")) {
    h = h.slice(0, -1);
  }

  return h;
}

/**
 * Check whether the host (after normalization) is a dangerous SSRF target.
 * Returns null if safe, or a reason string if blocked.
 */
function checkHostSafety(host: string): string | null {
  // Always allow loopback / *.local — these are checked separately.
  if (isLocalhostish(host)) return null;

  // Normalize IP literals to detect obfuscated forms
  const normalized = normalizeIpLiteral(host);

  if (normalized) {
    // Unspecified: 0.0.0.0 or ::
    if (isUnspecifiedIPv4(normalized)) {
      return "address is unspecified (0.0.0.0)";
    }
    if (isLoopbackIPv4(normalized)) {
      return "address is loopback";
    }
    if (isSpecialIPv6(normalized)) {
      return "address is unspecified or IPv4-mapped IPv6";
    }

    // Link-local: 169.254.0.0/16 (AWS/GCP/Azure/Alibaba metadata)
    if (isLinkLocalIPv4(normalized)) {
      return `baseUrl points at link-local range (${host}); this is blocked even with allowInsecure`;
    }

    // CGNAT: 100.64.0.0/10
    if (isCgnatIPv4(normalized)) {
      return "private";
    }

    // Benchmarking: 198.18.0.0/15
    if (isBenchmarkingIPv4(normalized)) {
      return "private";
    }

    // Multicast: 224.0.0.0/4
    if (isMulticastIPv4(normalized)) {
      return `baseUrl points at multicast range (${host}); this is blocked even with allowInsecure`;
    }

    // Private IPv4
    if (isPrivateIPv4(normalized)) {
      return "private";
    }

    // Link-local IPv6 is never an allowable private-network opt-in.
    if (isLinkLocalIPv6(normalized)) {
      return "link-local";
    }
    // Private IPv6
    if (isPrivateIPv6(normalized)) {
      return "private";
    }
  } else {
    // Not an IP literal — check for IPv6 with brackets stripped
    const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
    if (isPrivateIPv6(bare)) {
      return "private";
    }
  }

  return null;
}

/**
 * Validate a baseUrl. Returns `{ ok: true }` if the URL is acceptable
 * under the given options, otherwise `{ ok: false, reason }` describing
 * why it was rejected.
 */
export function validateBaseUrl(
  url: string,
  options: UrlGuardOptions = {},
): UrlGuardResult {
  if (typeof url !== "string" || url.length === 0) {
    return { ok: false, reason: "baseUrl is empty" };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: `baseUrl is not a valid URL: ${url}` };
  }

  const protocol = parsed.protocol.toLowerCase();

  // Reject non-HTTP(S) schemes outright. file://, javascript:, data:,
  // blob:, ftp:, gopher:, ws:, wss: are all unsafe in this context.
  if (protocol !== "https:" && protocol !== "http:") {
    return {
      ok: false,
      reason: `baseUrl protocol '${protocol.replace(/:$/, "")}' is not allowed; only http: and https: are accepted`,
    };
  }

  // http:// requires explicit opt-in (before any host checks).
  if (protocol === "http:" && !options.allowInsecure) {
    return {
      ok: false,
      reason: `baseUrl '${url}' uses http:// which is rejected by default; pass 'allowInsecure: true' on the provider or 'allowInsecureUrls: true' on the client to enable (e.g. for local Ollama)`,
    };
  }

  const host = normalizeHostname(parsed.hostname.toLowerCase());

  // Local targets require an explicit opt-in. Do not treat arbitrary .local
  // names as safe merely because they use a non-standard mDNS suffix.
  if (isLocalhostish(host)) {
    if (!options.allowInsecure) {
      return {
        ok: false,
        reason: `local hostname '${host}' requires allowInsecure: true`,
      };
    }
    if (host.endsWith(".local") && !options.allowPrivateNetwork) {
      return {
        ok: false,
        reason: `.local hostname '${host}' requires allowPrivateNetwork: true`,
      };
    }
    return { ok: true };
  }

  // Hostname safety checks apply to BOTH http and https.
  const danger = checkHostSafety(host);
  if (danger === "private") {
    if (!options.allowPrivateNetwork) {
      return {
        ok: false,
        reason: `baseUrl points at private network range (${host}); pass 'allowPrivateNetwork: true' on the client to enable`,
      };
    }
    return { ok: true };
  }
  if (danger) {
    return { ok: false, reason: danger };
  }

  // Public https hosts are always allowed.
  if (protocol === "https:") {
    return { ok: true };
  }

  // Public http hosts are allowed with allowInsecure (e.g. proxies
  // in front of an internal service that don't terminate TLS).
  return { ok: true };
}

/**
 * Validate a resolved IP address against the original hostname.
 *
 * Call this after DNS resolution and before making the request.
 * If the resolved IP falls in a blocked range, the request is rejected.
 *
 * NOTE: Full DNS-rebinding prevention requires DNS pinning (resolving once
 * and refusing to accept a different IP on retry), which is out of scope
 * for this string-level guard. This function covers the case where the
 * initial resolution itself yields a private/blocked address.
 */
export function validateResolvedAddress(
  ip: string,
): UrlGuardResult {
  const normalized = normalizeIpLiteral(ip);
  if (!normalized) {
    // Not an IP literal — nothing to check at this level.
    return { ok: true };
  }

  if (isUnspecifiedIPv4(normalized)) {
    return { ok: false, reason: "resolved address is unspecified (0.0.0.0)" };
  }
  if (isLoopbackIPv4(normalized)) {
    return { ok: false, reason: "resolved address is loopback" };
  }
  if (isSpecialIPv6(normalized)) {
    return { ok: false, reason: "resolved address is unspecified or IPv4-mapped IPv6" };
  }
  if (isLinkLocalIPv4(normalized)) {
    return {
      ok: false,
      reason: `resolved address ${ip} is in link-local range (169.254.0.0/16)`,
    };
  }
  if (isCgnatIPv4(normalized)) {
    return {
      ok: false,
      reason: `resolved address ${ip} is in CGNAT range (100.64.0.0/10)`,
    };
  }
  if (isBenchmarkingIPv4(normalized)) {
    return {
      ok: false,
      reason: `resolved address ${ip} is in benchmarking range (198.18.0.0/15)`,
    };
  }
  if (isMulticastIPv4(normalized)) {
    return {
      ok: false,
      reason: `resolved address ${ip} is in multicast range (224.0.0.0/4)`,
    };
  }
  if (isPrivateIPv4(normalized)) {
    return {
      ok: false,
      reason: `resolved address ${ip} is in private network range`,
    };
  }
  if (isLinkLocalIPv6(normalized)) {
    return {
      ok: false,
      reason: `resolved address ${ip} is in link-local IPv6 range`,
    };
  }
  if (isPrivateIPv6(normalized)) {
    return {
      ok: false,
      reason: `resolved address ${ip} is in private IPv6 range`,
    };
  }

  return { ok: true };
}

/**
 * Perform all SSRF checks and return a result suitable for passing to the
 * transport layer.
 *
 * This minimizes TOCTOU (time-of-check-to-time-of-use) risk by bundling
 * every validation step into a single call that the transport layer should
 * invoke immediately before issuing the request.
 *
 * IMPORTANT: True TOCTOU prevention (DNS pinning / connecting to the
 * exact IP that was validated) requires transport-level cooperation
 * (e.g. custom DNS resolver + pinned socket), which is out of scope
 * for this URL-string guard. For high-security deployments, combine
 * this with `validateResolvedAddress` at the point of DNS resolution.
 */
export function validateUrlForTransport(
  url: string,
  options: UrlGuardOptions = {},
): UrlGuardResult {
  return validateBaseUrl(url, options);
}
