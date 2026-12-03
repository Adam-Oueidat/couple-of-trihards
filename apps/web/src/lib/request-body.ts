/**
 * Request bodies read with a size limit.
 *
 * `request.json()` and `request.formData()` buffer the whole body before
 * anything looks at it, and Next applies no body limit to route handlers, so
 * one request without a Content-Length (or with a false one) could hold as
 * much memory as it liked in the one process every athlete shares. These read
 * the stream themselves and stop at the limit.
 */

/** Enough for the largest JSON any route takes (a chat turn, a hand-edited draft). */
export const MAX_JSON_BYTES = 1_000_000;

/** For routes an unsigned-in caller can reach: their bodies are a few fields. */
export const MAX_ANON_JSON_BYTES = 8_000;

export class BodyTooLargeError extends Error {
  constructor(readonly limit: number) {
    super(`Request body is larger than ${limit} bytes`);
    this.name = "BodyTooLargeError";
  }
}

/** The raw body, refused as soon as it passes `maxBytes`. */
export async function readBody(request: Request, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new BodyTooLargeError(maxBytes);
  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new BodyTooLargeError(maxBytes);
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    body.set(c, offset);
    offset += c.byteLength;
  }
  return body;
}

/**
 * The body parsed as JSON. Throws like `request.json()` does on a malformed
 * body, and with BodyTooLargeError past the limit, so a caller's existing
 * `.catch(() => null)` treats both as a bad request.
 */
// `any`, like request.json(): every caller validates the shape itself.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readJson(request: Request, maxBytes: number = MAX_JSON_BYTES): Promise<any> {
  const body = await readBody(request, maxBytes);
  return JSON.parse(new TextDecoder().decode(body));
}

/** Multipart form data, parsed only after the body is known to fit. */
export async function readFormData(request: Request, maxBytes: number): Promise<FormData> {
  const body = await readBody(request, maxBytes);
  return new Response(body, {
    headers: { "content-type": request.headers.get("content-type") ?? "" },
  }).formData();
}
