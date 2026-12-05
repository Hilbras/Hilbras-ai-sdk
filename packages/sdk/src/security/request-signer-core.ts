import { RequestValidationError } from "../errors/index.js";

/** Wire-format version. See the module documentation. */
export type SignatureProfile = "v1" | "v2";

/** Body types that can be content-bound. `Buffer` is a `Uint8Array`. */
export type SignableBody = string | Uint8Array;

/** Configuration for request signing */
export interface RequestSignerConfig {
  /** HMAC signing secret (symmetric key) */
  secret: string;
  /** Optional key ID bound into `v2` signatures */
  keyId?: string;
  /** Headers to include in the signature (default: ["date", "content-type"]) */
  headers?: string[];
  /** Header name for the signature (default: "x-hilbras-signature") */
  signatureHeader?: string;
  /** Header name for the key ID (default: "x-hilbras-key-id") */
  keyIdHeader?: string;
  /** Algorithm (default: "sha256") */
  algorithm?: "sha256" | "sha512";
  /**
   * Signature wire format (default: `"v1"`, which is frozen and does not
   * authenticate the body). Use `"v2"` for new integrations.
   */
  profile?: SignatureProfile;
  /** Header carrying the `v2` nonce (default: "x-hilbras-nonce") */
  nonceHeader?: string;
  /** Header carrying the `v2` body digest (default: "x-hilbras-content-digest") */
  contentDigestHeader?: string;
  /** Clock injection for deterministic timestamps. */
  now?: () => number;
  /** Nonce source injection; defaults to `crypto.getRandomValues`. */
  nonce?: () => string;
}

/** Signed request result */
export interface SignedRequest {
  headers: Record<string, string>;
  signature: string;
  signatureInput: string;
}

export interface ResolvedSignerConfig {
  secret: string;
  keyId: string;
  headers: string[];
  signatureHeader: string;
  keyIdHeader: string;
  algorithm: "sha256" | "sha512";
  profile: SignatureProfile;
  nonceHeader: string;
  contentDigestHeader: string;
  now: () => number;
  nonce: () => string;
}

export function defaultNonce(): string {
  const bytes = new Uint8Array(16);
  const webcrypto = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (webcrypto?.getRandomValues) {
    webcrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function isByteBody(body: SignableBody | FormData | undefined): body is SignableBody {
  return typeof body === "string" || body instanceof Uint8Array;
}

export function resolveSignerConfig(config: RequestSignerConfig): ResolvedSignerConfig {
  return {
    secret: config.secret,
    keyId: config.keyId ?? "",
    headers: config.headers ?? ["date", "content-type"],
    signatureHeader: config.signatureHeader ?? "x-hilbras-signature",
    keyIdHeader: config.keyIdHeader ?? "x-hilbras-key-id",
    algorithm: config.algorithm ?? "sha256",
    profile: config.profile ?? "v2",
    nonceHeader: (config.nonceHeader ?? "x-hilbras-nonce").toLowerCase(),
    contentDigestHeader: (config.contentDigestHeader ?? "x-hilbras-content-digest").toLowerCase(),
    now: config.now ?? (() => Date.now()),
    nonce: config.nonce ?? defaultNonce,
  };
}

export function buildCanonical(
  config: ResolvedSignerConfig,
  input: {
    method: string;
    path: string;
    headers: Record<string, string>;
    digest?: string;
    nonce?: string;
  },
): string {
  const signedHeaderKeys = [...config.headers].sort();
  if (/[\r\n]/.test(input.path)) {
    throw new RequestValidationError("request path contains CR/LF");
  }
  const headerValues = signedHeaderKeys.map((h) => {
    if (h === "(request-target)") return `${input.method.toLowerCase()} ${input.path}`;
    const value = input.headers[h.toLowerCase()] ?? "";
    if (/[\r\n]/.test(value)) {
      throw new RequestValidationError(`signed header "${h}" contains CR/LF`);
    }
    return value;
  });
  const base = `${input.method.toLowerCase()} ${input.path}\n${
    signedHeaderKeys.map((k, i) => `${k}: ${headerValues[i]}`).join("\n")
  }`;

  if (config.profile === "v1") return base;
  return [
    base,
    `content-digest: ${input.digest ?? ""}`,
    `key-id: ${config.keyId}`,
    `nonce: ${input.nonce ?? ""}`,
  ].join("\n");
}

function webCryptoSubtle(): SubtleCrypto {
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
  if (!subtle) {
    throw new Error(
      "WebCrypto is not available in this runtime. Use RequestSigner from @hilbras/sdk/node for the sync path.",
    );
  }
  return subtle;
}

async function hmacBytesAsync(
  config: ResolvedSignerConfig,
  bytes: Uint8Array,
  subtle: SubtleCrypto,
): Promise<string> {
  const normalized = /^sha\d+$/i.test(config.algorithm)
    ? config.algorithm.toUpperCase().replace(/^SHA(\d+)$/, "SHA-$1")
    : config.algorithm.toUpperCase();
  const key = await subtle.importKey(
    "raw",
    new TextEncoder().encode(config.secret),
    { name: "HMAC", hash: normalized },
    false,
    ["sign"],
  );
  const signature = await subtle.sign("HMAC", key, bytes as BufferSource);
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function digestAsync(
  config: ResolvedSignerConfig,
  body: SignableBody,
  subtle: SubtleCrypto,
): Promise<string> {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : new Uint8Array(body);
  return hmacBytesAsync(config, bytes, subtle);
}

export async function signRequestAsync(
  config: ResolvedSignerConfig,
  url: string,
  request: {
    method?: string;
    body?: SignableBody | FormData;
    headers?: Record<string, string>;
    timestamp?: string;
    nonce?: string;
  },
): Promise<SignedRequest> {
  const subtle = webCryptoSubtle();
  const method = (request.method ?? "GET").toUpperCase();
  const timestamp = request.timestamp ?? new Date(config.now()).toUTCString();
  const parsed = new URL(url);
  const path = parsed.pathname + parsed.search;

  const hdrs: Record<string, string> = {};
  for (const [key, value] of Object.entries(request.headers ?? {})) {
    if (value !== undefined) hdrs[key.toLowerCase()] = value;
  }
  hdrs.date = timestamp;

  const signable = isByteBody(request.body) ? request.body : undefined;
  const digest = signable !== undefined ? await digestAsync(config, signable, subtle) : undefined;

  let nonce: string | undefined;
  if (config.profile === "v2") {
    nonce = request.nonce ?? config.nonce();
    hdrs[config.nonceHeader] = nonce;
    if (digest !== undefined) hdrs[config.contentDigestHeader] = digest;
  } else if (digest !== undefined) {
    hdrs["x-content-sha256"] = digest;
  }

  const signingString = buildCanonical(config, { method, path, headers: hdrs, digest, nonce });
  const signature = await hmacBytesAsync(
    config,
    new TextEncoder().encode(signingString),
    subtle,
  );

  const signedHeaderKeys = [...config.headers].sort().join(" ");
  const signatureInput =
    `keyId="${config.keyId}",algorithm="${config.algorithm}",` +
    `headers="${signedHeaderKeys}",profile="${config.profile}",signature="${signature}"`;

  const outHeaders: Record<string, string> = { ...hdrs };
  outHeaders[config.signatureHeader] = signature;
  if (config.keyId) outHeaders[config.keyIdHeader] = config.keyId;

  return { headers: outHeaders, signature, signatureInput };
}

/**
 * Edge-safe request signer backed by WebCrypto. Use this in browsers, edge
 * workers, Bun, and Deno. For the synchronous Node path, use `RequestSigner`
 * from `@hilbras/sdk/node`.
 */
export class WebCryptoRequestSigner {
  private readonly _config: ResolvedSignerConfig;

  constructor(config: RequestSignerConfig) {
    this._config = resolveSignerConfig(config);
  }

  get profile(): SignatureProfile {
    return this._config.profile;
  }

  timestamp(): string {
    return new Date(this._config.now()).toUTCString();
  }

  get signatureHeader(): string {
    return this._config.signatureHeader;
  }

  sign(
    url: string,
    request: {
      method?: string;
      body?: SignableBody | FormData;
      headers?: Record<string, string>;
      timestamp?: string;
      nonce?: string;
    },
  ): Promise<SignedRequest> {
    return signRequestAsync(this._config, url, request);
  }
}
