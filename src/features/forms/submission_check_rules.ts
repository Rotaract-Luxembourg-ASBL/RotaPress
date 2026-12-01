/*
 * Spam checks shared by the server and the visitor's browser. A public form
 * receives a signed challenge for one response key; the browser proves a small
 * amount of SHA-256 work while the person types. Nothing here is secret.
 */

/** Leading zero bits: about 8,000 hashes, a fraction of a second on a phone. */
export const CHECK_DIFFICULTY = 13;
/** A response sent sooner after its challenge was issued is refused. */
export const CHECK_MIN_FILL_MS = 3_000;
/** Challenges older than this are refused; the browser fetches a new one. */
export const CHECK_LIFETIME_MS = 2 * 60 * 60 * 1000;
/** One calm answer for every failed check, so none is revealed. */
export const CHECK_REFUSED_MESSAGE = "Please try again.";

/** Contact forms are checked per form, event registration per event. */
export const checkTargets = ["form", "registration"] as const;
export type CheckTarget = (typeof checkTargets)[number];

export type SubmissionChallenge = { token: string; difficulty: number };

/** Sent with a response as `check`; `extra` is the field people never see. */
export type SubmissionCheckAnswer = {
  token: string;
  proof: string;
  extra: string;
};

export function proofInput(token: string, proof: string): string {
  return `${token}:${proof}`;
}

export function leadingZeroBits(digest: Uint8Array): number {
  let bits = 0;
  for (const byte of digest) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    return bits + Math.clz32(byte) - 24;
  }
  return bits;
}
