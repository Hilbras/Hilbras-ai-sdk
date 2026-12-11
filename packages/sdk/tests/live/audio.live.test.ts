/**
 * Live `transcribe()` and `generateSpeech()` conformance.
 *
 * Both are file-in/file-out calls, which is exactly where an adapter can look
 * correct in a mock and still fail against the real API: the multipart shape,
 * the audio MIME handling, and the response envelope are all easy to get subtly
 * wrong.
 *
 * The transcription input is a committed 1-second silent WAV, so the check is
 * "the provider accepted the upload and returned a parseable transcript" rather
 * than "the words match". Speech synthesis asserts bytes came back with a
 * plausible MIME type; transcribing that audio back is a separate manual check.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect } from "vitest";
import { HilbrasClient } from "../../src/index.js";
import { describeLive } from "./harness.js";

const sdkRoot = resolve(import.meta.dirname, "../..");

describeLive("live: transcribe", "transcribe", async (spec) => {
  const client = new HilbrasClient({ policy: { preset: "fast" } });
  client.addProviderFromCatalog(spec.provider, spec.model, process.env[spec.envKey]!, spec.options as never);

  const audio = new Uint8Array(readFileSync(join(sdkRoot, spec.input)));
  expect(audio.byteLength).toBeGreaterThan(44);

  const result = await client.transcribe({
    provider: spec.provider,
    model: spec.model,
    file: audio,
    responseFormat: "json",
  });

  // Silence yields an empty transcript, so the assertion is that the envelope
  // parsed at all — `text` is present and a string. A mis-shaped request fails
  // before this point; a broken parser produces `undefined` here.
  expect(typeof result.text).toBe("string");

  return { textLength: result.text.length, duration: result.duration };
});

describeLive("live: speech", "speech", async (spec) => {
  const client = new HilbrasClient({ policy: { preset: "fast" } });
  client.addProviderFromCatalog(spec.provider, spec.model, process.env[spec.envKey]!, spec.options as never);

  const result = await client.generateSpeech({
    provider: spec.provider,
    model: spec.model,
    input: spec.input,
    voice: (spec.options?.voice as never) ?? ("alloy" as never),
  });

  // Real audio, not an empty buffer and not a JSON error body.
  expect(result.audio.byteLength).toBeGreaterThan(100);
  // `SpeechResult` reports the requested format rather than a MIME string.
  expect(["mp3", "opus", "aac", "flac", "wav", "pcm"]).toContain(result.format);

  return { bytes: result.audio.byteLength, format: result.format };
});
