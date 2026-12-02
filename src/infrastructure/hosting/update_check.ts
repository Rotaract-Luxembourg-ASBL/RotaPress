import "server-only";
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
  | { outcome: "current" | "available" | "failed" | "refused"; message: string }
  | { outcome: "busy"; message: string };

type Options = {
  /** A loopback feed for rehearsals and tests (ROTAPRESS_UPDATE_FEED); never from a request. */
  feedOverride?: string;
  fetchFn?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  /** How long to wait for the update lock held by another check or a short task run. */
  lockWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const busy: CheckAnswer = {
  outcome: "busy",
  message:
    "RotaPress is busy with an update or a backup. Try again in a few minutes.",
};
// A check another website process finished this recently answers this one too.
const reuseWithinMs = 15_000;

export class UpdateCheck {
  private readonly files: { updateStatus: string; updateLock: string };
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

  private async lock() {
    const sleep =
      this.options.sleep ??
      ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
    const attempts = Math.max(
      1,
      Math.ceil((this.options.lockWaitMs ?? 12_000) / 250),
    );
    for (let attempt = 1; ; attempt += 1) {
      const lock = acquireUpdateLock(this.files, () => this.now().getTime());
      if (lock) return lock;
      // An update or backup in progress holds the lock for minutes: do not wait for it.
      if (readStatus(this.files).running || attempt >= attempts) return null;
      await sleep(250);
    }
  }

  private async once(): Promise<CheckAnswer> {
    const lock = await this.lock();
    if (!lock) return busy;
    try {
      const status = readStatus(this.files);
      const previous = status.lastCheck;
      if (
        previous &&
        !previous.local &&
        ["current", "available"].includes(previous.outcome) &&
        this.now().getTime() - Date.parse(previous.at ?? "") < reuseWithinMs
      )
        return { outcome: previous.outcome, message: previous.message };
      const at = () => this.now().toISOString();
      const current = releaseManifest(this.releaseRoot);
      const feed = updateFeed(current, this.options.feedOverride);
      // A built release keeps its modules, and the keys it trusts, in app/.
      const keys = readTrustedKeys(
        path.join(
          this.releaseRoot,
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
      lock.release();
    }
  }
}
