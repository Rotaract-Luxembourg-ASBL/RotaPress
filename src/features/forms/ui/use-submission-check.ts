import { useCallback, useRef } from "react";
import { request } from "@/ui/api";
import {
  CHECK_LIFETIME_MS,
  CHECK_MIN_FILL_MS,
  leadingZeroBits,
  proofInput,
  type CheckTarget,
  type SubmissionChallenge,
} from "../submission_check_rules";

type Solved = { token: string; proof: string; receivedAt: number };
type Pending = { requestId: string; work: Promise<Solved> };

// Digests run in parallel batches; the page stays responsive while people type.
const BATCH = 64;
// A challenge this close to expiry is replaced before sending.
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

async function solve(challenge: SubmissionChallenge): Promise<string> {
  const encoder = new TextEncoder();
  for (let start = 0; ; start += BATCH) {
    const digests = await Promise.all(
      Array.from({ length: BATCH }, (_, offset) =>
        crypto.subtle.digest(
          "SHA-256",
          encoder.encode(proofInput(challenge.token, String(start + offset))),
        ),
      ),
    );
    const found = digests.findIndex(
      (digest) =>
        leadingZeroBits(new Uint8Array(digest)) >= challenge.difficulty,
    );
    if (found >= 0) return String(start + found);
  }
}

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));

/**
 * Fetches and solves the spam-check challenge for one response key in the
 * background, so the visitor never sees a puzzle. Sending waits until the
 * minimum fill time has passed, which a person typing never notices.
 */
export function useSubmissionCheck(target: CheckTarget, subjectId: string) {
  const pending = useRef<Pending | null>(null);

  const start = useCallback(
    (requestId: string) => {
      const work = (async () => {
        const query = new URLSearchParams({
          [target === "form" ? "form" : "event"]: subjectId,
          request: requestId,
        });
        const challenge = await request<SubmissionChallenge>(
          `/api/forms/check?${query}`,
        );
        const receivedAt = Date.now();
        return {
          token: challenge.token,
          proof: await solve(challenge),
          receivedAt,
        };
      })();
      // A failed fetch is retried when the response is sent.
      work.catch(() => undefined);
      pending.current = { requestId, work };
      return work;
    },
    [target, subjectId],
  );

  const prepare = useCallback(
    async (requestId: string): Promise<{ token: string; proof: string }> => {
      const current =
        pending.current?.requestId === requestId
          ? pending.current.work
          : start(requestId);
      let solved = await current.catch(() => null);
      if (
        !solved ||
        Date.now() - solved.receivedAt > CHECK_LIFETIME_MS - REFRESH_MARGIN_MS
      )
        solved = await start(requestId);
      await pause(solved.receivedAt + CHECK_MIN_FILL_MS + 250 - Date.now());
      return { token: solved.token, proof: solved.proof };
    },
    [start],
  );

  return { start, prepare };
}
