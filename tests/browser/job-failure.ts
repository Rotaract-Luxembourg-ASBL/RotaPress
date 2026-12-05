/*
 * A safe explanation of a failed local job command for browser journeys. Node's
 * exec errors carry the whole child environment and output, so only the exit
 * status, the last job the command reported and a redacted last line are kept.
 */

const lines = (value: unknown) =>
  typeof value === "string"
    ? value.split(/\r?\n/).filter((line) => line.trim())
    : [];

/** The job events the command printed, by name only. */
function reportedJob(line: string): string | undefined {
  try {
    const event = (JSON.parse(line) as { event?: unknown }).event;
    return typeof event === "string" && /^[a-z_]{1,64}$/.test(event)
      ? event
      : undefined;
  } catch {
    return undefined;
  }
}

/** Snake-case job names and error codes; environment values are removed before. */
const identifier = /^(?:[a-z]+(?:_[a-z0-9]+)+|[A-Z]+(?:_[A-Z0-9]+)+)$/;

/** Removes environment values, credentials, addresses, tokens and query parameters. */
export function redactJobLine(
  line: string,
  environment: Record<string, string | undefined>,
): string {
  let safe = line.replace(/\bparams:.*$/i, "params: [redacted]");
  const secrets = Object.values(environment)
    .filter((value): value is string => typeof value === "string")
    .filter((value) => value.length >= 6)
    .sort((a, b) => b.length - a.length);
  for (const value of secrets) safe = safe.split(value).join("[redacted]");
  safe = safe
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"']+/gi, "[address]")
    .replace(/[^\s@"'<>]+@[^\s@"'<>]+\.[a-z]{2,}/gi, "[email]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, "[address]")
    .replace(/[A-Za-z0-9+/_=-]{24,}/g, (token) =>
      // Job names and error codes such as luma_reconciliations_processed stay.
      identifier.test(token) ? token : "[redacted]",
    );
  return safe.length > 240 ? `${safe.slice(0, 240)}…` : safe;
}

/** Message for a rejected execFile call; never the error itself. */
export function jobFailureMessage(
  error: unknown,
  environment: Record<string, string | undefined>,
  timeoutSeconds: number,
): string {
  const failed = (error ?? {}) as {
    code?: unknown;
    signal?: unknown;
    killed?: unknown;
    stdout?: unknown;
    stderr?: unknown;
  };
  const code =
    typeof failed.code === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(failed.code)
      ? failed.code
      : undefined;
  const status =
    typeof failed.code === "number"
      ? `exit code ${failed.code}`
      : code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
        ? `stopped: output over the buffer limit (${code})`
        : code
          ? `not started (${code})`
          : failed.killed === true
            ? `stopped after ${timeoutSeconds} s`
            : `signal ${typeof failed.signal === "string" ? failed.signal : "unknown"}`;
  const finished =
    lines(failed.stdout).map(reportedJob).filter(Boolean).at(-1) ?? "none";
  const last = lines(failed.stderr).at(-1) ?? lines(failed.stdout).at(-1);
  return (
    `The project job command failed: ${status}; last job reported: ${finished}; ` +
    `last line: ${last ? redactJobLine(last, environment) : "(no output)"}`
  );
}

/** Message for output that is not a job report, redacted the same way. */
export function unexpectedJobOutput(
  line: string,
  environment: Record<string, string | undefined>,
): string {
  return `The project job command printed an unexpected line: ${redactJobLine(line, environment)}`;
}
