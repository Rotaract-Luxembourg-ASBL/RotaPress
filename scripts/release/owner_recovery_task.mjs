import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, unlinkSync } from "node:fs";
import { recoverRequestedOwner, recoveryClaimMinutes, RecoveryRefused } from "./owner_recovery.mjs";
import { readSettings, writePrivate } from "./settings.mjs";

/*
 * Owner recovery started on the website's /recovery page, for hosting without
 * Terminal. The website emails a link to the owner email the installer recorded;
 * once the owner opens it and signs in with that verified email, the website
 * writes only owner-recovery-request.json (user identifier, the claim's hash, the
 * confirming session's identifier and the time). The scheduled task
 * (`rotapress.mjs update --scheduled`) takes it first in each run and, with the
 * installer account, does what `recover-owner` does: it checks that the user is
 * still the one verified, approved owner with the recorded email, revokes that
 * owner's other sessions, API keys and AI connections, issues the 15-minute
 * claim and audits. It writes the
 * result to owner-recovery-status.json, without addresses or secrets. The
 * website account cannot issue a claim itself.
 */

/** A request the task did not take within this time is dropped (RecoveryLinkService). */
export const recoveryRequestMaxAgeMs = 30 * 60_000;
const identifier = /^[A-Za-z0-9_-]{1,64}$/u;

/**
 * A small regular file's JSON. Where the platform has O_NOFOLLOW, a link swapped
 * in after the lstat check makes the open fail instead of being followed.
 */
function readRegularJson(path) {
  let descriptor;
  try {
    descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return null;
  }
  try {
    const stat = fstatSync(descriptor);
    return stat.isFile() && stat.size <= 4096 ? JSON.parse(readFileSync(descriptor, "utf8")) : null;
  } catch {
    return null;
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Takes the pending request. Only a regular file counts: a link in its place is
 * removed without being followed. A request of another shape is dropped.
 */
export function takeRecoveryRequest(files, now = Date.now()) {
  let stat;
  try {
    stat = lstatSync(files.recoveryRequest);
  } catch {
    return null;
  }
  const request = stat.isFile() && !stat.isSymbolicLink() && stat.size <= 4096 ? readRegularJson(files.recoveryRequest) : null;
  try {
    unlinkSync(files.recoveryRequest);
  } catch {
    return null; // Another run took it.
  }
  const requestedAt = Date.parse(request?.requestedAt ?? "");
  if (
    request?.format !== 1 ||
    !/^[0-9a-f-]{36}$/u.test(request.id ?? "") ||
    !identifier.test(request.userId ?? "") ||
    !identifier.test(request.keepSessionId ?? "") ||
    !/^[0-9a-f]{64}$/u.test(request.claimHash ?? "") ||
    Number.isNaN(requestedAt)
  )
    return { dropped: true };
  return {
    id: request.id,
    userId: request.userId,
    keepSessionId: request.keepSessionId,
    claimHash: request.claimHash,
    // A request from the future (a clock change) counts as expired too.
    expired: !(now - requestedAt < recoveryRequestMaxAgeMs && requestedAt - now < 60_000),
  };
}

/**
 * The scheduled task's recovery step: idle without a request. It never throws;
 * the result goes to owner-recovery-status.json for the owner's waiting page.
 * @param {{ files: ReturnType<import("./settings.mjs").dataFiles>, deps?: object }} options
 */
export async function runOwnerRecoveryRequest({ files, deps = {} }) {
  const o = { now: () => new Date(), recover: recoverRequestedOwner, ...deps };
  const request = takeRecoveryRequest(files, o.now().getTime());
  if (!request) return { outcome: "idle" };
  if (request.dropped) return { outcome: "dropped" };
  const finish = (outcome, message, recoveryId = null) => {
    const lastResult = { requestId: request.id, userId: request.userId, sessionId: request.keepSessionId,
      at: o.now().toISOString(), outcome, recoveryId, message };
    try {
      writePrivate(files.recoveryStatus, `${JSON.stringify({ format: 1, lastResult })}\n`);
    } catch {
      // The owner's page then reports that nothing happened; the next request tries again.
    }
    return { outcome, message };
  };
  if (request.expired)
    return finish("refused", "The update task did not run within 30 minutes of your request, so nothing was changed. Check the update task, then ask for a new recovery link.");
  try {
    if (!existsSync(files.migrator)) throw new RecoveryRefused("RotaPress is not installed in this data folder.");
    const { recoveryId } = await o.recover(readSettings(files.migrator).MIGRATION_DATABASE_URL, request);
    return finish("issued", `Your other sessions, API keys and AI connections were signed out. Finish within ${recoveryClaimMinutes} minutes.`, recoveryId);
  } catch (error) {
    const code = /^[A-Z][A-Z0-9_]{2,30}$/u.test(error?.code ?? "") ? ` (${error.code})` : "";
    // Our own sentences are shown; driver and system errors only by their code.
    return finish("refused", error instanceof RecoveryRefused ? error.message
      : `Recovery stopped unexpectedly${code}. Nothing was changed; ask for a new recovery link.`);
  }
}
