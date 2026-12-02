import { createHash, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "@/core/DomainError";
import { SubmissionCheck } from "@/features/forms/SubmissionCheck";
import {
  CHECK_LIFETIME_MS,
  CHECK_MIN_FILL_MS,
  leadingZeroBits,
  proofInput,
  type SubmissionChallenge,
} from "@/features/forms/submission_check_rules";

/* Invisible spam checks on public form responses: hidden field, fill time, work. */

const secret = "synthetic-form-check-secret-0123456789abcdef";
const formId = randomUUID();
const eventId = randomUUID();

function proofFor(challenge: SubmissionChallenge, wanted = true): string {
  for (let counter = 0; ; counter += 1) {
    const digest = createHash("sha256")
      .update(proofInput(challenge.token, String(counter)))
      .digest();
    if (leadingZeroBits(digest) >= challenge.difficulty === wanted)
      return String(counter);
  }
}

function setup() {
  let now = 1_800_000_000_000;
  const report = vi.fn<(line: string) => void>();
  const check = new SubmissionCheck(secret, () => now, report);
  const advance = (ms: number) => {
    now += ms;
  };
  return { check, report, advance };
}

function response(requestId = randomUUID()) {
  return {
    versionId: randomUUID(),
    requestId,
    answers: { name: "Synthetic visitor", message: "Synthetic message" },
  };
}

function answered(
  body: ReturnType<typeof response>,
  challenge: SubmissionChallenge,
  extra = "",
) {
  return {
    ...body,
    check: { token: challenge.token, proof: proofFor(challenge), extra },
  };
}

function refused(run: () => unknown) {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    const { code, status, message } = error as DomainError;
    // One answer for every failed check, so none is revealed.
    expect({ code, status, message }).toEqual({
      code: "SUBMISSION_CHECK_FAILED",
      status: 400,
      message: "Please try again.",
    });
    return;
  }
  throw new Error("The response was accepted.");
}

describe("C05 form spam checks", () => {
  it("accepts a person's response and passes it on without the check", () => {
    const { check, advance } = setup();
    const body = response();
    const challenge = check.issue("form", formId, body.requestId);
    expect(challenge.difficulty).toBeGreaterThanOrEqual(12);
    advance(CHECK_MIN_FILL_MS + 20_000);
    expect(check.take("form", formId, answered(body, challenge))).toEqual(body);
  });

  it("refuses a filled hidden field", () => {
    const { check, advance } = setup();
    const body = response();
    const challenge = check.issue("form", formId, body.requestId);
    advance(60_000);
    refused(() =>
      check.take("form", formId, answered(body, challenge, "https://spam")),
    );
  });

  it("refuses a response sent too fast or with an expired challenge", () => {
    const { check, advance } = setup();
    const body = response();
    const challenge = check.issue("form", formId, body.requestId);
    advance(CHECK_MIN_FILL_MS - 1);
    refused(() => check.take("form", formId, answered(body, challenge)));
    advance(CHECK_LIFETIME_MS);
    refused(() => check.take("form", formId, answered(body, challenge)));
  });

  it("refuses a wrong proof, a missing check and a changed challenge", () => {
    const { check, advance } = setup();
    const body = response();
    const challenge = check.issue("form", formId, body.requestId);
    advance(60_000);
    refused(() =>
      check.take("form", formId, {
        ...body,
        check: { token: challenge.token, proof: proofFor(challenge, false) },
      }),
    );
    refused(() => check.take("form", formId, body));
    refused(() => check.take("form", formId, null));
    // An earlier issue time, re-signed by nobody, is not accepted.
    const [payload, signature] = challenge.token.split(".");
    const forged = JSON.parse(Buffer.from(payload, "base64url").toString());
    const token = `${Buffer.from(JSON.stringify({ ...forged, d: 1 })).toString("base64url")}.${signature}`;
    refused(() =>
      check.take("form", formId, answered(body, { token, difficulty: 1 })),
    );
  });

  it("uses each challenge for one response key on one form only", () => {
    const { check, advance } = setup();
    const body = response();
    const challenge = check.issue("form", formId, body.requestId);
    advance(60_000);
    expect(check.take("form", formId, answered(body, challenge))).toEqual(body);
    // Reused for a new response, another form or a registration: refused.
    refused(() => check.take("form", formId, answered(response(), challenge)));
    refused(() => check.take("form", randomUUID(), answered(body, challenge)));
    refused(() =>
      check.take("registration", formId, answered(body, challenge)),
    );
  });

  it("checks event registration per event", () => {
    const { check, advance } = setup();
    const body = response();
    const challenge = check.issue("registration", eventId, body.requestId);
    advance(60_000);
    expect(
      check.take("registration", eventId, answered(body, challenge)),
    ).toEqual(body);
    refused(() => check.take("form", eventId, answered(body, challenge)));
  });

  it("lets a retried response through with a fresh check for the same key", () => {
    // Replay stays with the unique response key: the service returns the
    // earlier receipt for the same answers and refuses different ones.
    const { check, advance } = setup();
    const body = response();
    const first = check.issue("form", formId, body.requestId);
    advance(CHECK_LIFETIME_MS + 1);
    refused(() => check.take("form", formId, answered(body, first)));
    const fresh = check.issue("form", formId, body.requestId);
    advance(CHECK_MIN_FILL_MS);
    expect(check.take("form", formId, answered(body, fresh))).toEqual(body);
    expect(check.take("form", formId, answered(body, fresh))).toEqual(body);
  });

  it("logs counts only, at most once a minute", () => {
    const { check, report, advance } = setup();
    const body = response();
    const challenge = check.issue("form", formId, body.requestId);
    refused(() => check.take("form", formId, answered(body, challenge)));
    advance(1_000);
    refused(() =>
      check.take("form", formId, answered(body, challenge, "synthetic")),
    );
    expect(report).toHaveBeenCalledTimes(1);
    advance(60_000);
    refused(() => check.take("form", formId, body));
    expect(report).toHaveBeenCalledTimes(2);
    const lines = report.mock.calls.map(([line]) => JSON.parse(line));
    expect(lines).toEqual([
      {
        event: "form_submissions_refused",
        hiddenField: 0,
        timing: 1,
        challenge: 0,
      },
      {
        event: "form_submissions_refused",
        hiddenField: 1,
        timing: 0,
        challenge: 1,
      },
    ]);
    const logged = JSON.stringify(report.mock.calls);
    for (const value of [body.requestId, formId, "synthetic", challenge.token])
      expect(logged).not.toContain(value);
  });
});

describe("C05 form spam checks at the submission routes", () => {
  const submit = vi.fn(async () => ({ id: randomUUID(), duplicate: false }));
  const register = vi.fn(async () => ({ id: randomUUID(), duplicate: true }));
  const consume = vi.fn(async () => undefined);
  let now = 1_800_000_000_000;
  const check = new SubmissionCheck(
    secret,
    () => now,
    () => undefined,
  );

  async function routes() {
    vi.resetModules();
    vi.doMock("@/core/config", async () =>
      (await import("../support/config")).boundaryConfig(),
    );
    vi.doMock("@/composition/services", () => ({
      services: {
        limiter: { consume },
        submissions: { submit },
        registrations: { register },
        submissionCheck: check,
      },
    }));
    // The content generation guard has its own tests; this one reads the database.
    vi.doMock("@/core/content/request_generation", () => ({
      requireContentGeneration: async () => undefined,
    }));
    vi.doMock("@/core/auth/actor", () => ({
      getActor: async () => ({ userId: randomUUID() }),
    }));
    return {
      submit: (await import("../../src/app/api/forms/[id]/submit/route")).POST,
      register: (
        await import("../../src/app/api/events/[id]/registration/route")
      ).POST,
      challenge: (await import("../../src/app/api/forms/check/route")).GET,
    };
  }
  const post = (path: string, body: unknown) =>
    new Request(`http://127.0.0.1:3000${path}`, {
      method: "POST",
      headers: {
        origin: "http://127.0.0.1:3000",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });

  afterEach(() => {
    vi.clearAllMocks();
    vi.doUnmock("@/core/auth/actor");
    vi.doUnmock("@/core/content/request_generation");
  });

  it("issues no-store challenges and accepts only checked responses", async () => {
    const route = await routes();
    const body = response();
    const issued = await route.challenge(
      new Request(
        `http://127.0.0.1:3000/api/forms/check?form=${formId}&request=${body.requestId}`,
      ),
    );
    expect(issued.status).toBe(200);
    expect(issued.headers.get("cache-control")).toBe("no-store");
    const challenge = (await issued.json()) as SubmissionChallenge;
    const malformed = await route.challenge(
      new Request("http://127.0.0.1:3000/api/forms/check?form=x&request=y"),
    );
    expect(malformed.status).toBe(400);

    now += 10_000;
    const accepted = await route.submit(
      post(`/api/forms/${formId}/submit`, answered(body, challenge)),
      { params: Promise.resolve({ id: formId }) },
    );
    expect(accepted.status).toBe(201);
    expect(submit).toHaveBeenCalledWith(expect.anything(), formId, body);

    const bot = await route.submit(
      post(`/api/forms/${formId}/submit`, answered(body, challenge, "x")),
      { params: Promise.resolve({ id: formId }) },
    );
    expect(bot.status).toBe(400);
    expect(await bot.json()).toEqual({ error: "Please try again." });
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("checks event registration before it reaches the service", async () => {
    const route = await routes();
    const body = response();
    const issued = await route.challenge(
      new Request(
        `http://127.0.0.1:3000/api/forms/check?event=${eventId}&request=${body.requestId}`,
      ),
    );
    const challenge = (await issued.json()) as SubmissionChallenge;
    const tooFast = await route.register(
      post(`/api/events/${eventId}/registration`, answered(body, challenge)),
      { params: Promise.resolve({ id: eventId }) },
    );
    expect(tooFast.status).toBe(400);
    expect(register).not.toHaveBeenCalled();
    now += 10_000;
    const accepted = await route.register(
      post(`/api/events/${eventId}/registration`, answered(body, challenge)),
      { params: Promise.resolve({ id: eventId }) },
    );
    expect(accepted.status).toBe(200);
    expect(register).toHaveBeenCalledWith(expect.anything(), eventId, body);
  });
});
