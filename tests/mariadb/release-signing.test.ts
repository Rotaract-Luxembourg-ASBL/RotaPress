import { createPrivateKey, createPublicKey } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { githubCli, setupSigning } from "../../scripts/release/signing.mjs";

/* M08: the maintainer's one-time signing setup, against a stand-in for the GitHub CLI. */

type Call = { args: string[]; input?: string };
let work: string;

/** Records every call and answers like GitHub for an unconfigured repository. */
function github(keys: unknown[] = [], failOn?: string) {
  const calls: Call[] = [];
  const gh = (args: string[], input?: string) => {
    calls.push({ args, input });
    if (failOn && args.join(" ").includes(failOn)) throw new Error("GitHub refused `gh " + args.slice(0, 2).join(" ") + "`.");
    if (args[0] === "repo") return "example/rotapress";
    if (args[0] === "api" && args[1].includes("/contents/") && args[1].includes("?ref=main"))
      return JSON.stringify({ sha: "f".repeat(40),
        content: Buffer.from(JSON.stringify({ description: "Trusted keys.", keys })).toString("base64") });
    if (args[0] === "api" && args[1].endsWith("/git/ref/heads/main")) return "a".repeat(40);
    if (args[0] === "pr") return "https://github.com/example/rotapress/pull/99";
    return "";
  };
  return { gh, calls };
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "rotapress-signing-"));
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

describe("M08 release signing setup", () => {
  it("backs up the key, stores it in GitHub through standard input and opens the public-key pull request", () => {
    const { gh, calls } = github();
    const result = setupSigning({ backup: join(work, "usb"), gh, now: new Date("2026-11-30T10:00:00Z") });
    const pem = readFileSync(result.backupFile, "utf8");
    expect(pem).toContain("BEGIN PRIVATE KEY");
    if (process.platform !== "win32") expect(statSync(result.backupFile).mode & 0o777).toBe(0o600);
    expect(result).toMatchObject({ repository: "example/rotapress", keyId: "rotapress-2026-1",
      pullRequest: "https://github.com/example/rotapress/pull/99" });

    const secret = calls.find((call) => call.args[0] === "secret");
    expect(secret?.args).toEqual(["secret", "set", "RELEASE_SIGNING_KEY", "--env", "release", "--repo", "example/rotapress"]);
    expect(secret?.input).toBe(pem);
    // The private key never travels on a command line.
    expect(calls.every((call) => !call.args.join(" ").includes("PRIVATE KEY"))).toBe(true);
    expect(calls.every((call) => call === secret || !call.input)).toBe(true);

    const upload = calls.find((call) => call.args.includes("--method") && call.args.some((arg) => arg.endsWith("update-keys.json")));
    const content = upload?.args.find((arg) => arg.startsWith("content="))?.slice("content=".length) ?? "";
    const published = JSON.parse(Buffer.from(content, "base64").toString("utf8"));
    const expected = createPublicKey(createPrivateKey(pem)).export({ type: "spki", format: "der" }).toString("base64");
    expect(published.keys).toEqual([{ id: "rotapress-2026-1", publicKey: expected }]);
    expect(upload?.args).toContain("branch=rotapress-signing-key");
    // Publishing is switched on last, once the key and the pull request exist.
    expect(calls.at(-1)?.args).toEqual(["variable", "set", "RELEASE_PUBLISHING_ENABLED", "--body", "true", "--repo", "example/rotapress"]);
  });

  it("refuses when a key is already trusted, and a backup inside the repository", () => {
    const configured = github([{ id: "rotapress-2026-1", publicKey: "x" }]);
    expect(() => setupSigning({ backup: join(work, "usb"), gh: configured.gh })).toThrow(/already set up/u);
    expect(configured.calls.map((call) => call.args[0])).toEqual(["repo", "api"]);
    expect(existsSync(join(work, "usb"))).toBe(false);
    const fresh = github();
    expect(() => setupSigning({ backup: resolve(".local", "signing"), gh: fresh.gh })).toThrow(/outside the repository/u);
    expect(fresh.calls).toEqual([]);
  });

  it("keeps the backup and leaves publishing off when GitHub refuses the secret", () => {
    const { gh, calls } = github([], "secret set");
    expect(() => setupSigning({ backup: join(work, "usb"), gh })).toThrow(/GitHub refused `gh secret set`/u);
    expect(existsSync(join(work, "usb", `rotapress-${new Date().getUTCFullYear()}-1.private.pem`))).toBe(true);
    expect(calls.some((call) => call.args[0] === "variable" || call.args[0] === "pr")).toBe(false);
  });

  it("passes input to the GitHub CLI on standard input only", () => {
    const run = githubCli({ ROTAPRESS_GH: resolve("tests/release/fake-gh.mjs") });
    const seen = JSON.parse(run(["secret", "set", "RELEASE_SIGNING_KEY"], "synthetic-private-key"));
    expect(seen).toEqual({ argv: ["secret", "set", "RELEASE_SIGNING_KEY"], input: "synthetic-private-key" });
  });
});
