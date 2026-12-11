/**
 * @hilbras/sdk — fal.ai video adapter
 *
 * Videos are a job, not a response. fal's queue API is:
 *
 *   POST https://queue.fal.run/fal-ai/<model>      -> { request_id, status_url? }
 *   GET  .../requests/<id>/status                  -> { status: "IN_QUEUE" | ... }
 *   GET  .../requests/<id>                         -> { video: { url, ... } }
 *
 * The status values and the `video` envelope are taken from the upstream
 * provider source, not from documentation prose. `IN_QUEUE` and `IN_PROGRESS`
 * both mean "keep waiting"; anything the provider adds later is treated as
 * still-running rather than as success, so an unknown status cannot silently
 * return an empty result.
 */
import type { Transport } from "../transport/transport.js";
import type { ProviderConfig } from "../types/providers.js";
import type { AdapterConfig } from "../types/adapter.js";
import type { VideoParams, VideoResult } from "../types/multi-modal.js";
import { ProviderRequestError } from "../errors/index.js";
import { pollJob } from "../utils/job-poll.js";

interface FalQueueSubmit {
  request_id?: string | null;
  status_url?: string | null;
  response_url?: string | null;
}

interface FalStatus {
  status?: string;
}

interface FalVideoEnvelope {
  video?: {
    url?: string;
    width?: number | null;
    height?: number | null;
    duration?: number | null;
    fps?: number | null;
    content_type?: string | null;
  } | null;
}

/** Status values that mean the job is still running. */
const RUNNING = new Set(["IN_QUEUE", "IN_PROGRESS", "QUEUED", "STARTING"]);

export class FalVideoAdapter {
  readonly id = "fal-video";

  private readonly _provider: ProviderConfig;
  private readonly _transport: Transport;

  constructor({ provider, transport }: AdapterConfig) {
    this._provider = provider;
    this._transport = transport;
  }

  async generateVideo(params: VideoParams): Promise<VideoResult> {
    /*
     * The model id is the fal path segment (`fal-ai/luma-dream-machine`). It
     * contains a slash, which must stay a path separator — `encodeURIComponent`
     * would turn it into `%2F` and hit a 404.
     */
    const model = params.model.replace(/^\/+/, "");
    const submitUrl = `https://queue.fal.run/${model}`;

    const body: Record<string, unknown> = { prompt: params.prompt };
    if (params.durationSeconds != null) body.duration = params.durationSeconds;
    if (params.aspectRatio) body.aspect_ratio = params.aspectRatio;
    if (params.seed != null) body.seed = params.seed;

    const submitted = await this._transport.request(submitUrl, {
      method: "POST",
      headers: this._headers(),
      body: JSON.stringify(body),
      signal: params.signal,
    });

    if (!submitted.ok) {
      const text = await submitted.text().catch(() => "");
      throw new ProviderRequestError(submitted.status, text, this._provider.name);
    }

    const job = (await submitted.json()) as FalQueueSubmit;
    if (!job.request_id) {
      throw new ProviderRequestError(
        submitted.status,
        `fal accepted the request but returned no request_id: ${JSON.stringify(job)}`,
        this._provider.name,
      );
    }

    const requestId = job.request_id;
    const statusUrl = job.status_url ?? `https://queue.fal.run/${model}/requests/${requestId}/status`;
    const resultUrl = job.response_url ?? `https://queue.fal.run/${model}/requests/${requestId}`;

    const final = await pollJob<FalStatus>({
      what: "fal video generation",
      timeoutMs: params.timeoutMs,
      signal: params.signal,
      check: async (signal) => {
        const res = await this._transport.request(statusUrl, {
          method: "GET",
          headers: this._headers(),
          signal,
        });
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          throw new ProviderRequestError(res.status, text, this._provider.name);
        }
        return (await res.json()) as FalStatus;
      },
      // Only `COMPLETED` finishes. An unknown status keeps polling, so a new
      // intermediate state from fal delays the call rather than corrupting it.
      done: (state) => state.status === "COMPLETED",
      failed: (state) => {
        const status = state.status ?? "";
        if (RUNNING.has(status) || status === "COMPLETED") return null;
        // Anything else is a terminal state we do not recognise; report it with
        // the status the provider gave rather than inventing a reason.
        return status ? `status ${status}` : "no status in the response";
      },
    });

    void final;

    const result = await this._transport.request(resultUrl, {
      method: "GET",
      headers: this._headers(),
      signal: params.signal,
    });
    if (!result.ok) {
      const text = await result.text().catch(() => "");
      throw new ProviderRequestError(result.status, text, this._provider.name);
    }

    const envelope = (await result.json()) as FalVideoEnvelope;
    const video = envelope.video;
    if (!video?.url) {
      // A 200 with no video is the failure mode that would otherwise return an
      // empty result and let a caller think the clip exists.
      throw new ProviderRequestError(
        result.status,
        `fal completed the job but returned no video URL: ${JSON.stringify(envelope).slice(0, 300)}`,
        this._provider.name,
      );
    }

    return {
      url: video.url,
      mimeType: video.content_type ?? "video/mp4",
      durationSeconds: video.duration ?? undefined,
      width: video.width ?? undefined,
      height: video.height ?? undefined,
      fps: video.fps ?? undefined,
      jobId: requestId,
    };
  }

  private _headers(): Record<string, string> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    const auth = this._provider.authentication;
    if (auth.type === "bearer") headers.authorization = `Bearer ${auth.apiKey}`;
    if (auth.type === "header") headers[auth.name] = auth.value;
    return { ...headers, ...(this._provider.extraHeaders ?? {}) };
  }
}
