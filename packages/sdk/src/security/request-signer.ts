/**
 * @hilbras/sdk — HMAC Request Signer
 *
 * Signs HTTP requests with HMAC for provider authentication and gateway
 * handshakes.
 *
 * ## Signature profiles
 *
 * - **`"v2"` (default since v4.0.0).** The body digest, the key id, and a
 *   per-request nonce are all bound into the canonical string.
 * - **`"v1"` (opt-in, deprecated).** The pre-v3.4.0 wire format, frozen so
 *   existing verifiers keep working. Its canonical string covers the method,
 *   path, and the headers named in `config.headers`. The body digest is emitted
 *   as `x-content-sha256` but is **not** part of that canonical string, so a
 *   `v1` signature does not authenticate the body. `verify()` trusts a received
 *   digest header when `config.headers` names it. Set `profile: "v1"` explicitly
 *   to interoperate with an existing verifier; do not use it for new integrations.
 *   `verify()` recomputes the digest from the received bytes and never trusts a
 *   received digest header, and a mismatched `x-hilbras-key-id` fails verification.
 *
 * The signer uses WebCrypto (`crypto.subtle`) when available and falls back to
 * `node:crypto` otherwise, so it works in browsers, edge runtimes, Bun and
 * Deno as well as Node. `signAsync()` is the recommended API; sync `sign()`
 * remains available where a WebCrypto fallback is not needed.
 *
 * Neither profile provides replay protection. Pair either with
 * {@link ReplayGuard}, or use `RequestSigner.verifyFresh()` which composes
 * signature verification with a freshness window and a seen-signature cache.
 *
 * @example
 * ```ts
 * const signer = new RequestSigner({
 *   secret: process.env.API_SIGNING_SECRET!,
 *   keyId: "key-2026-09",
 *   profile: "v2",
 * });
 *
 * const signed = signer.sign(url, { method: "POST", body, headers });
 * ```
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import {
  buildCanonical,
  isByteBody,
  resolveSignerConfig,
  signRequestAsync,
  type ResolvedSignerConfig,
  type SignableBody,
  type SignatureProfile,
  type RequestSignerConfig,
  type SignedRequest,
} from "./request-signer-core.js";
import { ReplayGuard, type ReplayGuardOptions } from "./replay-guard.js";

export type {
  RequestSignerConfig,
  SignedRequest,
  SignatureProfile,
  SignableBody,
} from "./request-signer-core.js";





/**
 * Signs HTTP requests using HMAC. See the module documentation for the
 * difference between the `v1` and `v2` profiles.
 */
export class RequestSigner {
  private _config: ResolvedSignerConfig;
  /** Lazily created default replay guard, so `verifyFresh` calls without a `guard` share one persistent seen-signature cache. */
  private _defaultGuard?: ReplayGuard;

  constructor(config: RequestSignerConfig) {
    this._config = resolveSignerConfig(config);
  }


  /** The active wire-format profile. */
  get profile(): SignatureProfile {
    return this._config.profile;
  }

  /** Current RFC 7231 timestamp from the signer's injected clock. */
  timestamp(): string {
    return new Date(this._config.now()).toUTCString();
  }

  /** Header names this signer emits, for callers that normalize headers. */
  get signatureHeader(): string {
    return this._config.signatureHeader;
  }

  private _digest(body: SignableBody): string {
    return createHmac(this._config.algorithm, this._config.secret)
      .update(typeof body === "string" ? body : Buffer.from(body))
      .digest("hex");
  }

  private _canonical(input: {
    method: string;
    path: string;
    headers: Record<string, string>;
    digest?: string;
    nonce?: string;
  }): string {
    return buildCanonical(this._config, input);
  }

  private _hmac(signingString: string): string {
    return createHmac(this._config.algorithm, this._config.secret)
      .update(signingString)
      .digest("hex");
  }

  async signAsync(
    url: string,
    request: {
      method?: string;
      body?: SignableBody | FormData;
      headers?: Record<string, string>;
      timestamp?: string;
      nonce?: string;
    },
  ): Promise<SignedRequest> {
    const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
    if (!subtle) return this.sign(url, request);
    return signRequestAsync(this._config, url, request);
  }

  /**
   * Sign a request. Returns headers to add to the outgoing request.
   *
   * A body that is not a rewindable byte sequence (for example `FormData`)
   * cannot be content-bound, so no digest header is emitted for it rather than
   * a digest of a placeholder string.
   */
  sign(
    url: string,
    request: {
      method?: string;
      body?: SignableBody | FormData;
      headers?: Record<string, string>;
      timestamp?: string;
      nonce?: string;
    },
  ): SignedRequest {
    const method = (request.method ?? "GET").toUpperCase();
    const timestamp = request.timestamp ?? new Date(this._config.now()).toUTCString();
    const parsed = new URL(url);
    const path = parsed.pathname + parsed.search;

    const hdrs: Record<string, string> = {};
    for (const [key, value] of Object.entries(request.headers ?? {})) {
      if (value !== undefined) hdrs[key.toLowerCase()] = value;
    }
    hdrs.date = timestamp;

    const signable = isByteBody(request.body) ? request.body : undefined;
    const digest = signable !== undefined ? this._digest(signable) : undefined;

    let nonce: string | undefined;
    if (this._config.profile === "v2") {
      nonce = request.nonce ?? this._config.nonce();
      hdrs[this._config.nonceHeader] = nonce;
      // A correctly named header, and only when the body is actually readable.
      if (digest !== undefined) hdrs[this._config.contentDigestHeader] = digest;
    } else if (digest !== undefined) {
      // Frozen v1 behavior: the header is emitted but is not signed.
      hdrs["x-content-sha256"] = digest;
    }

    const signingString = this._canonical({ method, path, headers: hdrs, digest, nonce });
    const signature = this._hmac(signingString);

    const signedHeaderKeys = [...this._config.headers].sort().join(" ");
    const signatureInput = `keyId="${this._config.keyId}",algorithm="${this._config.algorithm}",` +
      `headers="${signedHeaderKeys}",profile="${this._config.profile}",signature="${signature}"`;

    const outHeaders: Record<string, string> = { ...hdrs };
    outHeaders[this._config.signatureHeader] = signature;
    if (this._config.keyId) {
      outHeaders[this._config.keyIdHeader] = this._config.keyId;
    }

    return { headers: outHeaders, signature, signatureInput };
  }

  /**
   * Verify a request signature. Returns true if valid.
   *
   * Under `v2` the body digest is recomputed from the supplied bytes, so a
   * modified body fails even when the digest header is modified to match.
   */
  verify(
    url: string,
    request: {
      method?: string;
      body?: SignableBody | FormData;
      headers: Record<string, string>;
      nonce?: string;
    },
    receivedSignature: string,
  ): boolean {
    const method = (request.method ?? "GET").toUpperCase();
    let path: string;
    try {
      const parsed = new URL(url);
      path = parsed.pathname + parsed.search;
    } catch {
      return false;
    }

    const hdrs: Record<string, string> = {};
    for (const [key, value] of Object.entries(request.headers ?? {})) {
      if (value !== undefined) hdrs[key.toLowerCase()] = value;
    }

    let digest: string | undefined;
    let nonce: string | undefined;

    if (this._config.profile === "v2") {
      // A key id that does not match this signer is a key-confusion attempt.
      const receivedKeyId = hdrs[this._config.keyIdHeader];
      if (this._config.keyId && receivedKeyId !== undefined && receivedKeyId !== this._config.keyId) {
        return false;
      }
      // Recompute from the received bytes; never trust the received digest.
      if (isByteBody(request.body)) digest = this._digest(request.body);
      nonce = request.nonce ?? hdrs[this._config.nonceHeader];
      if (nonce === undefined) return false;
    }

    const expectedSignature = this._hmac(
      this._canonical({ method, path, headers: hdrs, digest, nonce }),
    );

    return timingSafeEqualHex(expectedSignature, receivedSignature);
  }

  /**
   * Verify a signature and reject replays. Composes {@link verify} with a
   * {@link ReplayGuard}, which enforces a signed-timestamp window and a bounded
   * seen-signature cache.
   */
  verifyFresh(
    url: string,
    request: {
      method?: string;
      body?: SignableBody | FormData;
      headers: Record<string, string>;
    },
    receivedSignature: string,
    options?: ReplayGuardOptions & { guard?: ReplayGuard },
  ): { valid: boolean; reason?: string } {
    const { guard, ...guardOptions } = options ?? {};
    const signatureOk = this.verify(url, request, receivedSignature);
    if (!signatureOk) return { valid: false, reason: "signature does not match" };

    const freshness = (guard ?? (this._defaultGuard ??= new ReplayGuard(guardOptions))).verify(request.headers, receivedSignature);
    if (!freshness.valid) return { valid: false, reason: freshness.reason };

    return { valid: true };
  }
}

function timingSafeEqualHex(expected: string, received: string): boolean {
  try {
    const a = Buffer.from(expected, "hex");
    const b = Buffer.from(received, "hex");
    if (a.length !== b.length || a.length === 0) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Create a middleware that signs every outgoing request.
 *
 * The outgoing header bag is normalized to a single lowercase key per name, so
 * merging signed headers cannot produce both `Content-Type` and `content-type`.
 */
export function signingMiddleware(signer: RequestSigner): import("../middleware/middleware.js").Middleware {
  return async (ctx) => {
    const timestamp = signer.timestamp();
    const existing = ctx.init.headers ?? {};
    const normalized: Record<string, string> = {};
    for (const [key, value] of Object.entries(existing)) {
      if (value === undefined) continue;
      normalized[key.toLowerCase()] = value;
    }

    const body = ctx.init.body;
    const signed = signer.sign(ctx.url, {
      method: ctx.init.method ?? "GET",
      // FormData and other non-rewindable bodies are passed through so the
      // signer can report "no digest" instead of hashing a placeholder.
      body: body as SignableBody | FormData | undefined,
      headers: normalized,
      timestamp,
    });

    ctx.init.headers = { ...normalized, ...signed.headers };
    return ctx.next();
  };
}
