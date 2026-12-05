/** Upper bound for provider response bodies read into memory. */
export const MAX_RESPONSE_BODY_BYTES = 64 * 1024;

/**
 * Read a response body with a hard byte cap. Provider error bodies (and
 * unexpected success bodies) are attacker-influenced in the threat model and
 * used to be read with an unbounded `res.text()`/`res.json()`.
 */
export async function readTextCapped(
  response: Response,
  maxBytes = MAX_RESPONSE_BODY_BYTES,
): Promise<string> {
  if (!response.body) {
    // Test doubles and older runtimes may only expose text()/json().
    return typeof response.text === "function" ? response.text() : "";
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel().catch(() => {});
      break;
    }
    parts.push(decoder.decode(value, { stream: true }));
  }
  parts.push(decoder.decode());
  return parts.join("");
}

export async function readJsonCapped<T>(
  response: Response,
  maxBytes = MAX_RESPONSE_BODY_BYTES,
): Promise<T> {
  if (!response.body && typeof response.json === "function") {
    return response.json() as Promise<T>;
  }
  return JSON.parse(await readTextCapped(response, maxBytes)) as T;
}
