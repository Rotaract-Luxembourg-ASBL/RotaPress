import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { releaseManifest } from "./layout.mjs";
import { feedAsset, readTrustedKeys, signManifest, verifyManifest } from "./update_manifest.mjs";

/*
 * Release signing for automatic updates. Maintainers only.
 *   setup --backup <folder outside the repository> [--repo owner/name]
 *       Once per project, with the maintainer's own `gh` login (admin rights):
 *       creates an Ed25519 key pair, writes the private key to the backup folder
 *       (mode 0600), stores it as RELEASE_SIGNING_KEY in the `release` environment,
 *       opens a pull request that adds the public key to update-keys.json, and
 *       switches publishing on (RELEASE_PUBLISHING_ENABLED). The private key goes
 *       to GitHub on standard input, never on a command line, and never into the
 *       repository. Merging that pull request publishes the first signed release.
 *   sign --release <built release folder> --archive <archive>
 *       Reads the private key from RELEASE_SIGNING_KEY and writes the signed
 *       manifest rotapress-mariadb-update.json beside the archive. The key must be
 *       one the release itself trusts, so the next update verifies too.
 */

const repository = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const { positionals, values } = parseArgs({
  allowPositionals: true,
  strict: false,
  options: { backup: { type: "string" }, repo: { type: "string" }, release: { type: "string" }, archive: { type: "string" } },
});
const keysPath = "scripts/release/update-keys.json";
const branch = "rotapress-signing-key";

/**
 * Runs the GitHub CLI (ROTAPRESS_GH selects a stand-in in tests); input goes to stdin.
 * @param {Record<string, string | undefined>} [env]
 * @returns {(args: string[], input?: string) => string}
 */
export function githubCli(env = process.env) {
  const command = env.ROTAPRESS_GH || "gh";
  return (args, input) => {
    const [file, argv] = /\.m?js$/u.test(command) ? [process.execPath, [command, ...args]] : [command, args];
    try {
      return execFileSync(file, argv, { input, encoding: "utf8", windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }).trim();
    } catch {
      throw new Error(`GitHub refused \`gh ${args.slice(0, 2).join(" ")}\`. Check that \`gh auth status\` shows an account with admin rights on the repository.`);
    }
  };
}

/**
 * One-time signing setup for publishing (see the header).
 * @param {{ backup: string, repo?: string, gh?: (args: string[], input?: string) => string, now?: Date }} options
 */
export function setupSigning({ backup, repo, gh = githubCli(), now = new Date() }) {
  if (!backup) throw new Error("Pass --backup with a private folder outside the repository, for example on a USB key.");
  const out = resolve(backup);
  const inside = relative(repository, out);
  if (inside === "" || (!inside.startsWith("..") && !isAbsolute(inside)))
    throw new Error("Keep the private signing key outside the repository.");
  const name = repo ?? gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
  if (!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/u.test(name)) throw new Error("Pass --repo owner/name.");
  const onMain = JSON.parse(gh(["api", `repos/${name}/contents/${keysPath}?ref=main`]));
  const keys = JSON.parse(Buffer.from(onMain.content, "base64").toString("utf8"));
  if (keys.keys.length)
    throw new Error("Signing is already set up: update-keys.json on main holds a key. Changing keys is described in the automatic updates guide.");
  const id = `rotapress-${now.getUTCFullYear()}-1`;
  const target = join(out, `${id}.private.pem`);
  if (existsSync(target)) throw new Error(`${target} already exists; move it away first.`);
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  // The backup comes first: a key that exists only in GitHub could never be recovered.
  writeFileSync(target, pem, { mode: 0o600, flag: "wx" });
  gh(["api", "--method", "PUT", `repos/${name}/environments/release`]);
  gh(["secret", "set", "RELEASE_SIGNING_KEY", "--env", "release", "--repo", name], pem);
  const entry = { id, publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64") };
  const content = `${JSON.stringify({ ...keys, keys: [entry] }, null, 2)}\n`;
  const base = gh(["api", `repos/${name}/git/ref/heads/main`, "--jq", ".object.sha"]);
  gh(["api", "--method", "POST", `repos/${name}/git/refs`, "-f", `ref=refs/heads/${branch}`, "-f", `sha=${base}`]);
  gh(["api", "--method", "PUT", `repos/${name}/contents/${keysPath}`, "-f", "message=Trust the project's release signing key",
    "-f", `content=${Buffer.from(content).toString("base64")}`, "-f", `sha=${onMain.sha}`, "-f", `branch=${branch}`]);
  const pullRequest = gh(["pr", "create", "--repo", name, "--base", "main", "--head", branch,
    "--title", "Trust the project's release signing key",
    "--body", "Adds the public key created by `signing.mjs setup` to update-keys.json. Installations trust releases signed with it. After this merges, every merge to main that passes CI is published as a signed release."]);
  // Publishing is switched on last, once everything it needs exists.
  gh(["variable", "set", "RELEASE_PUBLISHING_ENABLED", "--body", "true", "--repo", name]);
  return {
    backupFile: target,
    repository: name,
    keyId: id,
    pullRequest,
    next: [
      "Merge the pull request above. From then on, every merge to main that passes CI is published as a signed release.",
      "Keep the backup file offline (for example in your password manager or on a USB key), then delete it from this computer.",
    ],
  };
}

function unpackedSize(folder) {
  let total = 0;
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    const stat = lstatSync(path);
    total += stat.isDirectory() ? unpackedSize(path) : stat.isFile() ? stat.size : 0;
  }
  return total;
}

/**
 * Signs a built release's manifest with a key the release trusts and writes it
 * beside the archive (also used by release:check with a throwaway key).
 * @param {{ folder: string, archive: string, privateKey: import("node:crypto").KeyObject }} options
 */
export function signRelease({ folder, archive, privateKey }) {
  const release = releaseManifest(folder);
  if (basename(archive) !== `${release.name}.tar.gz`) throw new Error("The archive does not belong to this release.");
  if (release.version.includes("-")) throw new Error("Only stable versions are published to installations.");
  const publicDer = createPublicKey(privateKey).export({ type: "spki", format: "der" });
  const keysFile = join(folder, "app", "scripts", "release", "update-keys.json");
  const trusted = readTrustedKeys(keysFile);
  const keyId = [...trusted].find(([, key]) => key.export({ type: "spki", format: "der" }).equals(publicDer))?.[0];
  if (!keyId) throw new Error("This release does not trust the signing key. Add its public entry to update-keys.json first.");
  const bytes = readFileSync(archive);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const published = readFileSync(`${archive}.sha256`, "utf8").trim().split(/\s+/u)[0];
  if (published !== sha256) throw new Error("The archive's .sha256 file does not match the archive.");
  const manifest = {
    format: "rotapress-update/1",
    channel: "stable",
    engine: release.engine,
    name: release.name,
    version: release.version,
    commit: release.commit,
    tag: `v${release.version}`,
    archive: basename(archive),
    size: bytes.length,
    unpackedSize: unpackedSize(folder),
    sha256,
    node: release.node,
    migrations: release.migrations,
    publishedAt: new Date().toISOString(),
  };
  const envelope = signManifest(manifest, privateKey, keyId);
  verifyManifest(envelope, trusted);
  const target = join(dirname(archive), feedAsset);
  writeFileSync(target, envelope);
  return { manifest: target, keyId, version: release.version, sha256 };
}

function sign() {
  const pem = process.env.RELEASE_SIGNING_KEY;
  if (!pem) throw new Error("Set RELEASE_SIGNING_KEY to the private signing key (PEM).");
  if (!values.release || !values.archive) throw new Error("Pass --release and --archive.");
  return signRelease({ folder: resolve(values.release), archive: resolve(values.archive), privateKey: createPrivateKey(pem) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const result = positionals[0] === "setup" ? setupSigning({ backup: values.backup, repo: values.repo })
      : positionals[0] === "sign" ? sign() : null;
    if (!result) throw new Error("Use setup or sign.");
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : "Signing stopped."}\n`);
    process.exitCode = 1;
  }
}
