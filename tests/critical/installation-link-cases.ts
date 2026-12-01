import { createHash, randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { installation, membership } from "@schema/club";
import { emailConnection } from "@schema/email";
import { sealEmailSecret } from "../../scripts/release/credential_envelope.mjs";
import type { Database } from "../../src/infrastructure/database/client";
import type { TrustedActor } from "../../src/core/authorization/AuthorizationService";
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
 * still needs that verified identity. Real database; synthetic mailbox and clock.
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
const minutes = (count: number) => count * 60_000;
const claimOf = (link: string) => link.split("#setup=")[1] ?? "";
const hashOf = (claim: string) => createHash("sha256").update(claim).digest("hex");
const failingMailbox: SetupLinkMailer = {
  sendSetupLink: async () => {
    throw new Error("MAIL_DELIVERY_UNAVAILABLE");
  },
};

export function installationLinkChecks(
  get: () => {
    db: Database;
    actor: (label: string) => Promise<TrustedActor>;
    prepareClaim: (actor: TrustedActor) => Promise<unknown>;
  },
) {
  function harness() {
    const { db } = get();
    const sent: { to: string; link: string }[] = [];
    const replaced = vi.fn(async () => undefined);
    // The data folder's records (SetupLinkFile), kept in memory here.
    const attempts: Date[] = [];
    const records = {
      attempts: async () => [...attempts],
      attempted: async (at: Date) => {
        attempts.push(at);
      },
      replaced,
    };
    // Claims and attempts age with this clock; the database keeps real time.
    const clock = { at: Date.now() };
    const store = new DatabaseInstallationStore(db);
    const service = (mailer?: SetupLinkMailer) =>
      new SetupLinkService(
        store,
        mailer ?? {
          sendSetupLink: async (to, link) => {
            sent.push({ to, link });
          },
        },
        appUrl,
        records,
        () => new Date(clock.at),
      );
    return {
      db,
      sent,
      replaced,
      attempts,
      clock,
      store,
      service,
      links: service(),
      advance: (milliseconds: number) => {
        clock.at += milliseconds;
      },
      installer: new InstallationService(store),
      state: async () =>
        (await db.select().from(installation).where(eq(installation.id, 1)))[0],
    };
  }
  async function claimIssued(owner: TrustedActor, minutesAgo: number) {
    const { db, prepareClaim } = get();
    await prepareClaim(owner);
    await db
      .update(installation)
      .set({ claimExpiresAt: new Date(Date.now() + minutes(60 - minutesAgo)) })
      .where(eq(installation.id, 1));
  }

  it("C01 setup link: only the recorded owner email receives a new link; it replaces the old one and still needs the verified owner", async () => {
    const { actor } = get();
    const owner = await actor("link-owner");
    const other = await actor("link-other");
    await claimIssued(owner, 75);
    const { db, sent, replaced, installer, links, clock, advance, state } = harness();
    const before = await state();

    expect(await links.request(other.email)).toBe("ignored");
    await expect(links.request("not an email")).rejects.toThrow();
    expect(sent).toHaveLength(0);
    expect(await state()).toEqual(before);

    expect(await links.request(`  ${owner.email.toUpperCase()} `)).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(owner.email);
    expect(sent[0]!.link).toMatch(/^https:\/\/club\.rotapress-example\.org\/setup#setup=[A-Za-z0-9_-]{43}$/u);
    const first = claimOf(sent[0]!.link);
    const renewed = await state();
    expect(renewed).toMatchObject({ claimHash: hashOf(first), nominatedEmail: owner.email, completedAt: null });
    expect(renewed!.claimExpiresAt!.getTime() - clock.at).toBe(minutes(60));
    expect(replaced).toHaveBeenCalledOnce();
    expect(await installer.acceptsClaim(first)).toBe(true);
    expect(await db.select().from(membership)).toHaveLength(0);

    // A new claim is not a login: only the verified nominated identity can use it.
    await expect(installer.complete(other, { ...identity, claim: first }))
      .rejects.toMatchObject({ code: "SETUP_CLAIM_INVALID" });
    await expect(installer.complete({ ...owner, emailVerified: false }, { ...identity, claim: first }))
      .rejects.toMatchObject({ code: "VERIFIED_IDENTITY_REQUIRED" });

    advance(minutes(11));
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
    advance(minutes(11));
    expect(await links.request(owner.email)).toBe("ignored");
    expect(sent).toHaveLength(2);
    expect(await state()).toMatchObject({ claimHash: null, claimExpiresAt: null });
    expect(await installer.acceptsClaim(second)).toBe(false);
  });

  it("C01 setup link: a link younger than ten minutes is kept, so a replacement cannot strand the owner", async () => {
    const { actor } = get();
    const owner = await actor("link-young");
    await claimIssued(owner, 5);
    const { sent, replaced, links, advance, state, installer } = harness();
    const young = await state();
    expect(await links.request(owner.email)).toBe("recent");
    expect(await links.request(owner.email)).toBe("recent");
    expect(sent).toHaveLength(0);
    expect(replaced).not.toHaveBeenCalled();
    expect(await state()).toEqual(young);

    advance(minutes(6));
    expect(await links.request(owner.email)).toBe("sent");
    const fresh = claimOf(sent[0]!.link);
    // The new link is young in turn: asking again keeps it working.
    expect(await links.request(owner.email)).toBe("recent");
    advance(minutes(9));
    expect(await links.request(owner.email)).toBe("recent");
    expect(sent).toHaveLength(1);
    expect(await installer.acceptsClaim(fresh)).toBe(true);
  });

  it("C01 setup link: a failed email keeps the previous link; the owner gets at most three links an hour and ten a day", async () => {
    const { actor } = get();
    const owner = await actor("link-budget");
    const other = await actor("link-stranger");
    await claimIssued(owner, 75);
    const { sent, replaced, installer, links, service, advance, state } = harness();
    // Other addresses do not use up the owner's emails.
    for (let attempt = 0; attempt < 5; attempt++)
      expect(await links.request(other.email)).toBe("ignored");
    expect(await links.request(owner.email)).toBe("sent");
    const working = claimOf(sent[0]!.link);
    const saved = await state();

    advance(minutes(11));
    expect(await service(failingMailbox).request(owner.email)).toBe("undelivered");
    expect(await state()).toEqual(saved);
    expect(await installer.acceptsClaim(working)).toBe(true);
    expect(replaced).toHaveBeenCalledOnce();

    expect(await links.request(owner.email)).toBe("sent");
    const latest = claimOf(sent[1]!.link);
    advance(minutes(11));
    expect(await links.request(owner.email)).toBe("limited");
    expect(sent).toHaveLength(2);
    expect(await installer.acceptsClaim(latest)).toBe(true);
    expect(await installer.acceptsClaim(working)).toBe(false);

    // The daily cap holds even when this hour's budget is free.
    const daily = harness();
    // This harness's clock starts now; the latest link was issued 11 minutes ahead.
    daily.advance(minutes(23));
    for (let hour = 2; hour < 12; hour++)
      daily.attempts.push(new Date(daily.clock.at - minutes(60 * hour)));
    expect(await daily.links.request(owner.email)).toBe("limited");
    daily.attempts.shift();
    expect(await daily.links.request(owner.email)).toBe("sent");
    expect(daily.sent).toHaveLength(1);
    expect(await installer.acceptsClaim(latest)).toBe(false);

    // Without the data folder's records no caps can be kept, so nothing is sent.
    const unrecorded = new SetupLinkService(daily.store, failingMailbox, appUrl, null);
    expect(await unrecorded.request(owner.email)).toBe("ignored");
  });

  it("C01 setup link: racing requests send one link, and a racing setup creates one owner", async () => {
    const { actor } = get();
    const owner = await actor("link-race");
    await claimIssued(owner, 75);
    const { db, sent, installer, links, advance, state } = harness();
    const outcomes = await Promise.all([links.request(owner.email), links.request(owner.email)]);
    // The loser waits for the row and then finds a link only seconds old.
    expect(outcomes.sort()).toEqual(["recent", "sent"]);
    expect(sent).toHaveLength(1);
    const current = claimOf(sent[0]!.link);
    expect(await installer.acceptsClaim(current)).toBe(true);

    advance(minutes(11));
    const [setup, request] = await Promise.allSettled([
      installer.complete(owner, { ...identity, claim: current }),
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
      expect(final?.claimHash).toBe(hashOf(claimOf(sent[1]!.link)));
      expect(await db.select().from(membership)).toHaveLength(0);
    }
  });

  it("C01 setup link: the email comes from the account saved during installation to the recorded owner only", async () => {
    const { db, actor } = get();
    const owner = await actor("link-mail");
    await claimIssued(owner, 75);
    const send = vi.fn(async () => {});
    const key = randomBytes(32).toString("hex");
    const connection = {
      provider: "resend" as const,
      secret: `re_${randomBytes(24).toString("hex")}`,
      from: { name: "Fictional Community Club", address: "club@rotapress-example.org" },
    };
    // As the installer saves it: in the database, before the club exists.
    const id = randomUUID();
    await db.insert(emailConnection).values({
      id,
      organizationId: null,
      source: "installation",
      name: "Club email",
      provider: "resend",
      senderName: connection.from.name,
      senderEmail: connection.from.address,
      secret: sealEmailSecret(key, connection.secret, null, id),
      isDefault: true,
    });
    const cipher = new CredentialCipher(key);
    const preferences = new CalendarEmailPreferences(db, randomBytes(32).toString("hex"), appUrl);
    const mailer = (remoteEnabled: boolean) =>
      new ApplicationMailer(
        db,
        new EmailDelivery(db, cipher, { remoteEnabled, send }, null),
        preferences,
      );
    const { service, installer, advance } = harness();
    expect(await service(mailer(true)).request(owner.email)).toBe("sent");
    expect(send).toHaveBeenCalledOnce();
    const [usedConnection, message] = send.mock.calls[0] as unknown as [
      unknown,
      { to: string; subject: string; text: string; html: string },
    ];
    expect(usedConnection).toEqual(connection);
    expect(message.to).toBe(owner.email);
    expect(message.subject).toBe("Set up Fictional Community Club on RotaPress");
    const claim = /#setup=([A-Za-z0-9_-]{43})/u.exec(message.text)?.[1] ?? "";
    expect(await installer.acceptsClaim(claim)).toBe(true);
    expect(message.html).toContain(`${appUrl}/setup#setup=${claim}`);
    expect(message.text).toContain(`${appUrl}/install`);
    expect(message.text).not.toContain(connection.secret);

    // With sending turned off nothing is sent and the link is unchanged.
    advance(minutes(11));
    expect(await service(mailer(false)).request(owner.email)).toBe("undelivered");
    expect(send).toHaveBeenCalledOnce();
    expect(await installer.acceptsClaim(claim)).toBe(true);
  });
}
