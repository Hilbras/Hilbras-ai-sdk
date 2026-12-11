/**
 * @hilbras/sdk — Asynchronous job polling
 *
 * Video generation is not request/response: every provider that offers it
 * returns an id immediately and you poll until the job finishes. That lifecycle
 * is the one thing none of the existing multi-modal adapters had, and it is
 * genuinely different in three ways:
 *
 * 1. **A call can take minutes.** A timeout tuned for a chat completion will
 *    fire long before a 1080p clip exists, so the poll loop has its own deadline.
 * 2. **Failure arrives inside a 200.** The HTTP request succeeds; the *job*
 *    fails. A status check has to read a body field, not the status code.
 * 3. **The work has already been billed.** Cancelling a poll cannot cancel the
 *    charge, so the loop must not be treated as a free cancellation point.
 *
 * Kept separate from any provider so the polling policy — backoff, deadline,
 * cancellation — is written and tested once.
 */

export interface PollOptions<T> {
  /** The operation, for error messages: e.g. "video generation". */
  what: string;
  /** Performs one status check. Must be cheap and idempotent. */
  check: (signal: AbortSignal | undefined) => Promise<T>;
  /** True when the job has finished successfully. */
  done: (state: T) => boolean;
  /** Returns an error message when the job failed, or null while it is still running. */
  failed: (state: T) => string | null;
  /** Total budget for the wait, in milliseconds. Default: 10 minutes. */
  timeoutMs?: number;
  /** First interval between checks, in milliseconds. Default: 1 second. */
  initialIntervalMs?: number;
  /** Ceiling for the interval, in milliseconds. Default: 15 seconds. */
  maxIntervalMs?: number;
  /** Backoff multiplier. Default: 1.5. */
  factor?: number;
  signal?: AbortSignal;
  /** Injected for tests; defaults to `sleep`. */
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** The job did not finish within the deadline. */
export class JobTimeoutError extends Error {
  constructor(
    readonly what: string,
    readonly timeoutMs: number,
  ) {
    super(`${what} did not finish within ${Math.round(timeoutMs / 1000)}s`);
    this.name = "JobTimeoutError";
  }
}

/** The job reported failure. Carries the provider's own message when it gave one. */
export class JobFailedError extends Error {
  constructor(
    readonly what: string,
    readonly detail: string,
  ) {
    super(`${what} failed: ${detail}`);
    this.name = "JobFailedError";
  }
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

/**
 * Polls until `done`, `failed`, the deadline, or cancellation.
 *
 * The first check runs immediately — a fast job should not pay a full interval —
 * and the interval grows by `factor` up to `maxIntervalMs`, so a 5-minute clip
 * does not make 300 requests.
 */
export async function pollJob<T>(options: PollOptions<T>): Promise<T> {
  const {
    what,
    check,
    done,
    failed,
    timeoutMs = 10 * 60_000,
    initialIntervalMs = 1_000,
    maxIntervalMs = 15_000,
    factor = 1.5,
    signal,
    sleepImpl = defaultSleep,
  } = options;

  const deadline = Date.now() + timeoutMs;
  let interval = initialIntervalMs;

  for (;;) {
    if (signal?.aborted) throw signal.reason ?? new Error("aborted");

    const state = await check(signal);

    if (done(state)) return state;

    const failure = failed(state);
    if (failure !== null) throw new JobFailedError(what, failure);

    // Compare against the deadline *after* the check, so a check that consumed
    // the remaining time still gets one final answer instead of being cut off.
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new JobTimeoutError(what, timeoutMs);

    await sleepImpl(Math.min(interval, remaining), signal);
    interval = Math.min(Math.round(interval * factor), maxIntervalMs);
  }
}
