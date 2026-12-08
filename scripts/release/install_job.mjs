import { randomBytes } from "node:crypto";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { CpanelError } from "./cpanel.mjs";
import { writePrivate } from "./settings.mjs";

/*
 * One installation at a time, shown to the owner step by step. The job runs in the
 * application process that received "Create and install"; its progress is saved in
 * a private file with a heartbeat, so any process (Passenger may run several) can
 * show it, and a job whose process stopped reads as interrupted. The progress file
 * holds step names, sanitized messages and resource names only: never passwords,
 * keys, setup links or email codes.
 */

export const stepLabels = {
  database: "Create the database",
  accounts: "Create the two database accounts",
  permissions: "Set permissions",
  check: "Check the database",
  migrate: "Prepare the tables",
  save: "Save settings",
  email: "Email the setup link to the owner",
  schedule: "Add the scheduled tasks to Cron Jobs",
  // Restoring a backup uploaded to the installer.
  backup: "Check the backup",
  load: "Restore the club's data",
  files: "Restore files and settings",
};
const steps = {
  automatic: ["database", "accounts", "permissions", "check", "migrate", "save", "email"],
  manual: ["check", "migrate", "save", "email"],
  "restore-automatic": ["backup", "database", "accounts", "permissions", "check", "load", "files"],
  "restore-manual": ["backup", "check", "load", "files"],
};
const heartbeatMs = 5_000;
export const staleMs = 45_000;

const keptAdvice = "Anything already created is kept. Try again continues from there, without duplicate accounts or new passwords.";
const retryAdvice = {
  database: keptAdvice,
  accounts: keptAdvice,
  permissions: keptAdvice,
  check: "Nothing inside the database was changed. Fix the item above, then try again.",
  migrate: "The tables prepared so far are kept. Try again continues where it stopped.",
  save: "The database is ready. Try again finishes saving the settings.",
  backup: "Nothing was changed. Choose the backup file again, or another backup.",
  load: "Try again continues safely where the restore stopped.",
  files: "The club's data is restored. Try again finishes restoring its files and settings.",
};

/**
 * @typedef {{ step?: string, messages: string[], advice: string }} JobFailure
 * @typedef {{ id: string, label: string, status: "pending" | "running" | "done" | "failed" }} JobStep
 * @typedef {"automatic" | "manual" | "restore-automatic" | "restore-manual"} JobKind
 * @typedef {{ id: string, kind: JobKind, pid: number,
 *   state: "running" | "succeeded" | "failed" | "interrupted", startedAt: string, heartbeatAt: string,
 *   steps: JobStep[], failure: JobFailure | null, result: Record<string, unknown> | null }} Job
 */

export class InstallBusy extends Error {}
/** Failed checks or refusals, already in plain language. */
export class InstallFailure extends Error {
  /** @param {string[]} messages */
  constructor(messages) {
    super(messages.join(" "));
    this.messages = messages;
  }
}

const driverReasons = {
  ER_ACCESS_DENIED_ERROR: "The database refused the account name or password.",
  ER_DBACCESS_DENIED_ERROR: "The database account has no access to this database.",
  ER_BAD_DB_ERROR: "The database does not exist.",
  ECONNREFUSED: "RotaPress could not reach the database server.",
  ETIMEDOUT: "The database server did not answer in time.",
  ENOTFOUND: "The database server name could not be found.",
};

/**
 * A message the owner can act on. RotaPress refusals and cPanel refusals (redacted)
 * are shown; driver and system errors can quote account names, so only their code is.
 */
export function failureMessage(error) {
  if (error instanceof CpanelError || (error instanceof Error && !("code" in error) && !("errno" in error)))
    return error.message;
  const code = /^[A-Z][A-Z0-9_]{2,40}$/u.test(error?.code ?? "") ? error.code : "INSTALL_STEP_FAILED";
  return `${driverReasons[code] ?? "The installation stopped."} (${code})`;
}

/** @returns {Job | null} */
function readSaved(files) {
  try {
    return JSON.parse(readFileSync(files.progress, "utf8"));
  } catch {
    return null;
  }
}

/** Whether the process that runs a job still exists (same account, so it is visible). */
function running(pid) {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

/**
 * The current installation job as the owner should see it, or null.
 * @returns {Job | null}
 */
export function readJob(files, now = Date.now()) {
  const job = readSaved(files);
  if (!job || job.state !== "running") return job;
  if (now - Date.parse(job.heartbeatAt) <= staleMs && running(job.pid)) return job;
  const stopped = job.steps.find((step) => step.status === "running") ?? job.steps.find((step) => step.status === "pending");
  return {
    ...job,
    state: "interrupted",
    steps: job.steps.map((step) => (step.status === "running" ? { ...step, status: "failed" } : step)),
    failure: {
      step: stopped?.id,
      messages: [`The installation was interrupted during “${stopped?.label ?? "the last step"}”, for example because the application restarted.`],
      advice: retryAdvice[stopped?.id] ?? "Try again continues safely.",
    },
  };
}

function acquire(files, now) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(files.lock, `${process.pid} ${new Date(now).toISOString()}
`, { flag: "wx", mode: 0o600 });
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      let holder;
      let age;
      try {
        holder = Number(readFileSync(files.lock, "utf8").split(" ")[0]);
        age = now - statSync(files.lock).mtimeMs;
      } catch {
        continue; // Released meanwhile.
      }
      // A lock is stale once its process is gone, or once no job runs after it started.
      if (readJob(files, now)?.state === "running" || (running(holder) && age < 2 * heartbeatMs))
        throw new InstallBusy("An installation is already running.");
      rmSync(files.lock, { force: true });
    }
  }
  throw new InstallBusy("An installation is already running.");
}

/**
 * Starts `work(step)` in the background unless a job is running. `step(id, task)`
 * marks a step running, done or failed around `task`. `labels` renames steps (for
 * example when an existing database is reused); `schedule` adds the step that
 * adds the scheduled tasks. Resolves `finished` when it ends.
 * @param {{ progress: string, lock: string }} files
 * @param {{ kind: JobKind, labels?: Record<string, string>, schedule?: boolean }} options
 * @param {(step: (id: string, task: () => Promise<any>) => Promise<any>) => Promise<object>} work
 */
export function startJob(files, { kind, labels = {}, schedule = false }, work, now = Date.now()) {
  acquire(files, now);
  /** @type {Job} */
  const job = {
    id: randomBytes(8).toString("hex"),
    kind,
    pid: process.pid,
    state: "running",
    startedAt: new Date(now).toISOString(),
    heartbeatAt: new Date(now).toISOString(),
    // The owner agreed to have the scheduled tasks added: one more step at the end.
    steps: [...steps[kind], ...(schedule ? ["schedule"] : [])]
      .map((id) => ({ id, label: labels[id] ?? stepLabels[id], status: "pending" })),
    failure: null,
    result: null,
  };
  const save = () => {
    job.heartbeatAt = new Date().toISOString();
    writePrivate(files.progress, `${JSON.stringify(job, null, 2)}\n`);
  };
  try {
    save();
  } catch (error) {
    rmSync(files.lock, { force: true });
    throw error;
  }
  const timer = setInterval(() => {
    try {
      save();
    } catch {
      // The next save reports the state; a missed heartbeat only delays it.
    }
  }, heartbeatMs);
  const step = async (id, task) => {
    const entry = job.steps.find((item) => item.id === id);
    if (!entry) return task();
    entry.status = "running";
    save();
    try {
      const value = await task();
      entry.status = "done";
      save();
      return value;
    } catch (error) {
      entry.status = "failed";
      save();
      throw error;
    }
  };
  const finished = (async () => {
    try {
      job.result = await work(step);
      job.state = "succeeded";
    } catch (error) {
      const failed = job.steps.find((item) => item.status === "failed") ?? job.steps.find((item) => item.status !== "done");
      if (failed && failed.status !== "failed") failed.status = "failed";
      job.state = "failed";
      job.failure = {
        step: failed?.id,
        messages: error instanceof InstallFailure ? error.messages : [failureMessage(error)],
        // A refusal that knows what the owner must change says so instead of Try again.
        advice: (typeof error?.advice === "string" && error.advice) || (retryAdvice[failed?.id] ?? "Try again continues safely."),
      };
    } finally {
      clearInterval(timer);
      save();
      rmSync(files.lock, { force: true });
    }
    return job;
  })();
  return { job, finished };
}
