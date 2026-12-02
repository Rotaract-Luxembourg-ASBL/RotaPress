import { fetchText, FeedUnavailable } from "./update_feed.mjs";
import { decideUpdate, UpdateRefused, verifyManifest } from "./update_manifest.mjs";

/*
 * "Is there a newer RotaPress?", asked the same way by the update task and by the
 * website's Check for updates: the signed manifest from the feed named in the
 * running release, verified with the keys shipped in that release, then the same
 * decision. The answer is the change to update-status.json; a failed or refused
 * check never names a version. Node built-ins only: the website bundles it.
 */

/**
 * @typedef {{ name: string, version: string, commit: string, engine: string, migrations: string[] }} Release
 * @typedef {ReturnType<typeof import("./update_feed.mjs").updateFeed>} Feed
 * @typedef {{ at: string, outcome: "current" | "available" | "failed" | "refused", message: string,
 *   local?: true, source?: "website" }} LastCheck
 * @typedef {{ lastCheck: LastCheck, available: { version: string, publishedAt: string, notesUrl: string | null } | null }} CheckChange
 */

/**
 * Reasons this installation cannot check at all, decided without asking the feed.
 * @param {{ stable: boolean, feed: Feed, keys: Map<string, unknown> }} installation
 * @returns {string | null}
 */
export function localRefusal({ stable, feed, keys }) {
  if (!stable)
    return "Automatic updates need the RotaPress application folder. Follow “Move to automatic updates” in the automatic updates guide.";
  if (!feed) return "This release does not say where updates are published.";
  if (!keys.size) return "This release has no update signing key yet. Automatic updates start with a release that includes one.";
  return null;
}

/** The status change for a check that could not ask the feed or was refused. */
export const checkFailed = (at, outcome, message, extra = {}) => ({
  lastCheck: { at, outcome, message, ...extra },
  available: null,
});

/**
 * Fetches and verifies the signed manifest and decides whether it may replace the
 * running release. Network and signature problems become a "failed" or "refused"
 * change; anything else is a programming error and is thrown.
 * @param {{ current: Release, feed: NonNullable<Feed>, keys: Map<string, import("node:crypto").KeyObject>,
 *   at: () => string, nodeVersion?: string, fetchFn?: typeof fetch, timeoutMs?: number, maxBytes?: number }} options
 * @returns {Promise<{ outcome: "available" | "current" | "failed" | "refused", message: string,
 *   manifest: import("./update_manifest.mjs").Manifest | null, notesUrl: string | null, change: CheckChange }>}
 */
export async function checkFeed({ current, feed, keys, at, nodeVersion = process.version, fetchFn, timeoutMs, maxBytes }) {
  let manifest;
  let decision;
  try {
    manifest = verifyManifest(await fetchText(feed, feed.manifestUrl, { fetchFn, timeoutMs, maxBytes }), keys);
    decision = decideUpdate(current, manifest, nodeVersion);
  } catch (error) {
    if (!(error instanceof UpdateRefused || error instanceof FeedUnavailable)) throw error;
    const outcome = error instanceof UpdateRefused ? "refused" : "failed";
    return { outcome, message: error.message, manifest: null, notesUrl: null, change: checkFailed(at(), outcome, error.message) };
  }
  const notesUrl = feed.source.startsWith("github.com/") ? `https://${feed.source}/releases/tag/${manifest.tag}` : null;
  const outcome = decision.install ? "available" : "current";
  return {
    outcome,
    message: decision.message,
    manifest,
    notesUrl,
    change: {
      lastCheck: { at: at(), outcome, message: decision.message },
      available: decision.install ? { version: manifest.version, publishedAt: manifest.publishedAt, notesUrl } : null,
    },
  };
}
