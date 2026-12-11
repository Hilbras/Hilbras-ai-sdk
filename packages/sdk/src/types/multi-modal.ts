/**
 * @hilbras/sdk — Multi-Modal Types
 *
 * Types for embedding, image generation, speech synthesis,
 * transcription, and reranking — the five non-chat model capabilities.
 */

// ─── Embeddings ─────────────────────────────────────────────────────────────

export interface EmbeddingParams {
  model: string;
  input: string | string[];
  dimensions?: number;
  signal?: AbortSignal;
}

export interface EmbeddingResult {
  embeddings: number[][];
  usage: { inputTokens: number; totalTokens: number };
}

// ─── Image Generation ───────────────────────────────────────────────────────

export type ImageSize = "256x256" | "512x512" | "1024x1024" | "1792x1024" | "1024x1792";
export type ImageQuality = "standard" | "hd";
export type ImageStyle = "vivid" | "natural";

export interface ImageParams {
  model: string;
  prompt: string;
  n?: number;
  size?: ImageSize;
  quality?: ImageQuality;
  style?: ImageStyle;
  responseFormat?: "url" | "b64_json";
  signal?: AbortSignal;
}

export interface ImageResult {
  images: Array<{ url?: string; b64Json?: string; revisedPrompt?: string }>;
  usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
}

// ─── Video Generation ───────────────────────────────────────────────────────

/** Common aspect ratios; providers differ in which they accept. */
export type VideoAspectRatio = "16:9" | "9:16" | "1:1" | "4:3" | "3:4";

export interface VideoParams {
  model: string;
  prompt: string;
  /** Requested clip length in seconds. Providers round or cap this. */
  durationSeconds?: number;
  aspectRatio?: VideoAspectRatio;
  /** Seed for reproducible generation, where the provider supports it. */
  seed?: number;
  /** Total wait for the job, in milliseconds. Default: 10 minutes. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface VideoResult {
  /**
   * Videos follow ImageResult: a URL when the provider hosts the artefact, raw
   * bytes when it returns them inline. Neither is guaranteed.
   */
  url?: string;
  bytes?: Uint8Array;
  mimeType?: string;
  /** Actual duration when the provider reports it, which can differ from the request. */
  durationSeconds?: number;
  width?: number;
  height?: number;
  fps?: number;
  /** The provider's job id, so a caller can log or correlate it. */
  jobId?: string;
}

// ─── Speech Synthesis ───────────────────────────────────────────────────────

export type SpeechVoice = "alloy" | "ash" | "ballad" | "coral" | "echo" | "fable" | "nova" | "onyx" | "sage" | "shimmer";
export type SpeechFormat = "mp3" | "opus" | "aac" | "flac" | "wav" | "pcm";

export interface SpeechParams {
  model: string;
  input: string;
  voice: SpeechVoice;
  responseFormat?: SpeechFormat;
  speed?: number;
  signal?: AbortSignal;
}

export interface SpeechResult {
  audio: Uint8Array;
  format: SpeechFormat;
}

// ─── Transcription ──────────────────────────────────────────────────────────

export type TranscriptLanguage = "en" | "es" | "fr" | "de" | "it" | "pt" | "ru" | "ja" | "ko" | "zh";
export type TranscriptFormat = "json" | "text" | "srt" | "verbose_json";

export interface TranscriptionParams {
  model: string;
  file: File | Blob | Uint8Array;
  language?: TranscriptLanguage;
  prompt?: string;
  responseFormat?: TranscriptFormat;
  temperature?: number;
  signal?: AbortSignal;
}

export interface TranscriptionResult {
  text: string;
  language?: string;
  duration?: number;
  segments?: Array<{ start: number; end: number; text: string }>;
}

// ─── Reranking ──────────────────────────────────────────────────────────────

export interface RerankParams {
  model: string;
  query: string;
  documents: string[];
  topN?: number;
  signal?: AbortSignal;
}

export interface RerankResult {
  results: Array<{ index: number; relevanceScore: number; document?: string }>;
  usage?: { inputTokens: number; totalTokens: number };
}
