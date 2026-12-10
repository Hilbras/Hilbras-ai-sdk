/**
 * @hilbras/sdk — Realtime WebSocket Transport
 *
 * Low-latency voice and video interactions via WebSocket.
 * Supports OpenAI Realtime API, Google Live, and xAI Realtime.
 */

import { validateBaseUrl } from "../security/url-guard.js";

/**
 * Resolve-time SSRF check for a realtime endpoint.
 *
 * `validateBaseUrl` is string-level: a public-looking hostname can resolve to
 * loopback or an RFC 1918 address. The HTTP transport performs the same
 * preflight; the WebSocket path previously had none (audit lead N-8).
 * `allowInsecure` is the documented local/opt-in mode and skips the check.
 */
async function assertRealtimeDnsAllowed(
  hostname: string,
  config: RealtimeSessionConfig,
): Promise<void> {
  if (config.allowInsecure === true) return;
  try {
    const { validateResolvedHostname } = await import("../security/dns-guard.js");
    const result = await validateResolvedHostname(hostname);
    if (!result.ok) {
      throw new Error(`RealtimeSession URL rejected by DNS guard: ${result.reason}`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes("rejected by DNS guard")) {
      throw error;
    }
    // DNS is unavailable in this runtime (browser/edge); the string guard above
    // remains in force and the WebSocket will perform its own resolution.
  }
}

export interface RealtimeSessionConfig {
  provider: "openai" | "google" | "xai";
  model: string;
  apiKey: string;
  baseUrl?: string;
  /** Allow plain `ws://` (and `http://`) endpoints. Defaults to false. */
  allowInsecure?: boolean;
  audioFormat?: "pcm16" | "g711_ulaw" | "g711_alaw";
  voice?: string;
  instructions?: string;
  temperature?: number;
  maxOutputTokens?: number;
  tools?: Array<{ name: string; description: string; parameters: Record<string, unknown> }>;
}

export type RealtimeEvent =
  | { type: "connected"; sessionId: string }
  | { type: "disconnected"; reason?: string }
  | { type: "text"; text: string; done: boolean }
  | { type: "audio"; data: ArrayBuffer; done: boolean }
  | { type: "tool_call"; name: string; arguments: Record<string, unknown>; callId: string }
  | { type: "tool_result"; callId: string; result: unknown }
  | { type: "error"; error: Error }
  | { type: "latency"; ttsMs: number; sttMs: number; llmMs: number };

export type RealtimeEventHandler = (event: RealtimeEvent) => void;

export class RealtimeSession {
  private _config: RealtimeSessionConfig;
  private _ws: any = null;
  private _handlers = new Map<string, RealtimeEventHandler[]>();
  private _sessionId: string | null = null;
  private _connected = false;

  constructor(config: RealtimeSessionConfig) {
    this._config = { audioFormat: "pcm16", voice: "alloy", temperature: 0.8, ...config };
  }

  async connect(): Promise<void> {
    const WebSocket = (globalThis as any).WebSocket;
    if (!WebSocket) throw new Error("WebSocket not available in this environment");

    const baseUrl = this._config.baseUrl ?? this._getBaseUrl();
    // v1.1.0: Validate custom URLs against SSRF guard. Insecure schemes need
    // an explicit opt-in; deriving `allowInsecure` from the URL made the TLS
    // check a no-op.
    if (this._config.baseUrl) {
      const httpsUrl = baseUrl.replace(/^wss:\/\//i, "https://").replace(/^ws:\/\//i, "http://");
      const guard = validateBaseUrl(httpsUrl, { allowInsecure: this._config.allowInsecure === true });
      if (!guard.ok) {
        throw new Error(`RealtimeSession URL rejected by SSRF guard: ${guard.reason}`);
      }
    }
    const target = new URL(baseUrl);
    await assertRealtimeDnsAllowed(target.hostname.replace(/^\[|\]$/g, ""), this._config);
    target.searchParams.set("model", this._config.model);
    this._ws = new WebSocket(target.toString());

    let rejectConnect: ((error: Error) => void) | undefined;

    this._ws.onopen = () => {
      this._connected = true;
      this._send({
        type: "session.update",
        session: {
          model: this._config.model,
          modalities: ["text", "audio"],
          instructions: this._config.instructions ?? "You are a helpful assistant.",
          voice: this._config.voice,
          input_audio_format: this._config.audioFormat,
          output_audio_format: this._config.audioFormat,
          input_audio_transcription: { model: "whisper-1" },
          turn_detection: { type: "server_vad" },
          temperature: this._config.temperature,
          max_response_output_tokens: this._config.maxOutputTokens ?? "inf",
          tools: this._config.tools ?? [],
        },
      });
    };

    this._ws.onmessage = (event: any) => {
      // An exception escaping an EventTarget listener can terminate the Node
      // process, so a single malformed frame must never throw out of here.
      try {
        const data = event?.data;
        const text = typeof data === "string"
          ? data
          : data instanceof ArrayBuffer
            ? new TextDecoder().decode(data)
            : typeof data?.toString === "function"
              ? data.toString()
              : "";
        if (!text) throw new Error("Unsupported WebSocket frame type");
        this._handleMessage(JSON.parse(text));
      } catch (err) {
        this._emit({ type: "error", error: err instanceof Error ? err : new Error(String(err)) });
      }
    };
    this._ws.onerror = (error: any) => {
      const err = new Error(error?.message ?? "WebSocket error");
      this._emit({ type: "error", error: err });
      rejectConnect?.(err);
    };
    this._ws.onclose = (event: any) => {
      this._connected = false;
      this._emit({ type: "disconnected", reason: event.reason });
      rejectConnect?.(new Error(`WebSocket closed: ${event?.reason || "unknown"}`));
    };

    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(check);
        fn();
      };

      const timer = setTimeout(() => {
        finish(() => reject(new Error("RealtimeSession connection timeout after 30000ms")));
      }, 30000);
      const check = setInterval(() => {
        if (this._connected) finish(() => resolve());
      }, 50);
      rejectConnect = (error) => finish(() => reject(error));
    });
  }

  async sendAudio(data: ArrayBuffer): Promise<void> {
    if (!this._connected) throw new Error("Not connected");
    this._send({ type: "input_audio_buffer.append", audio: this._arrayBufferToBase64(data) });
  }

  async sendText(text: string): Promise<void> {
    if (!this._connected) throw new Error("Not connected");
    this._send({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
    this._send({ type: "response.create" });
  }

  async sendToolResult(callId: string, result: unknown): Promise<void> {
    if (!this._connected) throw new Error("Not connected");
    this._send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: callId, output: typeof result === "string" ? result : JSON.stringify(result) } });
    this._send({ type: "response.create" });
  }

  async close(): Promise<void> {
    if (this._ws) { this._ws.close(); this._ws = null; }
    this._connected = false;
  }

  on(event: string, handler: RealtimeEventHandler): void {
    if (!this._handlers.has(event)) this._handlers.set(event, []);
    this._handlers.get(event)!.push(handler);
  }

  off(event: string, handler: RealtimeEventHandler): void {
    const handlers = this._handlers.get(event);
    if (handlers) { const idx = handlers.indexOf(handler); if (idx !== -1) handlers.splice(idx, 1); }
  }

  get connected(): boolean { return this._connected; }

  private _getBaseUrl(): string {
    switch (this._config.provider) {
      case "openai": return "wss://api.openai.com/v1/realtime";
      case "google": return "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
      case "xai": return "wss://api.x.ai/v1/realtime";
      default: throw new Error(`Unsupported provider: ${this._config.provider}`);
    }
  }

  private _send(data: Record<string, unknown>): void {
    if (this._ws?.readyState === 1) this._ws.send(JSON.stringify(data));
  }

  private _handleMessage(data: Record<string, unknown>): void {
    switch (data.type) {
      case "session.created":
        this._sessionId = (data.session as any)?.id ?? "unknown";
        this._emit({ type: "connected", sessionId: this._sessionId ?? "unknown" });
        break;
      case "session.deleted": this._connected = false; break;
      case "response.text.delta": this._emit({ type: "text", text: (data.delta as string) ?? "", done: false }); break;
      case "response.text.done": this._emit({ type: "text", text: "", done: true }); break;
      case "response.audio.delta": this._emit({ type: "audio", data: this._base64ToArrayBuffer((data.delta as string) ?? ""), done: false }); break;
      case "response.audio.done": this._emit({ type: "audio", data: new ArrayBuffer(0), done: true }); break;
      case "response.function_call_arguments.done":
        this._emit({ type: "tool_call", name: (data.name as string) ?? "", arguments: JSON.parse((data.arguments as string) ?? "{}"), callId: (data.call_id as string) ?? "" });
        break;
      case "error": this._emit({ type: "error", error: new Error((data.error as any)?.message ?? "Unknown error") }); break;
    }
  }

  private _emit(event: RealtimeEvent): void {
    for (const handler of this._handlers.get(event.type) ?? []) handler(event);
    for (const handler of this._handlers.get("*") ?? []) handler(event);
  }

  private _arrayBufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  private _base64ToArrayBuffer(base64: string): ArrayBuffer {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }
}
