import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import { layoutOf, releaseManifest } from "../../../scripts/release/layout.mjs";
import {
  checkFailed,
  checkFeed,
  localRefusal,
} from "../../../scripts/release/update_check.mjs";
import { updateFeed } from "../../../scripts/release/update_feed.mjs";
import { readTrustedKeys } from "../../../scripts/release/update_manifest.mjs";
import {
  acquireUpdateLock,
  readStatus,
  writeStatus,
} from "../../../scripts/release/update_state.mjs";

/*
 * Check for updates from Settings → Updates, answered while the owner waits. The
 * website asks the same question as the update task (update_check.mjs): the signed
 * manifest from the feed named in the running release, verified with the keys
 * shipped in that release. No address comes from the browser. The answer goes into
 * update-status.json under the update lock, so it never interleaves with the update
 * task or a backup. Installing stays with the update task.
 */

export type CheckAnswer =
  | {
      outcome: "current" | "available" | "failed" | "refused";
      message: string;
      /** Another check answered moments ago: nothing was asked or recorded again. */
      reused?: true;
    }
  | { outcome: "busy"; message: string };

type Options = {
  /** A loopback feed for rehearsals and tests (ROTAPRESS_UPDATE_FEED); never from a request. */
  feedOverride?: string;
  fetchFn?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  /** How long to wait while the update task's own check or another website check holds the lock. */
  lockWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const busy = (message: string): CheckAnswer => ({ outcome: "busy", message });
// A check finished this recently (here or by another process) answers this one too.
const reuseWithinMs = 15_000;
const nodeVersion = /^v\d{1,3}\.\d{1,4}\.\d{1,4}$/u;

export class UpdateCheck {
  private readonly files: {
    updateStatus: string;
    updateLock: string;
    backupStatus: string;
  };
  private readonly releaseRoot: string;
  private inFlight: Promise<CheckAnswer> | null = null;

  constructor(
    dataDirectory: string,
    releaseRoot: string,
    private readonly options: Options = {},
  ) {
    const directory = path.resolve(/* turbopackIgnore: true */ dataDirectory);
    this.files = {
      updateStatus: path.join(directory, "update-status.json"),
      updateLock: path.join(directory, "update.lock"),
      backupStatus: path.join(directory, "backup-status.json"),
    };
    this.releaseRoot = path.resolve(/* turbopackIgnore: true */ releaseRoot);
  }

  private now() {
    return this.options.now?.() ?? new Date();
  }

  /** When any check (the website's or the update task's) last asked the feed. */
  lastCheckedAt(): number | null {
    const check = readStatus(this.files).lastCheck;
    if (!check || check.local) return null;
    const at = Date.parse(check.at ?? "");
    return Number.isNaN(at) ? null : at;
  }

  /** One check at a time in this process; a second caller shares the first answer. */
  run(): Promise<CheckAnswer> {
    this.inFlight ??= this.once().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  /** An update or a backup in progress, which holds the lock for minutes. */
  private working(): string | null {
    if (readStatus(this.files).running)
      return "RotaPress is installing an update. Try again when it has finished.";
    try {
      const backup = JSON.parse(readFileSync(this.files.backupStatus, "utf8"));
      if (backup?.running)
        return "RotaPress is making a backup. Try again in a few minutes.";
    } catch {
      // No backup has run here.
    }
    return null;
  }

  /** A check recorded moments ago, by this process or another. */
  private recent(): CheckAnswer | null {
    const check = readStatus(this.files).lastCheck;
    if (!check || !["current", "available", "failed", "refused"].includes(check.outcome))
      return null;
    if (!(this.now().getTime() - Date.parse(check.at ?? "") < reuseWithinMs))
      return null;
    return { outcome: check.outcome, message: check.message, reused: true };
  }

  private async lock(): Promise<
    { lock: { release: () => void } } | { answer: CheckAnswer }
  > {
    const sleep =
      this.options.sleep ??
      ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
    // The update task's own check takes up to 30 seconds; wait that out.
    const attempts = Math.max(
      1,
      Math.ceil((this.options.lockWaitMs ?? 40_000) / 250),
    );
    for (let attempt = 1; ; attempt += 1) {
      const lock = acquireUpdateLock(this.files, () => this.now().getTime());
      if (lock) return { lock };
      const working = this.working();
      if (working) return { answer: busy(working) };
      if (attempt >= attempts)
        return {
          answer:
            this.recent() ??
            busy("RotaPress is checking for updates already. Try again in a minute."),
        };
      await sleep(250);
    }
  }

  private async once(): Promise<CheckAnswer> {
    const held = await this.lock();
    if ("answer" in held) return held.answer;
    try {
      // Repeated clicks, or another process that just checked, ask nobody again.
      const recent = this.recent();
      if (recent) return recent;
      const status = readStatus(this.files);
      const at = () => this.now().toISOString();
      const current = releaseManifest(this.releaseRoot);
      const feed = updateFeed(current, this.options.feedOverride);
      // A built release keeps its modules, and the keys it trusts, in app/.
      const keys = readTrustedKeys(
        path.join(
          /* turbopackIgnore: true */ this.releaseRoot,
          "app",
          "scripts",
          "release",
          "update-keys.json",
        ),
      );
      const refusal = localRefusal({
        stable: layoutOf(this.releaseRoot).stable,
        feed,
        keys,
      });
      if (refusal || !feed) {
        const message =
          refusal ?? "This release does not say where updates are published.";
        writeStatus(
          this.files,
          checkFailed(at(), "refused", message, {
            local: true,
            source: "website",
          }),
        );
        return { outcome: "refused", message };
      }
      const found = await checkFeed({
        current,
        feed,
        keys,
        at,
        // The update task installs, so its Node.js version decides; the website's
        // own is used only before the task has run.
        nodeVersion:
          typeof status.node === "string" && nodeVersion.test(status.node)
            ? status.node
            : process.version,
        fetchFn: this.options.fetchFn,
        timeoutMs: this.options.timeoutMs ?? 10_000,
        maxBytes: 65_536,
      });
      writeStatus(this.files, {
        ...found.change,
        lastCheck: { ...found.change.lastCheck, source: "website" },
      });
      return { outcome: found.outcome, message: found.message };
    } finally {
      held.lock.release();
    }
  }
}
