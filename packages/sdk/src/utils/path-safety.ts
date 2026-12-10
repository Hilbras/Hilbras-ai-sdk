import { RequestValidationError } from "../errors/index.js";

/**
 * Validate an identifier before interpolating it into a URL path.
 *
 * Encoding is not an option for provider model ids: Bedrock uses `:` (for
 * example `anthropic.claude-3-5-sonnet-20241022-v2:0`), Vertex uses `@`
 * (`claude-3-5-sonnet@20240620`) and Fireworks uses `/`. Percent-encoding those
 * turns a valid request into a 404. Validate the charset instead: it still
 * blocks CR/LF, `?`, `#`, spaces and percent-encoding tricks used to smuggle a
 * different path.
 */
export function safePathSegment(value: string, label = "identifier"): string {
  if (value.length === 0 || value === "." || value === "..") {
    throw new RequestValidationError(`${label} is not a valid path segment`);
  }
  if (!/^[A-Za-z0-9._:@/-]+$/.test(value)) {
    throw new RequestValidationError(
      `${label} contains characters that are unsafe in a URL path`,
    );
  }
  // `/` is legitimate inside a provider id (Fireworks uses path-like ids), but
  // a leading slash or a `.`/`..` segment escapes the intended URL prefix:
  // `../admin` normalizes to `/admin/...` on the same host (audit hardening).
  if (value.startsWith("/")) {
    throw new RequestValidationError(`${label} must not start with "/"`);
  }
  if (value.split("/").some((segment) => segment === "." || segment === "..")) {
    throw new RequestValidationError(`${label} must not contain "." or ".." path segments`);
  }
  return value;
}
