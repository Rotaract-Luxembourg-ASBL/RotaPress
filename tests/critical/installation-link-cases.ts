import { createHash, randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { installation, membership } from "@schema/club";
import type { Database } from "../../src/infrastructure/database/client";
import type { TrustedActor } from "../../src/core/authorization/AuthorizationService";
import { RequestLimiter } from "../../src/core/RequestLimiter";
import { InstallationService } from "../../src/core/installation/InstallationService";
import { DatabaseInstallationStore } from "../../src/core/installation/DatabaseInstallationStore";
import {
  SetupLinkService,
  type SetupLinkMailer,
} from "../../src/core/installation/SetupLinkService";
import { CredentialCipher } from "../../src/infrastructure/security/CredentialCipher";
import { EmailDelivery } from "../../src/integrations/email/EmailDelivery";
import { ApplicationMailer } from "../../src/infrastructure/email/ApplicationMailer";
import { CalendarEmailPreferences } from "../../src/features/calendar/CalendarEmailPreferences";

/*
 * "Email a new setup link" on shared hosting (C01): the restricted website account
 * replaces an open claim, the link goes only to the recorded owner email, and setup
 * still needs that verified identity. Real database; synthetic mailbox.
 */

const appUrl = "https://club.rotapress-example.org";
const identity = {
  name: "Fictional Community Club",
  tagline: "Synthetic setup link club",
  description: "",
  locale: "en" as const,
  timezone: "Europe/Luxembourg",
  accentColor: "#25636b",
};
const claimOf = (link: string) => link.split("#setup=")[1] ?? "";

export function installationLinkChecks(
  get: () => {
    db: Database;
    actor: (label: string) => Promise<TrustedActor>;
    prepareClaim: (actor: TrustedActor) => Promise<unknown>;
  },
) {
  function harness(mailer?: SetupLinkMailer) {
    const { db } = get();
    const sent: { to: string; link: string }[] = [];
    const replaced = vi.fn(async () => undefined);
    // The real limiter on the real table, in a bucket of this test's own.
    const real = new RequestLimiter(db);
    const bucket = randomUUID();
    const limiter = {
      consume: (scope: string, id: string, max: number, window?: number) =>
        real.consume(scope, `${id}:${bucket}`, max, window),
    };
    const mailbox: SetupLinkMailer = mailer ?? {
      sendSetupLink: async (to, link) => {
        sent.push({ to, link });
      },
    };
    const store = new DatabaseInstallationStore(db);
    return {
      db,
      sent,
      replaced,
      limiter,
      installer: new InstallationService(store),
      links: new SetupLinkService(store, mailbox, limiter, appUrl, { replaced }),
      state: async () =>
        (await db.select().from(installation).where(eq(installation.id, 1)))[0],
    };
  }
  async function expiredClaim(owner: TrustedActor) {
    const { db, prepareClaim } = get();
    await prepareClaim(owner);
    await db
      .update(installation)
      .set({ claimExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(installation.id, 1));
  }

  it("C01 setup link: only the recorded owner email receives a new link; it replaces the old one and still needs the verified owner", async () => {
    const { actor } = get();
    const owner = await actor("link-owner");
    const other = await actor("link-other");
    await expiredClaim(owner);
    const { db, sent, replaced, installer, links, state } = harness();
    const before = await state();

    expect(await links.request(other.email)).toBe("ignored");
    await expect(links.request("not an email")).rejects.toThrow();
    expect(sent).toHaveLength(0);
    expect(await state()).toEqual(before);

    const started = Date.now();
    expect(await links.request(`  ${owner.email.toUpperCase()} `)).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(owner.email);
    expect(sent[0]!.link).toMatch(/^https:\/\/club\.rotapress-example\.org\/setup#setup=[A-Za-z0-9_-]{43}$/u);
    const first = claimOf(sent[0]!.link);
    const renewed = await state();
    expect(renewed?.claimHash).toBe(createHash("sha256").update(first).digest("hex"));
    expect(renewed?.nominatedEmail).toBe(owner.email);
    expect(renewed?.completedAt).toBeNull();
    const lifetime = renewed!.claimExpiresAt!.getTime() - started;
    expect(lifetime).toBeGreaterThan(59 * 60_000);
    expect(lifetime).toBeLessThanOrEqual(60 * 60_000 + 5_000);
    expect(replaced).toHaveBeenCalledOnce();
    expect(await installer.acceptsClaim(first)).toBe(true);
    expect(await db.select().from(membership)).toHaveLength(0);

    // A new claim is not a login: only the verified nominated identity can use it.
    await expect(installer.complete(other, { ...identity, claim: first }))
      .rejects.toMatchObject({ code: "SETUP_CLAIM_INVALID" });
    await expect(installer.complete({ ...owner, emailVerified: false }, { ...identity, claim: first }))
      .rejects.toMatchObject({ code: "VERIFIED_IDENTITY_REQUIRED" });

    expect(await links.request(owner.email)).toBe("sent");
    const second = claimOf(sent[1]!.link);
    expect(second).not.toBe(first);
    expect(await installer.acceptsClaim(first)).toBe(false);
    expect(await installer.acceptsClaim(second)).toBe(true);
    await expect(installer.complete(owner, { ...identity, claim: first }))
      .rejects.toMatchObject({ code: "SETUP_CLAIM_INVALID" });
    await installer.complete(owner, { ...identity, claim: second });
    expect(await db.select().from(membership)).toMatchObject([
      { userId: owner.userId, role: "owner", status: "approved" },
    ]);

    // Once set up, nobody can reopen the installation with a new link.
    expect(await links.request(owner.email)).toBe("ignored");
    expect(sent).toHaveLength(2);
    expect(await state()).toMatchObject({ claimHash: null, claimExpiresAt: null });
    expect(await installer.acceptsClaim(second)).toBe(false);
  });

  it("C01 setup link: a failed email keeps the previous link, and the owner gets at most three links an hour", async () => {
    const { actor } = get();
    const owner = await actor("link-budget");
    const other = await actor("link-stranger");
    await expiredClaim(owner);
    const { sent, replaced, installer, links, limiter, state } = harness();
    const failing = new SetupLinkService(
      new DatabaseInstallationStore(get().db),
      { sendSetupLink: async () => { throw new Error("MAIL_DELIVERY_UNAVAILABLE"); } },
      limiter,
      appUrl,
      { replaced },
    );
    // Other addresses do not use up the owner's emails.
    for (let attempt = 0; attempt < 5; attempt++)
      expect(await links.request(other.email)).toBe("ignored");
    expect(await links.request(owner.email)).toBe("sent");
    const working = claimOf(sent[0]!.link);
    const saved = await state();

    expect(await failing.request(owner.email)).toBe("undelivered");
    expect(await state()).toEqual(saved);
    expect(await installer.acceptsClaim(working)).toBe(true);
    expect(replaced).toHaveBeenCalledOnce();

    expect(await links.request(owner.email)).toBe("sent");
    const latest = claimOf(sent[1]!.link);
    expect(await links.request(owner.email)).toBe("limited");
    expect(sent).toHaveLength(2);
    expect(await installer.acceptsClaim(latest)).toBe(true);
    expect(await installer.acceptsClaim(working)).toBe(false);
  });

  it("C01 setup link: racing requests leave only the last emailed link, and a racing setup creates one owner", async () => {
    const { actor } = get();
    const owner = await actor("link-race");
    await expiredClaim(owner);
    const { db, sent, installer, links, state } = harness();
    expect(await Promise.all([links.request(owner.email), links.request(owner.email)]))
      .toEqual(["sent", "sent"]);
    // Each email is sent while its request holds the installation row.
    const [earlier, later] = sent.map((item) => claimOf(item.link));
    expect(await installer.acceptsClaim(earlier!)).toBe(false);
    expect(await installer.acceptsClaim(later!)).toBe(true);

    const [setup, request] = await Promise.allSettled([
      installer.complete(owner, { ...identity, claim: later }),
      links.request(owner.email),
    ]);
    const final = await state();
    if (setup.status === "fulfilled") {
      expect(request).toMatchObject({ status: "fulfilled", value: "ignored" });
      expect(final).toMatchObject({ claimHash: null, claimExpiresAt: null });
      expect(await db.select().from(membership)).toHaveLength(1);
    } else {
      expect(setup.reason).toMatchObject({ code: "SETUP_CLAIM_INVALID" });
      expect(request).toMatchObject({ status: "fulfilled", value: "sent" });
      expect(final?.claimHash).toBe(
        createHash("sha256").update(claimOf(sent[2]!.link)).digest("hex"),
      );
      expect(await db.select().from(membership)).toHaveLength(0);
    }
  });

  it("C01 setup link: the email comes from the installer's sender to the recorded owner only", async () => {
    const { db, actor } = get();
    const owner = await actor("link-mail");
    await expiredClaim(owner);
    const send = vi.fn(async () => {});
    const connection = {
      provider: "resend" as const,
      secret: `re_${randomBytes(24).toString("hex")}`,
      from: { name: "Fictional Community Club", address: "club@rotapress-example.org" },
    };
    const cipher = new CredentialCipher(randomBytes(32).toString("hex"));
    const preferences = new CalendarEmailPreferences(db, randomBytes(32).toString("hex"), appUrl);
    const mailer = new ApplicationMailer(
      db,
      new EmailDelivery(db, cipher, { remoteEnabled: true, send }, connection),
      preferences,
    );
    const { links, installer } = harness(mailer);
    expect(await links.request(owner.email)).toBe("sent");
    expect(send).toHaveBeenCalledOnce();
    const [usedConnection, message] = send.mock.calls[0] as unknown as [
      unknown,
      { to: string; subject: string; text: string; html: string },
    ];
    expect(usedConnection).toBe(connection);
    expect(message.to).toBe(owner.email);
    expect(message.subject).toBe("Set up Fictional Community Club on RotaPress");
    const claim = /#setup=([A-Za-z0-9_-]{43})/u.exec(message.text)?.[1] ?? "";
    expect(await installer.acceptsClaim(claim)).toBe(true);
    expect(message.html).toContain(`${appUrl}/setup#setup=${claim}`);
    expect(message.text).toContain(`${appUrl}/install`);
    expect(message.text).not.toContain(connection.secret);

    // Without a ready server sender nothing is sent and the link is unchanged.
    const unready = new ApplicationMailer(
      db,
      new EmailDelivery(db, cipher, { remoteEnabled: false, send }, connection),
      preferences,
    );
    const { links: blocked } = harness(unready);
    expect(await blocked.request(owner.email)).toBe("undelivered");
    expect(send).toHaveBeenCalledOnce();
    expect(await installer.acceptsClaim(claim)).toBe(true);
  });
}
