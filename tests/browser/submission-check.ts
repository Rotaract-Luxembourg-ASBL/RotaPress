import { createHash } from "node:crypto";
import { expect, type APIRequestContext } from "@playwright/test";
import {
  CHECK_MIN_FILL_MS,
  leadingZeroBits,
  proofInput,
  type SubmissionChallenge,
} from "../../src/features/forms/submission_check_rules";

type Target = { form: string } | { event: string };

/**
 * Answers a public form's spam check the way the browser does: fetch the
 * challenge for this response key, solve it and wait the minimum fill time.
 * Several responses can be prepared together to share the wait.
 */
export async function withSubmissionCheck<T extends { requestId: string }>(
  request: APIRequestContext,
  target: Target,
  body: T,
): Promise<T & { check: { token: string; proof: string; extra: string } }> {
  const query = new URLSearchParams({ ...target, request: body.requestId });
  const issued = await request.get(`/api/forms/check?${query}`);
  expect(issued.status()).toBe(200);
  expect(issued.headers()["cache-control"]).toBe("no-store");
  const challenge = (await issued.json()) as SubmissionChallenge;
  const receivedAt = Date.now();
  let proof = 0;
  while (
    leadingZeroBits(
      createHash("sha256")
        .update(proofInput(challenge.token, String(proof)))
        .digest(),
    ) < challenge.difficulty
  )
    proof += 1;
  await new Promise((resolve) =>
    setTimeout(resolve, receivedAt + CHECK_MIN_FILL_MS + 250 - Date.now()),
  );
  return {
    ...body,
    check: { token: challenge.token, proof: String(proof), extra: "" },
  };
}

/** The response as the service sees it, without its spam check. */
export function withoutCheck(posted: unknown): unknown {
  if (!posted || typeof posted !== "object") return posted;
  const { check, ...response } = posted as Record<string, unknown>;
  expect(check).toBeDefined();
  return response;
}
