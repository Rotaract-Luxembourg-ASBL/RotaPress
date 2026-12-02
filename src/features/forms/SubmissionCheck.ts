import "server-only";
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import { DomainError } from "../../core/DomainError";
import {
  CHECK_DIFFICULTY,
  CHECK_LIFETIME_MS,
  CHECK_MIN_FILL_MS,
  CHECK_REFUSED_MESSAGE,
  checkTargets,
  leadingZeroBits,
  proofInput,
  type CheckTarget,
  type SubmissionChallenge,
} from "./submission_check_rules";

const payloadSchema = z
  .object({
    v: z.literal(1),
    k: z.enum(checkTargets),
    s: z.uuid(),
    r: z.uuid(),
    t: z.number().int().nonnegative(),
    d: z.number().int().min(1).max(32),
    n: z.string().max(32),
  })
  .strict();

// Only the response key and the check are read here; the service validates the rest.
const envelopeSchema = z.looseObject({
  requestId: z.uuid(),
  check: z
    .object({
      token: z.string().max(512),
      proof: z.string().regex(/^\d{1,12}$/),
      extra: z.string().max(500).optional(),
    })
    .strict(),
});

type Reason = "field" | "timing" | "token";

/**
 * Invisible bot checks for public form responses: a field people never see,
 * a minimum fill time and a small proof of work. Challenges are signed and
 * stateless. Each one names a single response key, and the unique response key
 * per form makes it single-use: sending it again is the existing replay.
 */
export class SubmissionCheck {
  private readonly key: Buffer;
  private refused: Record<Reason, number> = { field: 0, timing: 0, token: 0 };
  private reportedAt = Number.NEGATIVE_INFINITY;

  constructor(
    secret: string,
    private readonly now: () => number = Date.now,
    private readonly report: (line: string) => void = (line) =>
      console.warn(line),
  ) {
    this.key = createHmac("sha256", secret)
      .update("rotapress:form-submission-check:v1")
      .digest();
  }

  issue(
    target: CheckTarget,
    subjectId: string,
    requestId: string,
  ): SubmissionChallenge {
    const payload = payloadSchema.parse({
      v: 1,
      k: target,
      s: subjectId,
      r: requestId,
      t: this.now(),
      d: CHECK_DIFFICULTY,
      n: randomBytes(12).toString("base64url"),
    });
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    return { token: `${body}.${this.sign(body)}`, difficulty: payload.d };
  }

  /** Returns the response without its check, or refuses with one plain message. */
  take(target: CheckTarget, subjectId: string, input: unknown): unknown {
    const envelope = envelopeSchema.safeParse(input);
    if (!envelope.success) return this.refuse("token");
    const { check, ...response } = envelope.data;
    if (check.extra) return this.refuse("field");
    const payload = this.payload(check.token);
    if (
      !payload ||
      payload.k !== target ||
      payload.s !== subjectId ||
      payload.r !== envelope.data.requestId
    )
      return this.refuse("token");
    const age = this.now() - payload.t;
    if (age < CHECK_MIN_FILL_MS || age > CHECK_LIFETIME_MS)
      return this.refuse("timing");
    const digest = createHash("sha256")
      .update(proofInput(check.token, check.proof))
      .digest();
    if (leadingZeroBits(digest) < payload.d) return this.refuse("token");
    return response;
  }

  private payload(token: string) {
    const [body, signature, extra] = token.split(".");
    if (!body || !signature || extra !== undefined) return null;
    const expected = Buffer.from(this.sign(body));
    const presented = Buffer.from(signature);
    if (
      expected.length !== presented.length ||
      !timingSafeEqual(expected, presented)
    )
      return null;
    try {
      const parsed = payloadSchema.safeParse(
        JSON.parse(Buffer.from(body, "base64url").toString("utf8")),
      );
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  private sign(body: string): string {
    return createHmac("sha256", this.key).update(body).digest("base64url");
  }

  // Counts only, at most once a minute: no answers, addresses or keys.
  private refuse(reason: Reason): never {
    this.refused[reason] += 1;
    const now = this.now();
    if (now - this.reportedAt >= 60_000) {
      const { field, timing, token } = this.refused;
      this.report(
        JSON.stringify({
          event: "form_submissions_refused",
          hiddenField: field,
          timing,
          challenge: token,
        }),
      );
      this.refused = { field: 0, timing: 0, token: 0 };
      this.reportedAt = now;
    }
    throw new DomainError(
      "SUBMISSION_CHECK_FAILED",
      CHECK_REFUSED_MESSAGE,
      400,
    );
  }
}
