import { createPublicKey, sign, verify } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

/*
 * Signed release manifests for automatic updates. Each published release carries
 * `rotapress-mariadb-update.json`: an Ed25519 signature by a project key over a
 * manifest naming the archive, its size and SHA-256, the version, commit, engine,
 * Node range and migrations. Installations trust only the public keys shipped in
 * their own release (update-keys.json); the private key never enters the
 * repository. A manifest is checked completely before anything is downloaded.
 * No module-level paths: the website bundles it for Check for updates.
 */

/**
 * A verified release manifest (validateManifest checks every field).
 * @typedef {{ format: string, engine: string, channel: string, name: string, version: string, commit: string,
 *   tag: string, archive: string, size: number, unpackedSize: number, sha256: string, node: string,
 *   migrations: string[], publishedAt: string }} Manifest
 */

export const feedAsset = "rotapress-mariadb-update.json";
const envelopeFormat = "rotapress-signed-update/1";
const manifestFormat = "rotapress-update/1";
// Domain separation: a signature for another purpose never verifies as a manifest.
const signedText = (manifest) => Buffer.from(`${manifestFormat}\n${manifest}`, "utf8");
const versionPattern = /^(\d{1,4})\.(\d{1,4})\.(\d{1,6})(?:-([0-9A-Za-z.-]{1,40}))?$/u;
const keyIdPattern = /^[a-z0-9][a-z0-9-]{2,62}$/u;

/** An update that RotaPress refuses; the message is shown to the owner. */
export class UpdateRefused extends Error {}

/**
 * @param {string} file the release's update-keys.json
 * @returns {Map<string, import("node:crypto").KeyObject>} trusted key id → Ed25519 public key
 */
export function readTrustedKeys(file) {
  const keys = new Map();
  if (!existsSync(file)) return keys;
  for (const entry of JSON.parse(readFileSync(file, "utf8")).keys ?? []) {
    if (!keyIdPattern.test(entry?.id ?? "") || typeof entry.publicKey !== "string")
      throw new Error("update-keys.json holds an invalid key entry.");
    const key = createPublicKey({ key: Buffer.from(entry.publicKey, "base64"), format: "der", type: "spki" });
    if (key.asymmetricKeyType !== "ed25519") throw new Error("Update keys must be Ed25519 public keys.");
    keys.set(entry.id, key);
  }
  return keys;
}

/** Signs a manifest with a private key (the publishing workflow only). */
export function signManifest(manifest, privateKey, keyId) {
  if (!keyIdPattern.test(keyId)) throw new Error("Use a lowercase key id such as rotapress-2026-1.");
  validateManifest(manifest);
  const text = JSON.stringify(manifest);
  const signature = sign(null, signedText(text), privateKey).toString("base64");
  return `${JSON.stringify({ format: envelopeFormat, keyId, signature, manifest: text }, null, 2)}\n`;
}

/**
 * Verifies a downloaded envelope against the trusted keys and returns its manifest.
 * @returns {Manifest}
 */
export function verifyManifest(text, keys) {
  let envelope;
  try {
    envelope = JSON.parse(text);
  } catch {
    throw new UpdateRefused("The update information is not readable.");
  }
  if (envelope?.format !== envelopeFormat || typeof envelope.manifest !== "string" ||
      typeof envelope.signature !== "string" || typeof envelope.keyId !== "string")
    throw new UpdateRefused("The update information has an unknown format.");
  const key = keys.get(envelope.keyId);
  if (!key) throw new UpdateRefused("The update is signed with a key this installation does not trust.");
  const signature = Buffer.from(envelope.signature, "base64");
  if (signature.length !== 64 || !verify(null, signedText(envelope.manifest), key, signature))
    throw new UpdateRefused("The update's signature is not valid. Nothing was downloaded.");
  const manifest = JSON.parse(envelope.manifest);
  validateManifest(manifest);
  return manifest;
}

export function validateManifest(manifest) {
  const fail = (field) => {
    throw new UpdateRefused(`The update information has an invalid ${field}.`);
  };
  if (manifest?.format !== manifestFormat) fail("format");
  if (manifest.engine !== "mariadb") throw new UpdateRefused("The update is not a MariaDB release.");
  if (manifest.channel !== "stable") fail("channel");
  if (!versionPattern.test(manifest.version ?? "")) fail("version");
  if (!/^[0-9a-f]{40}$/u.test(manifest.commit ?? "")) fail("commit");
  if (manifest.name !== `rotapress-${manifest.version}-${manifest.commit.slice(0, 12)}-mariadb`) fail("release name");
  if (manifest.archive !== `${manifest.name}.tar.gz`) fail("archive name");
  if (manifest.tag !== `v${manifest.version}`) fail("tag");
  if (!Number.isSafeInteger(manifest.size) || manifest.size < 1 || manifest.size > 2 ** 31) fail("size");
  if (!Number.isSafeInteger(manifest.unpackedSize) || manifest.unpackedSize < 1) fail("unpacked size");
  if (!/^[0-9a-f]{64}$/u.test(manifest.sha256 ?? "")) fail("checksum");
  if (!/^[<>=0-9. ]{1,40}$/u.test(manifest.node ?? "")) fail("Node.js range");
  if (!Array.isArray(manifest.migrations) || manifest.migrations.some((tag) => !/^\d{4}_[a-z0-9_]+$/u.test(tag)))
    fail("migration list");
  if (Number.isNaN(Date.parse(manifest.publishedAt ?? ""))) fail("date");
}

/** Numeric comparison of two versions; a pre-release sorts before its release. */
export function compareVersions(left, right) {
  const [a, b] = [versionPattern.exec(left), versionPattern.exec(right)];
  if (!a || !b) throw new Error("Compare RotaPress versions such as 1.2.3.");
  for (let index = 1; index <= 3; index += 1) {
    const difference = Number(a[index]) - Number(b[index]);
    if (difference) return Math.sign(difference);
  }
  if (a[4] === b[4]) return 0;
  if (!a[4]) return 1;
  if (!b[4]) return -1;
  return a[4] < b[4] ? -1 : 1;
}

/** Whether a Node.js version (process.version) satisfies a range such as ">=24.21.0 <25". */
export function satisfiesNode(range, nodeVersion) {
  const parts = (text) => {
    const numbers = text.replace(/^v/u, "").split(".").map(Number);
    return [0, 1, 2].map((index) => numbers[index] ?? 0);
  };
  const compare = (left, right) => {
    for (let index = 0; index < 3; index += 1) if (left[index] !== right[index]) return Math.sign(left[index] - right[index]);
    return 0;
  };
  const actual = parts(nodeVersion);
  return range.trim().split(/\s+/u).every((condition) => {
    const match = /^(>=|<=|>|<|=)?(\d+(?:\.\d+){0,2})$/u.exec(condition);
    if (!match) return false;
    const result = compare(actual, parts(match[2]));
    return { ">=": result >= 0, "<=": result <= 0, ">": result > 0, "<": result < 0, "=": result === 0 }[match[1] ?? "="];
  });
}

/**
 * Whether the signed release may replace the running one.
 * @returns {{ install: boolean, message: string }}
 */
export function decideUpdate(current, manifest, nodeVersion = process.version) {
  if (current.engine !== manifest.engine) throw new UpdateRefused("The update is for another database engine.");
  if (versionPattern.exec(manifest.version)[4])
    throw new UpdateRefused(`Version ${manifest.version} is a test release; automatic updates install stable releases only.`);
  const order = compareVersions(manifest.version, current.version);
  if (order < 0)
    return { install: false, message: `This website runs ${current.version}, newer than the latest release ${manifest.version}. RotaPress never installs an older version.` };
  if (order === 0) {
    if (manifest.commit !== current.commit)
      throw new UpdateRefused(`The published ${manifest.version} differs from the installed build of ${current.version}.`);
    return { install: false, message: `RotaPress ${current.version} is the latest version.` };
  }
  if (!satisfiesNode(manifest.node, nodeVersion))
    throw new UpdateRefused(`RotaPress ${manifest.version} needs Node.js ${manifest.node}; the scheduled task runs ${nodeVersion}. Choose that version in Setup Node.js App.`);
  // Releases only append reviewed migrations; the migrator would refuse changed history too.
  if (current.migrations.some((tag, index) => manifest.migrations[index] !== tag))
    throw new UpdateRefused(`RotaPress ${manifest.version} does not continue this installation's database history.`);
  return { install: true, message: `RotaPress ${manifest.version} is available.` };
}
