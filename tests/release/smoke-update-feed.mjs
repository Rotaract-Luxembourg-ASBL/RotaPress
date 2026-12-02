import { generateKeyPairSync } from "node:crypto";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { feedAsset, signManifest } from "../../scripts/release/update_manifest.mjs";
import { startReleaseFeed } from "./release-feed.mjs";

/*
 * Check for updates in the browser checks (B01): a loopback stand-in for GitHub
 * Releases whose answers are signed with a throwaway key that the synthetic
 * release trusts. `<updates>/feed-variants/` holds signed answers: "current" (the
 * installed build), "available" (0.2.0) and "tampered" (changed after signing).
 * The journey copies one to `<updates>/feed/` to choose what the feed serves.
 */

/**
 * @param {{ updates: string, releaseRoot: string, commit: string }} options
 * @returns {Promise<{ url: string, close: () => Promise<void> }>}
 */
export async function startSmokeUpdateFeed({ updates, releaseRoot, commit }) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const keyId = "rotapress-smoke-1";
  mkdirSync(join(releaseRoot, "app", "scripts", "release"), { recursive: true });
  writeFileSync(join(releaseRoot, "app", "scripts", "release", "update-keys.json"), JSON.stringify({ keys: [
    { id: keyId, publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64") }] }));
  const answer = (version, versionCommit) => {
    const name = `rotapress-${version}-${versionCommit.slice(0, 12)}-mariadb`;
    return signManifest({ format: "rotapress-update/1", engine: "mariadb", channel: "stable", version, commit: versionCommit,
      name, archive: `${name}.tar.gz`, tag: `v${version}`, size: 1, unpackedSize: 1, sha256: "0".repeat(64), node: ">=20",
      migrations: [], publishedAt: new Date().toISOString() }, privateKey, keyId);
  };
  const variants = join(updates, "feed-variants");
  const served = join(updates, "feed");
  mkdirSync(variants, { recursive: true });
  mkdirSync(served, { recursive: true });
  const available = answer("0.2.0", "fedcba987654".padEnd(40, "0"));
  const tampered = JSON.parse(available);
  tampered.manifest = tampered.manifest.replace('"0.2.0"', '"0.2.1"');
  writeFileSync(join(variants, "current.json"), answer("0.1.0", commit));
  writeFileSync(join(variants, "available.json"), available);
  writeFileSync(join(variants, "tampered.json"), JSON.stringify(tampered));
  copyFileSync(join(variants, "current.json"), join(served, feedAsset));
  return startReleaseFeed(served);
}
