import "server-only";
import { randomBytes } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

/*
 * The installer saves the first setup link in rotapress-data/setup-link.txt.
 * When the owner asks for a new link, the old one stops working, so the website
 * replaces that file with a note. The new link itself is only ever emailed.
 */
export class SetupLinkFile {
  private readonly file: string;

  constructor(
    dataDirectory: string,
    private readonly appUrl: string,
  ) {
    this.file = path.join(
      path.resolve(/* turbopackIgnore: true */ dataDirectory),
      "setup-link.txt",
    );
  }

  /** Atomic and private (mode 0600), like the installer's settings files. */
  async replaced(at: Date) {
    const when = `${at.toISOString().slice(0, 10)} at ${at.toISOString().slice(11, 16)} UTC`;
    const note = [
      `The setup link saved here was replaced on ${when} and no longer works.`,
      "RotaPress emailed a new private link to the owner email entered in the installer.",
      `To get another one, open ${this.appUrl}/install and choose Email a new setup link.`,
      "",
    ].join("\n");
    const temporary = `${this.file}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(temporary, note, { mode: 0o600, flag: "wx" });
    try {
      await rename(temporary, this.file);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }
}
