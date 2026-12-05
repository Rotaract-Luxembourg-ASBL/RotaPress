import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The timestamp and digest of a well-formed, current signature header, or null.
 * Needs no secret, so a missing, malformed or stale signature is refused before
 * the database or any limit is touched.
 */
export function freshLumaSignature(header: string | null, now = Date.now()) {
  if (!header || header.length > 200) return null;
  const parts = /^t=(\d{10}),\s*v1=([a-f0-9]{64})$/.exec(header);
  if (!parts) return null;
  const age = now / 1000 - Number(parts[1]);
  if (age > 300 || age < -60) return null;
  return { timestamp: parts[1], digest: Buffer.from(parts[2], "hex") };
}

/** Luma's documented HMAC over the signed timestamp and exact raw request bytes. */
export function verifyLumaWebhook(
  secret: string,
  header: string | null,
  body: Buffer,
  now = Date.now(),
) {
  const signature = freshLumaSignature(header, now);
  if (!signature) return false;
  const expected = createHmac("sha256", secret)
    .update(`${signature.timestamp}.`)
    .update(body)
    .digest();
  return timingSafeEqual(expected, signature.digest);
}
