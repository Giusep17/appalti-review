import { MAX_REQUEST_BODY_BYTES } from "./constants";
import { PayloadTooLargeError } from "./errors";

/**
 * Reads a JSON request body while strictly enforcing a byte-size ceiling
 * (checks both Content-Length header and actual UTF-8 payload byte count).
 */
export async function readJsonBodyWithLimit(
  request: Request,
  maxBytes: number = MAX_REQUEST_BODY_BYTES,
): Promise<unknown> {
  const clHeader = request.headers.get("content-length");
  if (clHeader !== null) {
    const declared = Number(clHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }

  const text = await request.text();
  const actualBytes = Buffer.byteLength(text, "utf8");
  if (actualBytes > maxBytes) {
    throw new PayloadTooLargeError(maxBytes);
  }
  return JSON.parse(text) as unknown;
}
