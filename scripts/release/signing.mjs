import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { releaseManifest } from "./layout.mjs";
import { feedAsset, readTrustedKeys, signManifest, verifyManifest } from "./update_manifest.mjs";

/*
 * Release signing for automatic updates. Maintainers only.
 *   keygen --out <folder> [--id rotapress-2026-1]
 *       Creates an Ed25519 key pair. The private key is written outside the
 *       repository (mode 0600) and belongs in the GitHub secret RELEASE_SIGNING_KEY
 *       of the `release` environment; the printed public entry goes into
 *       scripts/release/update-keys.json.
 *   sign --release <built release folder> --archive <archive>
 *       Reads the private key from RELEASE_SIGNING_KEY and writes the signed
 *       manifest rotapress-mariadb-update.json beside the archive. The key must be
 *       one the release itself trusts, so the next update verifies too.
 */

const repository = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const { positionals, values } = parseArgs({
  allowPositionals: true,
  strict: false,
  options: { out: { type: "string" }, id: { type: "string" }, release: { type: "string" }, archive: { type: "string" } },
});

function keygen() {
  if (!values.out) throw new Error("Pass --out with a private folder outside the repository.");
  const out = resolve(values.out);
  const inside = relative(repository, out);
  if (inside === "" || (!inside.startsWith("..") && !isAbsolute(inside)))
    throw new Error("Keep the private signing key outside the repository.");
  const id = values.id ?? `rotapress-${new Date().getUTCFullYear()}-1`;
  const target = join(out, `${id}.private.pem`);
  if (existsSync(target)) throw new Error(`${target} already exists; choose another --id.`);
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  writeFileSync(target, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  const entry = { id, publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64") };
  return {
    privateKeyFile: target,
    publicKeyEntry: entry,
    next: [
      "Add publicKeyEntry to the keys list in scripts/release/update-keys.json and commit it.",
      "Paste the private key file's whole content into the GitHub secret RELEASE_SIGNING_KEY of the release environment.",
      "Keep an offline copy of the private key, then delete this file from the computer.",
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
    const result = positionals[0] === "keygen" ? keygen() : positionals[0] === "sign" ? sign() : null;
    if (!result) throw new Error("Use keygen or sign.");
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : "Signing stopped."}\n`);
    process.exitCode = 1;
  }
}
