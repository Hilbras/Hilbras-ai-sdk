/**
 * @hilbras/sdk — Universal Provider Contract
 *
 * Defines the `AIProvider` interface that all adapters must implement.
 * This is the foundation for provider plugin architecture: any class
 * conforming to this contract can be used with HilbrasClient.
 *
 * Usage:
 *   import { AIProvider } from "@hilbras/sdk/adapter";
 *   class MyProvider implements AIProvider { ... }
 */

import type { ProviderConfig } from "./providers.js";
import type { Message } from "./messages.js";
import type { Tool } from "./tools.js";
import type { StreamChunk } from "./streams.js";
import type { Transport } from "../transport/transport.js";
import type {
  EmbeddingParams,
  EmbeddingResult,
  ImageParams,
  ImageResult,
  SpeechParams,
  SpeechResult,
  TranscriptionParams,
  TranscriptionResult,
  RerankParams,
  RerankResult,
  VideoParams,
  VideoResult,
} from "./multi-modal.js";

/** Shared config passed to all adapter constructors */
export interface AdapterConfig {
  provider: ProviderConfig;
  transport: Transport;
}

/** Parameters for stream/complete calls */
export interface GenerateParams {
  model: string;
  messages: Message[];
  temperature?: number;
  maxTokens?: number;
  tools?: Tool[];
  extra?: Record<string, unknown>;
  signal?: AbortSignal;
  /**
   * Optional callback invoked with provider-reported token usage on a unary
   * completion. The pipeline uses it to settle budgets against actual usage
   * (F-07) rather than the pre-flight estimate. Adapters that receive no
   * usage never call it.
   */
  onUsage?: (usage: { inputTokens?: number; outputTokens?: number }) => void;
}

/**
 * The universal provider contract. All adapters implement this.
 *
 * Any class with this shape can be registered via AdapterRegistry
 * and used with HilbrasClient — no SDK modification required.
 *
 * Multi-modal methods are optional — adapters declare support by
 * implementing the relevant method.
 */
export interface AIProvider {
  /** Unique identifier for this provider type (e.g. "openai", "anthropic") */
  readonly id: string;

  /** Stream a chat completion */
  stream(params: GenerateParams): AsyncGenerator<StreamChunk>;

  /** Non-streaming chat completion */
  complete(params: GenerateParams): Promise<string>;

  // ─── Optional: Multi-Modal Capabilities ────────────────────────────────

  /** Generate embeddings for text input */
  embed?(params: EmbeddingParams): Promise<EmbeddingResult>;

  /** Generate images from text prompt */
  generateImage?(params: ImageParams): Promise<ImageResult>;

  /** Generate a video from a text prompt. Async: providers return a job id. */
  generateVideo?(params: VideoParams): Promise<VideoResult>;

  /** Synthesize speech from text */
  generateSpeech?(params: SpeechParams): Promise<SpeechResult>;

  /** Transcribe audio to text */
  transcribe?(params: TranscriptionParams): Promise<TranscriptionResult>;

  /** Rerank documents by relevance to a query */
  rerank?(params: RerankParams): Promise<RerankResult>;
}
