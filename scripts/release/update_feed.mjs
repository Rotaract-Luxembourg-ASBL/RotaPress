import { createHash } from "node:crypto";
import { createWriteStream, rmSync } from "node:fs";
import { once } from "node:events";
import { feedAsset } from "./update_manifest.mjs";

/*
 * Where an installation looks for updates, and bounded downloads from there.
 * Production reads the repository's GitHub Releases through their stable
 * "latest/download" addresses (no API token, no API rate limit). Every hop is
 * HTTPS to GitHub's release hosts; nothing is trusted because of where it came
 * from: the manifest is verified by signature, the archive by its signed checksum.
 * A loopback feed (release:check, tests) replaces GitHub only when configured.
 */

const githubHosts = (host) => host === "github.com" || host.endsWith(".githubusercontent.com");
const repositoryPattern = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/u;

/**
 * @param {{ updates?: { repository?: string } }} release RELEASE.json of the running release
 * @param {string} [override] a loopback feed folder URL for rehearsals (ROTAPRESS_UPDATE_FEED)
 * @returns {{ manifestUrl: string, assetUrl: (tag: string, asset: string) => string, allows: (url: URL) => boolean, source: string } | null}
 */
export function updateFeed(release, override) {
  if (override) {
    const base = new URL(override.endsWith("/") ? override : `${override}/`);
    if (base.protocol !== "http:" || !["127.0.0.1", "[::1]", "localhost"].includes(base.hostname))
      throw new Error("A replacement update feed must be a loopback http:// address.");
    return {
      manifestUrl: new URL(feedAsset, base).href,
      assetUrl: (tag, asset) => new URL(`${encodeURIComponent(tag)}/${encodeURIComponent(asset)}`, base).href,
      allows: (url) => url.origin === base.origin,
      source: "rehearsal feed",
    };
  }
  const repository = release.updates?.repository;
  if (!repositoryPattern.test(repository ?? "")) return null;
  const base = `https://github.com/${repository}/releases`;
  return {
    manifestUrl: `${base}/latest/download/${feedAsset}`,
    assetUrl: (tag, asset) => `${base}/download/${encodeURIComponent(tag)}/${encodeURIComponent(asset)}`,
    allows: (url) => url.protocol === "https:" && githubHosts(url.hostname),
    source: `github.com/${repository}`,
  };
}

/** Thrown for network and HTTP failures; the message is safe to show and store. */
export class FeedUnavailable extends Error {}

async function open(feed, address, { signal, fetchFn = fetch }) {
  let url = new URL(address);
  for (let hop = 0; hop < 6; hop += 1) {
    if (!feed.allows(url)) throw new FeedUnavailable("The update download was redirected to an unexpected address.");
    let response;
    try {
      response = await fetchFn(url, {
        redirect: "manual",
        signal,
        headers: { "user-agent": "RotaPress-updater", accept: "application/octet-stream, application/json" },
      });
    } catch {
      throw new FeedUnavailable(`RotaPress could not reach ${feed.source}. It tries again later.`);
    }
    if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.get("location")) {
      await response.body?.cancel();
      url = new URL(response.headers.get("location"), url);
      continue;
    }
    if (response.status === 404) {
      await response.body?.cancel();
      throw new FeedUnavailable(`No published release was found at ${feed.source}.`);
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new FeedUnavailable(`${feed.source} answered with status ${response.status}. RotaPress tries again later.`);
    }
    return response;
  }
  throw new FeedUnavailable("The update download was redirected too many times.");
}

/**
 * A small text file (the signed manifest or a checksum), at most `maxBytes`,
 * within `timeoutMs` for the whole exchange, redirects and body included.
 */
export async function fetchText(feed, url, { maxBytes = 65_536, timeoutMs = 30_000, fetchFn } = {}) {
  const signal = AbortSignal.timeout(timeoutMs);
  const response = await open(feed, url, { signal, fetchFn });
  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of response.body) {
      total += chunk.length;
      // Leaving the loop cancels the response body.
      if (total > maxBytes) throw new FeedUnavailable("The update information is larger than expected.");
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof FeedUnavailable) throw error;
    throw new FeedUnavailable(`RotaPress could not read the answer from ${feed.source}. It tries again later.`);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Streams an archive to `path`, refusing anything other than the signed size and
 * SHA-256. The partial file is removed on any failure.
 */
export async function downloadVerified(feed, url, path, { size, sha256, fetchFn, timeoutMs = 20 * 60_000 }) {
  const hash = createHash("sha256");
  const output = createWriteStream(path, { flags: "wx", mode: 0o600 });
  let total = 0;
  try {
    const response = await open(feed, url, { signal: AbortSignal.timeout(timeoutMs), fetchFn });
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > 0 && declared !== size)
      throw new FeedUnavailable("The update archive does not have the signed size. Nothing was installed.");
    for await (const chunk of response.body) {
      total += chunk.length;
      if (total > size) throw new FeedUnavailable("The update archive is larger than its signed size. Nothing was installed.");
      hash.update(chunk);
      if (!output.write(chunk)) await once(output, "drain");
    }
    output.end();
    await once(output, "close");
    if (total !== size) throw new FeedUnavailable("The update archive download was incomplete. RotaPress tries again later.");
    if (hash.digest("hex") !== sha256)
      throw new FeedUnavailable("The update archive does not match its signed checksum. Nothing was installed.");
  } catch (error) {
    if (!output.closed) {
      output.destroy();
      await once(output, "close").catch(() => undefined);
    }
    rmSync(path, { force: true });
    throw error;
  }
}
