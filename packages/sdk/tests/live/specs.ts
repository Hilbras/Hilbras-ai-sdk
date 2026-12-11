/**
 * Live provider specs — what to call, and with which credential.
 *
 * The hermetic suite proves the request *shape* each adapter builds. This table
 * is the other half: what happens when a real provider answers. A spec exists
 * only for a provider whose cheapest call is known to be safe to repeat, and the
 * model id is pinned to one we have verified is in the catalog.
 *
 * Everything here is deliberately tiny: `maxTokens` is 16 and the prompt asks
 * for one word, so a nightly run across every provider costs cents.
 *
 * Adding a provider: add a spec, run `pnpm test:live` with the key present, and
 * commit the fixture it records. The README matrix is generated from the
 * resulting `verified.json`, so an un-run provider is published as unverified
 * rather than silently claimed as supported.
 */

export type LiveCall = "complete" | "stream" | "embed" | "rerank" | "transcribe" | "speech";

export interface LiveSpec {
  /** Catalog id. */
  provider: string;
  /** Environment variable that must be present for the spec to run. */
  envKey: string;
  /** Catalog model id to use; pinned so the spec does not drift with the catalog. */
  model: string;
  /** Cheapest meaningful call for this provider. */
  call: LiveCall;
  /**
   * Prompt for `complete`/`stream`, or the input for `embed`/`rerank`.
   * Kept to a handful of tokens.
   */
  input: string;
  /** Extra registration options (Azure host, Bedrock region, Ollama opt-ins). */
  options?: Record<string, unknown>;
  /**
   * Why a provider is absent from live verification, when it is. Rendered in the
   * matrix so the absence is explained rather than implied.
   */
  skipReason?: string;
}

/**
 * One entry per catalog provider. Those with `skipReason` are published as
 * unverified; everything else runs when its key is present.
 */
export const liveSpecs: LiveSpec[] = [
  { provider: "openai", envKey: "OPENAI_API_KEY", model: "gpt-6-astra", call: "complete", input: "Reply with the single word: ok" },
  { provider: "anthropic", envKey: "ANTHROPIC_API_KEY", model: "claude-sonnet-5", call: "complete", input: "Reply with the single word: ok" },
  { provider: "google-genai", envKey: "GOOGLE_API_KEY", model: "gemini-3.8-flash", call: "complete", input: "Reply with the single word: ok" },
  { provider: "groq", envKey: "GROQ_API_KEY", model: "llama-3.3-70b-versatile", call: "complete", input: "Reply with the single word: ok" },
  { provider: "huggingface", envKey: "HF_TOKEN", model: "meta-llama/Llama-4-Maverick", call: "complete", input: "Reply with the single word: ok" },
  { provider: "deepseek", envKey: "DEEPSEEK_API_KEY", model: "deepseek-v4-pro", call: "complete", input: "Reply with the single word: ok" },
  { provider: "xai", envKey: "XAI_API_KEY", model: "grok-4.6", call: "complete", input: "Reply with the single word: ok" },
  { provider: "together", envKey: "TOGETHER_API_KEY", model: "meta-llama/Llama-4-Maverick-17B-128E-Instruct", call: "complete", input: "Reply with the single word: ok" },
  { provider: "fireworks", envKey: "FIREWORKS_API_KEY", model: "accounts/fireworks/models/llama4-maverick-instruct-basic", call: "complete", input: "Reply with the single word: ok" },
  { provider: "cohere", envKey: "COHERE_API_KEY", model: "command-a-03-2025", call: "complete", input: "Reply with the single word: ok" },
  { provider: "mistral", envKey: "MISTRAL_API_KEY", model: "mistral-small-latest", call: "complete", input: "Reply with the single word: ok" },
  { provider: "cerebras", envKey: "CEREBRAS_API_KEY", model: "llama-4-scout-17b-16e-instruct", call: "complete", input: "Reply with the single word: ok" },
  { provider: "deepinfra", envKey: "DEEPINFRA_API_KEY", model: "meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8", call: "complete", input: "Reply with the single word: ok" },
  { provider: "perplexity", envKey: "PERPLEXITY_API_KEY", model: "sonar-pro", call: "complete", input: "Reply with the single word: ok" },

  /*
   * Streaming. OpenAI, Anthropic and Google are the adapters with real SSE
   * fixtures in the hermetic suite; a live stream for them is the only way to
   * know the framing still matches what the provider sends.
   */
  { provider: "openai", envKey: "OPENAI_API_KEY", model: "gpt-6-astra", call: "stream", input: "Count from one to three." },
  { provider: "anthropic", envKey: "ANTHROPIC_API_KEY", model: "claude-sonnet-5", call: "stream", input: "Count from one to three." },
  { provider: "google-genai", envKey: "GOOGLE_API_KEY", model: "gemini-3.8-flash", call: "stream", input: "Count from one to three." },

  // Azure needs a resource host and a deployment, neither of which can be a
  // default: the catalog value is a placeholder by design.
  {
    provider: "azure",
    envKey: "AZURE_OPENAI_API_KEY",
    model: "gpt-6-astra",
    call: "complete",
    input: "Reply with the single word: ok",
    options: {
      baseUrl: process.env.AZURE_OPENAI_BASE_URL,
      deployment: process.env.AZURE_OPENAI_DEPLOYMENT,
      apiVersion: process.env.AZURE_OPENAI_API_VERSION,
    },
  },

  // Bedrock is templated on {region}; the region comes from the environment so
  // the spec does not hard-code a customer's geography.
  {
    provider: "bedrock",
    envKey: "AWS_BEARER_TOKEN_BEDROCK",
    model: "anthropic.claude-sonnet-5",
    call: "complete",
    input: "Reply with the single word: ok",
    options: { region: process.env.AWS_REGION ?? "us-east-1" },
  },

  // Vertex needs a project and a location; GOOGLE_APPLICATION_CREDENTIALS alone
  // is not enough to construct the URL.
  {
    provider: "google-vertex",
    envKey: "GOOGLE_APPLICATION_CREDENTIALS",
    model: "google/gemini-3.8-flash",
    call: "complete",
    input: "Reply with the single word: ok",
    skipReason: "needs GCP project + location; no service account in CI",
  },

  // Ollama is local by definition: there is no hosted endpoint to call from CI.
  {
    provider: "ollama",
    envKey: "OLLAMA_HOST",
    model: "llama4:maverick",
    call: "complete",
    input: "Reply with the single word: ok",
    options: { allowInsecure: true, allowUnknownModel: true },
    skipReason: "local runtime; verified by the hermetic suite only",
  },

  { provider: "cohere-rerank", envKey: "COHERE_API_KEY", model: "rerank-v3.5", call: "rerank", input: "what is the capital of France" },
  { provider: "voyageai", envKey: "VOYAGE_API_KEY", model: "voyage-3-lite", call: "embed", input: "hello world" },

  /*
   * Transcription and synthesis are verified against a committed sample rather
   * than skipped: a 1-second silent WAV is 44 bytes of header plus zeros, well
   * under any provider's minimum duration for a non-empty transcript check.
   */
  {
    provider: "deepgram",
    envKey: "DEEPGRAM_API_KEY",
    model: "nova-2",
    call: "transcribe",
    input: "tests/live/assets/silence.wav",
  },
  {
    provider: "elevenlabs",
    envKey: "ELEVENLABS_API_KEY",
    model: "eleven_flash_v2_5",
    call: "speech",
    input: "ok",
    options: { voice: "alloy" },
  },
];

/** Providers the matrix can report on, in catalog order. */
export const specFor = (provider: string): LiveSpec | undefined =>
  liveSpecs.find((spec) => spec.provider === provider);
