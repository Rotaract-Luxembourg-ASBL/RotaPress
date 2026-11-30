import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterEach, expect, it } from "vitest";
import { session, user } from "@schema/auth";
import { auditEntry, membership, organization, ownerRecovery } from "@schema/club";
import type { Database } from "../../src/infrastructure/database/client";
import type { TrustedActor } from "../../src/core/authorization/AuthorizationService";
import {
  RecoveryLinkService,
  type RecoveryLinkMailer,
} from "../../src/core/installation/RecoveryLinkService";
import { RecoveryService } from "../../src/core/installation/RecoveryService";
import { RecoveryLinkFiles } from "../../src/infrastructure/hosting/recovery_link_files";
import { isPrivilegeDenial } from "../support/database";

/*
 * Owner recovery by email on shared hosting (C01), on the real database with the
 * restricted website account: only the recorded owner email gets a link, asking
 * changes nothing, starting needs that link plus the owner's current verified
 * sign-in, and the website never revokes sessions or issues the claim itself.
 * The scheduled task's side runs on real MariaDB in tests/mariadb/owner-recovery.
 */

const appUrl = "https://club.rotapress-example.org";
const minutes = (count: number) => count * 60_000;
const secretOf = (link: string) => link.split("#recovery=")[1] ?? "";
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const invalid = { code: "RECOVERY_LINK_INVALID" };

export function recoveryLinkChecks(
  get: () => {
    db: Database;
    migrator: Database;
    actor: (label: string) => Promise<TrustedActor>;
    installedClub: () => Promise<{ owner: TrustedActor; access: { organizationId: string } }>;
  },
) {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  function harness() {
    const { db } = get();
    const directory = mkdtempSync(join(tmpdir(), "rotapress-recovery-"));
    folders.push(directory);
    const files = new RecoveryLinkFiles(directory);
    const sent: { to: string; link: string }[] = [];
    // Links, emails and requests age with this clock; the database keeps real time.
    const clock = { at: Date.now() };
    const task = { seen: new Date(clock.at).toISOString() as string | null };
    const service = (mailer?: RecoveryLinkMailer) =>
      new RecoveryLinkService(
        db,
        mailer ?? {
          sendOwnerRecoveryLink: async (to, link) => {
            sent.push({ to, link });
          },
        },
        appUrl,
        files,
        { lastRunAt: async () => task.seen },
        () => new Date(clock.at),
      );
    return {
      directory,
      files,
      sent,
      clock,
      task,
      service,
      links: service(),
      advance: (milliseconds: number) => {
        clock.at += milliseconds;
      },
      lastSecret: () => secretOf(sent.at(-1)?.link ?? ""),
    };
  }
  async function signedIn(userId: string, id: string) {
    await get().db.insert(session).values({
      id,
      userId,
      token: randomUUID(),
      expiresAt: new Date(Date.now() + minutes(60)),
      authMethod: "email-otp",
    });
  }
  async function sessions(userId: string) {
    const found = await get()
      .db.select({ id: session.id })
      .from(session)
      .where(eq(session.userId, userId));
    return found.map((row) => row.id).sort();
  }
  async function audits(action: string) {
    return get().migrator.select().from(auditEntry).where(eq(auditEntry.action, action));
  }

  it("C01 recovery link: only the recorded owner email gets a link, and asking changes no session, claim or role", async () => {
    const { migrator, actor, installedClub } = get();
    const { owner, access } = await installedClub();
    const other = await actor("recovery-other");
    await signedIn(owner.userId, "owner-phone");
    const { links, sent, directory } = harness();

    expect(await links.request(other.email)).toBe("ignored");
    await expect(links.request("not an email")).rejects.toThrow();
    expect(sent).toHaveLength(0);
    expect(await links.request(`  ${owner.email.toUpperCase()} `)).toBe("sent");
    expect(sent).toEqual([
      { to: owner.email, link: expect.stringMatching(/^https:\/\/club\.rotapress-example\.org\/recovery#recovery=[A-Za-z0-9_-]{43}$/u) },
    ]);
    expect(await sessions(owner.userId)).toEqual(["owner-phone"]);
    expect(await migrator.select().from(ownerRecovery)).toEqual([]);
    const [role] = await migrator.select({ role: membership.role, status: membership.status }).from(membership)
      .where(eq(membership.userId, owner.userId));
    expect(role).toEqual({ role: "owner", status: "approved" });
    // Audited without an actor: nobody signed in to ask.
    expect(await audits("owner.recovery.link_sent")).toMatchObject([
      { organizationId: access.organizationId, actorUserId: null, targetId: owner.userId },
    ]);
    const secret = secretOf(sent[0]!.link);
    for (const name of readdirSync(directory)) {
      const text = readFileSync(join(directory, name), "utf8");
      expect(text).not.toContain(owner.email);
      expect(text).not.toContain(secret);
    }

    // Another owner is not the owner the installer recorded.
    const second = await actor("recovery-second-owner");
    await migrator.insert(membership).values({
      organizationId: access.organizationId, userId: second.userId, role: "owner", status: "approved",
    });
    expect(await links.request(second.email)).toBe("ignored");
    // The recorded owner must still have a verified email and be an approved owner.
    await migrator.update(user).set({ emailVerified: false }).where(eq(user.id, owner.userId));
    expect(await links.request(owner.email)).toBe("ignored");
    await migrator.update(user).set({ emailVerified: true }).where(eq(user.id, owner.userId));
    await migrator.update(membership).set({ status: "suspended" })
      .where(and(eq(membership.userId, owner.userId), eq(membership.organizationId, access.organizationId)));
    expect(await links.request(owner.email)).toBe("ignored");
    expect(sent).toHaveLength(1);
  });

  it("C01 recovery link: starting needs the link and the recorded owner's verified, recent sign-in; the website revokes nothing; replay and expiry are refused", async () => {
    const { db, migrator, actor, installedClub } = get();
    const { owner, access } = await installedClub();
    const outsider = await actor("recovery-outsider");
    await signedIn(owner.userId, owner.sessionId);
    await signedIn(owner.userId, "owner-laptop");
    const h = harness();
    expect(await h.links.request(owner.email)).toBe("sent");
    const secret = h.lastSecret();

    await expect(h.links.start(outsider, secret)).rejects.toMatchObject(invalid);
    await expect(h.links.start({ ...owner, emailVerified: false }, secret)).rejects.toMatchObject({
      code: "VERIFIED_IDENTITY_REQUIRED",
    });
    await expect(
      h.links.start({ ...owner, authenticatedAt: new Date(Date.now() - minutes(13 * 60)) }, secret),
    ).rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
    await expect(h.links.start(owner, "x".repeat(43))).rejects.toMatchObject(invalid);
    await expect(h.links.start(owner, "short")).rejects.toMatchObject(invalid);
    // Without the update task nothing could finish it; the link stays usable.
    h.task.seen = null;
    await expect(h.links.start(owner, secret)).rejects.toMatchObject({ code: "RECOVERY_TASK_MISSING" });
    h.task.seen = new Date(h.clock.at).toISOString();
    expect(await h.files.pendingRequest()).toBeNull();
    expect(await h.links.progress(owner, true)).toMatchObject({ state: "none", link: true, task: { state: "ok" } });

    expect(await h.links.start(owner, secret)).toMatchObject({ available: true, state: "waiting", link: true });
    const request = await h.files.pendingRequest();
    expect(request).toMatchObject({ userId: owner.userId, claimHash: sha256(secret), keepSessionId: owner.sessionId });
    // The website account revoked no session and issued no claim, and cannot.
    expect(await sessions(owner.userId)).toEqual([owner.sessionId, "owner-laptop"].sort());
    expect(await migrator.select().from(ownerRecovery)).toEqual([]);
    await expect(
      db.insert(ownerRecovery).values({
        id: randomUUID(), organizationId: access.organizationId, userId: owner.userId, nominatedEmail: owner.email,
        claimHash: sha256("website"), expiresAt: new Date(Date.now() + minutes(15)),
      }),
    ).rejects.toSatisfy(isPrivilegeDenial);
    expect(await audits("owner.recovery.link_confirmed")).toMatchObject([
      { organizationId: access.organizationId, actorUserId: owner.userId, targetId: request!.id },
    ]);
    expect(await h.links.progress(outsider, true)).toMatchObject({ state: "none", task: { lastRunAt: null } });
    // Another session of the owner, such as one left on a lost device, sees nothing.
    const lostDevice = { ...owner, sessionId: "owner-laptop" };
    expect(await h.links.progress(lostDevice, true)).toMatchObject({ state: "none", requestedAt: null });
    expect(await h.links.progress(owner, true)).toMatchObject({
      state: "waiting", task: { lastRunAt: h.task.seen },
    });

    // A confirmed link is used up, and so is every other link sent before.
    await expect(h.links.start(owner, secret)).rejects.toMatchObject(invalid);
    expect(await h.links.request(owner.email)).toBe("sent");
    const second = h.lastSecret();
    expect(await h.links.request(owner.email)).toBe("sent");
    await expect(h.links.start(owner, second)).resolves.toMatchObject({ state: "waiting" });
    await expect(h.links.start(owner, h.lastSecret())).rejects.toMatchObject(invalid);

    // A link works for one hour.
    h.advance(minutes(61));
    expect(await h.links.request(owner.email)).toBe("sent");
    const late = h.lastSecret();
    h.advance(minutes(61));
    await expect(h.links.start(owner, late)).rejects.toMatchObject(invalid);
  });

  it("C01 recovery link: at most three emails an hour and ten a day, failed ones included; a later request never cancels an earlier link", async () => {
    const { installedClub } = get();
    const { owner } = await installedClub();
    const h = harness();
    const failing = h.service({
      sendOwnerRecoveryLink: async () => {
        throw new Error("MAIL_DELIVERY_UNAVAILABLE");
      },
    });
    expect(await h.links.request(owner.email)).toBe("sent");
    const first = h.lastSecret();
    expect(await h.links.request(owner.email)).toBe("sent");
    expect(await h.links.request(owner.email)).toBe("sent");
    expect(await h.links.request(owner.email)).toBe("limited");
    expect(h.sent).toHaveLength(3);
    // The first link still works after the later ones.
    await expect(h.links.start(owner, first)).resolves.toMatchObject({ state: "waiting" });

    h.advance(minutes(61));
    for (let attempt = 0; attempt < 3; attempt++) expect(await failing.request(owner.email)).toBe("undelivered");
    expect(await h.links.request(owner.email)).toBe("limited");
    h.advance(minutes(61));
    for (let attempt = 0; attempt < 3; attempt++) expect(await h.links.request(owner.email)).toBe("sent");
    h.advance(minutes(61));
    expect(await h.links.request(owner.email)).toBe("sent");
    // Ten in the last day, though only one this hour.
    expect(await h.links.request(owner.email)).toBe("limited");
    h.advance(minutes(24 * 60 - 3 * 61 + 1));
    expect(await h.links.request(owner.email)).toBe("sent");
    expect(h.sent).toHaveLength(8);
  });

  it("C01 recovery link: a signed-in session of the recorded owner has its own allowance that anonymous requests cannot use up", async () => {
    const { actor, installedClub } = get();
    const { owner } = await installedClub();
    const other = await actor("recovery-allowance-other");
    const h = harness();
    for (let attempt = 0; attempt < 3; attempt++) expect(await h.links.request(owner.email)).toBe("sent");
    expect(await h.links.request(owner.email)).toBe("limited");
    const session = { userId: owner.userId, sessionId: owner.sessionId };
    for (let attempt = 0; attempt < 3; attempt++) expect(await h.links.request(owner.email, session)).toBe("sent");
    expect(await h.links.request(owner.email, session)).toBe("limited");
    // Each session counts on its own; anonymous requests stay limited.
    expect(await h.links.request(owner.email, { ...session, sessionId: "owner-second-browser" })).toBe("sent");
    expect(await h.links.request(owner.email)).toBe("limited");
    // A session of anyone else, or for another address, gets nothing.
    expect(await h.links.request(owner.email, { userId: other.userId, sessionId: other.sessionId })).toBe("ignored");
    expect(await h.links.request(other.email, { userId: other.userId, sessionId: other.sessionId })).toBe("ignored");
    expect(h.sent).toHaveLength(7);
    expect(h.sent.every((sent) => sent.to === owner.email)).toBe(true);
    // Which sessions may use it: recent, verified sessions of the recorded owner.
    expect(await h.links.recordedOwnerSession(owner)).toBe(true);
    expect(await h.links.recordedOwnerSession(other)).toBe(false);
    expect(await h.links.recordedOwnerSession({ ...owner, authenticatedAt: new Date(Date.now() - minutes(13 * 60)) })).toBe(false);
    expect(await h.links.recordedOwnerSession({ ...owner, emailVerified: false })).toBe(false);
  });

  it("C01 recovery by email: the task's claim is the link's secret, redeemed once by the confirming session without changing the sign-in method; waiting, refusal and expiry are reported", async () => {
    const { db, migrator, actor, installedClub } = get();
    const { owner, access } = await installedClub();
    const outsider = await actor("recovery-progress-outsider");
    const h = harness();
    await h.links.request(owner.email);
    const secret = h.lastSecret();
    await h.links.start(owner, secret);
    const request = (await h.files.pendingRequest())!;
    expect(await h.links.progress(owner, true)).toMatchObject({ state: "waiting" });
    // A request the task never took is reported as expired after 30 minutes.
    h.advance(minutes(31));
    expect(await h.links.progress(owner, true)).toMatchObject({ state: "expired" });
    h.advance(-minutes(31));

    // What the scheduled task does with the installer account (run for real in M10).
    const recoveryId = randomUUID();
    await migrator.insert(ownerRecovery).values({
      id: recoveryId, organizationId: access.organizationId, userId: owner.userId, nominatedEmail: owner.email,
      claimHash: request.claimHash, expiresAt: new Date(Date.now() + minutes(15)),
    });
    rmSync(join(h.directory, "owner-recovery-request.json"));
    const result = (outcome: "issued" | "refused", message: string) =>
      writeFileSync(join(h.directory, "owner-recovery-status.json"), JSON.stringify({
        format: 1,
        lastResult: { requestId: request.id, userId: owner.userId, sessionId: owner.sessionId,
          at: new Date(h.clock.at).toISOString(), outcome,
          recoveryId: outcome === "issued" ? recoveryId : null, message },
      }));
    result("issued", "Your other sessions were signed out.");
    expect(await h.links.progress(owner, true)).toMatchObject({ state: "ready", link: true });
    expect(await h.links.progress(outsider, true)).toMatchObject({ state: "none" });
    expect(await h.links.progress({ ...owner, sessionId: "owner-laptop" }, true)).toMatchObject({ state: "none" });
    const browser = { resetSignInPolicy: false };
    await expect(new RecoveryService(db).complete(outsider, { claim: secret }, browser)).rejects.toMatchObject({
      code: "RECOVERY_CLAIM_INVALID",
    });
    // A Google-only club confirmed with a Google session stays Google-only:
    // recovery by email does not reopen email codes for staff.
    await migrator.update(organization).set({ staffAuthPolicy: "google" })
      .where(eq(organization.id, access.organizationId));
    const google = { ...owner, authMethod: "google" as const };
    await new RecoveryService(db).complete(google, { claim: secret }, browser);
    const [club] = await migrator.select({ policy: organization.staffAuthPolicy }).from(organization)
      .where(eq(organization.id, access.organizationId));
    expect(club?.policy).toBe("google");
    expect(await h.links.progress(owner, false)).toMatchObject({ state: "completed" });
    await expect(new RecoveryService(db).complete(google, { claim: secret }, browser)).rejects.toMatchObject({
      code: "RECOVERY_CLAIM_INVALID",
    });
    expect(await audits("owner.recovery.completed")).toMatchObject([{ actorUserId: owner.userId, targetId: recoveryId }]);

    result("refused", "Owner membership changed; recovery was not issued.");
    expect(await h.links.progress(owner, false)).toMatchObject({
      state: "refused", message: "Owner membership changed; recovery was not issued.",
    });
    // Results are shown for two hours only.
    h.advance(minutes(121));
    expect(await h.links.progress(owner, false)).toMatchObject({ state: "none" });
  });
}
