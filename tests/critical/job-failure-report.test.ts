import { describe, expect, it } from "vitest";
import {
  jobFailureMessage,
  unexpectedJobOutput,
} from "../browser/job-failure";

/* Browser journeys explain a failed local job run without its environment. */

const environment = {
  DATABASE_URL:
    "mariadb://rotapress_app:synthetic-runtime-password@127.0.0.1:53306/rotapress_test",
  BETTER_AUTH_SECRET: "a1".repeat(32),
  INTEGRATION_ENCRYPTION_KEY: "b2".repeat(32),
  APP_URL: "http://127.0.0.1:3001",
  LUMA_FIXTURE_ORIGIN: "http://127.0.0.1:41234",
};
const secrets = [
  "synthetic-runtime-password",
  "a1a1a1a1a1a1",
  "b2b2b2b2b2b2",
  "127.0.0.1",
  "person@example.test",
  "rotapress_test",
];

describe("C09 local job failures in browser journeys", () => {
  it("names the exit code and last job and redacts the last line", () => {
    const message = jobFailureMessage(
      {
        code: 1,
        killed: false,
        signal: null,
        cmd: `node scripts/jobs.ts ${environment.DATABASE_URL}`,
        stdout:
          '{"event":"automation_exports_expired","processed":0}\n{"event":"media_uploads_expired","processed":0}\n',
        stderr: `Error: Failed query: select "id" from "user" where "email" = $1 params: person@example.test\n    at ${environment.DATABASE_URL} ${environment.BETTER_AUTH_SECRET} ${environment.INTEGRATION_ENCRYPTION_KEY}\n`,
      },
      environment,
      30,
    );
    expect(message).toContain("exit code 1");
    expect(message).toContain("last job reported: media_uploads_expired");
    for (const secret of secrets) expect(message).not.toContain(secret);
  });

  it("reports a stopped command, a refused start and unexpected output", () => {
    expect(
      jobFailureMessage(
        { code: null, killed: true, signal: "SIGTERM", stdout: "", stderr: "" },
        environment,
        30,
      ),
    ).toBe(
      "The project job command failed: stopped after 30 s; last job reported: none; last line: (no output)",
    );
    expect(jobFailureMessage({ code: "ENOENT" }, environment, 30)).toContain(
      "not started (ENOENT)",
    );
    const unexpected = unexpectedJobOutput(
      `warning for person@example.test at ${environment.APP_URL} key ${environment.BETTER_AUTH_SECRET}`,
      environment,
    );
    for (const secret of secrets) expect(unexpected).not.toContain(secret);
  });

  it("keeps job names and error codes and names an output overflow", () => {
    const failed = jobFailureMessage(
      {
        code: 1,
        stdout: '{"event":"luma_reconciliations_processed","processed":1}\n',
        stderr: `{"event":"jobs_failed","code":"JOB_RUN_UNAVAILABLE","after":"luma_reconciliations_processed","reason":"ERR_CHILD_PROCESS_STDIO_MAXBUFFER"} ${environment.BETTER_AUTH_SECRET} ${"Zx9".repeat(10)}\n`,
      },
      environment,
      30,
    );
    expect(failed).toContain("last job reported: luma_reconciliations_processed");
    expect(failed).toContain('"after":"luma_reconciliations_processed"');
    expect(failed).toContain('"reason":"ERR_CHILD_PROCESS_STDIO_MAXBUFFER"');
    expect(failed).not.toContain("Zx9Zx9");
    for (const secret of secrets) expect(failed).not.toContain(secret);
    expect(
      jobFailureMessage(
        { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", killed: true, signal: "SIGTERM" },
        environment,
        30,
      ),
    ).toContain("stopped: output over the buffer limit (ERR_CHILD_PROCESS_STDIO_MAXBUFFER)");
  });
});
