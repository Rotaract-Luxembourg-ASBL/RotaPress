import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { installation, membership } from "@schema/club";
import { emailConnection } from "@schema/email";
import type { Database } from "../../src/infrastructure/database/client";
import type { TrustedActor } from "../../src/core/authorization/AuthorizationService";
import { CredentialCipher } from "../../src/infrastructure/security/CredentialCipher";
import { EmailDelivery } from "../../src/integrations/email/EmailDelivery";
import { ApplicationMailer } from "../../src/infrastructure/email/ApplicationMailer";
import { CalendarEmailPreferences } from "../../src/features/calendar/CalendarEmailPreferences";
import { DatabaseInstallationStore } from "../../src/core/installation/DatabaseInstallationStore";
import { InstallationService } from "../../src/core/installation/InstallationService";
import {
  emailSecretScope,
  sealEmailSecret,
} from "../../scripts/release/credential_envelope.mjs";

const message = (to: string) => ({
  to,
  subject: "Synthetic",
  text: "Synthetic",
  html: "Synthetic",
  messageId: "<synthetic@example.test>",
});

export function installationEmailChecks(
  get: () => {
    db: Database;
    actor: (label: string) => Promise<TrustedActor>;
    prepareClaim: (actor: TrustedActor) => Promise<unknown>;
  },
) {
  it("C01 email: only an unexpired nominated owner receives bootstrap email from the account saved during installation; owner setup adopts it", async () => {
    const { db, actor, prepareClaim } = get();
    const owner = await actor("email-owner");
    const outsider = await actor("email-outsider");
    const send = vi.fn(async () => {});
    const key = randomBytes(32).toString("hex");
    const cipher = new CredentialCipher(key);
    const preferences = new CalendarEmailPreferences(
      db,
      randomBytes(32).toString("hex"),
      "http://127.0.0.1:3000",
    );
    const delivery = new EmailDelivery(
      db,
      cipher,
      { remoteEnabled: true, send },
      null,
    );
    const mailer = new ApplicationMailer(db, delivery, preferences);
    // No account saved yet: nothing can be sent and nothing falls back.
    await expect(delivery.send(message(owner.email), null)).rejects.toMatchObject(
      { code: "EMAIL_SETUP_REQUIRED" },
    );
    expect(await delivery.ready(null)).toBe(false);
    const claimInput = await prepareClaim(owner);
    // What the installer saves (scripts/release/email_accounts.mjs): no club yet.
    const id = randomUUID();
    const apiKey = `re_${randomBytes(24).toString("hex")}`;
    await db.insert(emailConnection).values({
      id,
      organizationId: null,
      source: "installation",
      name: "Club email",
      provider: "resend",
      senderName: "Synthetic Club",
      senderEmail: "sender@club.example.org",
      replyTo: "",
      smtp: null,
      secret: sealEmailSecret(key, apiKey, null, id),
      isDefault: true,
    });
    expect(await delivery.ready(null)).toBe(true);
    const link = async () => {
      const [row] = await db
        .select({
          claimHash: installation.claimHash,
          claimExpiresAt: installation.claimExpiresAt,
        })
        .from(installation)
        .where(eq(installation.id, 1));
      return row;
    };
    const pending = await link();
    // Any other address gets the owner's answer: no email and the setup link untouched.
    await expect(
      mailer.sendVerificationCode(outsider.email, "12345678"),
    ).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect(await link()).toEqual(pending);
    // The owner's code leaves after the answer, so the answer never waits for it.
    let delivered = () => {};
    send.mockImplementationOnce(
      () => new Promise<void>((resolve) => (delivered = resolve)),
    );
    await expect(
      mailer.sendVerificationCode(owner.email, "12345678"),
    ).resolves.toBeUndefined();
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    delivered();
    expect(await link()).toEqual(pending);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "resend",
        secret: apiKey,
        from: { name: "Synthetic Club", address: "sender@club.example.org" },
      }),
      expect.objectContaining({ to: owner.email }),
    );
    expect(await db.select().from(membership)).toHaveLength(0);
    // A failed send gives the same answer and logs its outcome only.
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockRejectedValueOnce(new Error("synthetic transport failure"));
    try {
      await expect(
        mailer.sendVerificationCode(owner.email, "12345678"),
      ).resolves.toBeUndefined();
      await vi.waitFor(() => expect(logged).toHaveBeenCalledOnce());
      expect(logged).toHaveBeenCalledWith(
        JSON.stringify({ event: "setup_sign_in_code", outcome: "undelivered" }),
      );
    } finally {
      logged.mockRestore();
    }
    // Sealed for "no club yet": the value cannot be opened for another scope.
    const [saved] = await db
      .select()
      .from(emailConnection)
      .where(eq(emailConnection.id, id));
    expect(saved!.secret).not.toContain(apiKey);
    expect(() =>
      cipher.open(saved!.secret, emailSecretScope(randomUUID(), id)),
    ).toThrow();

    // Owner setup assigns the account to the new club, still in use, sealed again.
    await new InstallationService(
      new DatabaseInstallationStore(db, cipher),
    ).complete(owner, claimInput);
    const [state] = await db
      .select()
      .from(installation)
      .where(eq(installation.id, 1));
    const [adopted] = await db
      .select()
      .from(emailConnection)
      .where(eq(emailConnection.id, id));
    expect(adopted).toMatchObject({
      organizationId: state!.organizationId,
      source: "installation",
      isDefault: true,
    });
    expect(
      JSON.parse(
        cipher.open(
          adopted!.secret,
          emailSecretScope(state!.organizationId, id),
        ),
      ),
    ).toEqual({ value: apiKey, purpose: "email" });
    await delivery.send(message(owner.email), state!.organizationId);
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ secret: apiKey }),
      expect.objectContaining({ to: owner.email }),
    );

    // Sending turned off on the server: the account is kept but not ready.
    const disabled = new EmailDelivery(
      db,
      cipher,
      { remoteEnabled: false, send },
      null,
    );
    expect(await disabled.ready(state!.organizationId)).toBe(false);
  });

  it("C01 email: an expired claim stops bootstrap email even with an account saved, with one answer for every address", async () => {
    const { db, actor, prepareClaim } = get();
    const owner = await actor("email-expired");
    const outsider = await actor("email-expired-outsider");
    const send = vi.fn(async () => {});
    const key = randomBytes(32).toString("hex");
    const delivery = new EmailDelivery(
      db,
      new CredentialCipher(key),
      { remoteEnabled: true, send },
      null,
    );
    const mailer = new ApplicationMailer(
      db,
      delivery,
      new CalendarEmailPreferences(
        db,
        randomBytes(32).toString("hex"),
        "http://127.0.0.1:3000",
      ),
    );
    await prepareClaim(owner);
    const id = randomUUID();
    await db.insert(emailConnection).values({
      id,
      organizationId: null,
      source: "installation",
      name: "Club email",
      provider: "resend",
      senderName: "Synthetic Club",
      senderEmail: "sender@club.example.org",
      secret: sealEmailSecret(key, `re_${randomBytes(24).toString("hex")}`, null, id),
      isDefault: true,
    });
    await db
      .update(installation)
      .set({ claimExpiresAt: new Date(0) })
      .where(eq(installation.id, 1));
    for (const email of [owner.email, outsider.email])
      await expect(
        mailer.sendVerificationCode(email, "12345678"),
      ).rejects.toMatchObject({ code: "SETUP_EMAIL_UNAVAILABLE" });
    expect(send).not.toHaveBeenCalled();
  });
}
