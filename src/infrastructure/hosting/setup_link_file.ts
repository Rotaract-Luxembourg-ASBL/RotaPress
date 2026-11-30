import "server-only";
import { randomBytes } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

/*
 * The website's private setup link records on shared hosting. The installer saves
 * the first link in rotapress-data/setup-link.txt; once the owner asks for a new
 * link the old one stops working, so that file is replaced by a note. The times of
 * the email attempts (no addresses, no links) are kept in setup-link-emails.json
 * for the hourly and daily caps. The new link itself is only ever emailed.
 */

const dayMs = 24 * 60 * 60_000;
const attemptsSchema = z.object({
  attempts: z.array(z.iso.datetime()).max(100),
});

/** The SetupLinkRecords of SetupLinkService, kept in the private data folder. */
export class SetupLinkFile {
  private readonly directory: string;

  constructor(
    dataDirectory: string,
    private readonly appUrl: string,
  ) {
    this.directory = path.resolve(/* turbopackIgnore: true */ dataDirectory);
  }

  async attempts(): Promise<Date[]> {
    try {
      const parsed = attemptsSchema.safeParse(
        JSON.parse(await readFile(this.file("setup-link-emails.json"), "utf8")),
      );
      return parsed.success
        ? parsed.data.attempts.map((at) => new Date(at))
        : [];
    } catch {
      return [];
    }
  }

  /** Keeps the last day's attempts only. */
  async attempted(at: Date) {
    const kept = (await this.attempts()).filter(
      (earlier) => at.getTime() - earlier.getTime() < dayMs,
    );
    const attempts = [...kept, at].slice(-50).map((when) => when.toISOString());
    await this.write(
      "setup-link-emails.json",
      `${JSON.stringify({ attempts })}\n`,
    );
  }

  async replaced(at: Date) {
    const when = `${at.toISOString().slice(0, 10)} at ${at.toISOString().slice(11, 16)} UTC`;
    const note = [
      `The setup link saved here was replaced on ${when} and no longer works.`,
      "RotaPress emailed a new private link to the owner email entered in the installer.",
      `To get another one, open ${this.appUrl}/install and choose Email a new setup link.`,
      "",
    ].join("\n");
    await this.write("setup-link.txt", note);
  }

  private file(name: string) {
    return path.join(this.directory, name);
  }

  /**
   * Atomic and private (mode 0600), like the installer's settings files. The
   * rename replaces a symbolic link itself and never writes through it.
   */
  private async write(name: string, content: string) {
    const target = this.file(name);
    const temporary = `${target}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(temporary, content, { mode: 0o600, flag: "wx" });
    try {
      await rename(temporary, target);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }
}
