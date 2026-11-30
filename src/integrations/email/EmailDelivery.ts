import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { emailConnection } from "@schema/email";
import type { Database } from "@/infrastructure/database/client";
import { CredentialCipher } from "@/infrastructure/security/CredentialCipher";
import type {
  EmailTransportConnection,
  MailTransport,
  OutgoingEmail,
} from "@/infrastructure/email/EmailTransport";
import { z } from "zod";
import { DomainError } from "@/core/DomainError";
import { emailSecretScope } from "../../../scripts/release/credential_envelope.mjs";

type EmailAccountRow = typeof emailConnection.$inferSelect;
type Reader = Pick<Database, "select">;

/**
 * Sends with the club's email account in use. Every account, including the one
 * set up during installation, is a database row whose password or key is sealed
 * with the installation's encryption key; before owner setup the installation's
 * account has no club yet. Local development capture is the only sender that
 * does not come from the database.
 */
export class EmailDelivery {
  constructor(
    private readonly db: Database,
    readonly cipher: CredentialCipher,
    readonly transport: MailTransport,
    private readonly development: EmailTransportConnection | null,
  ) {}
  /** Messages are captured locally (development or tests) when no account is in use. */
  get developmentCapture() {
    return Boolean(this.development);
  }
  connection(row: EmailAccountRow): EmailTransportConnection {
    const secret = z
      .strictObject({
        value: z.string().min(1).max(256),
        purpose: z.literal("email"),
      })
      .parse(
        JSON.parse(
          this.cipher.open(
            row.secret,
            emailSecretScope(row.organizationId, row.id),
          ),
        ),
      ).value;
    const sender = {
      from: { name: row.senderName, address: row.senderEmail },
      ...(row.replyTo ? { replyTo: row.replyTo } : {}),
    };
    if (row.provider === "resend")
      return { ...sender, provider: "resend", secret };
    if (!row.smtp) throw new Error("SMTP_CONFIGURATION_REQUIRED");
    return { ...sender, provider: "smtp", settings: row.smtp, secret };
  }
  /**
   * The account in use: the club's chosen account, or before owner setup (no
   * club yet) the account saved during installation.
   */
  async accountInUse(
    organizationId: string | null,
    executor: Reader = this.db,
  ): Promise<EmailAccountRow | null> {
    if (organizationId) {
      const [row] = await executor
        .select()
        .from(emailConnection)
        .where(
          and(
            eq(emailConnection.organizationId, organizationId),
            eq(emailConnection.isDefault, true),
          ),
        );
      if (row) return row;
    }
    const [pending] = await executor
      .select()
      .from(emailConnection)
      .where(
        and(
          isNull(emailConnection.organizationId),
          eq(emailConnection.isDefault, true),
        ),
      );
    return pending ?? null;
  }
  /** Whether emails can leave now, for sign-in before owner setup. */
  async ready(organizationId: string | null) {
    const row = await this.accountInUse(organizationId);
    return row ? this.transport.remoteEnabled : this.developmentCapture;
  }
  /** The sender for the next message; refuses when no account is in use. */
  async senderInUse(
    organizationId: string | null,
  ): Promise<EmailTransportConnection> {
    const row = await this.accountInUse(organizationId);
    if (row) {
      if (!this.transport.remoteEnabled)
        throw new DomainError(
          "REMOTE_EMAIL_DISABLED",
          "Sending is turned off on this server, so no email can be sent.",
          409,
        );
      return this.connection(row);
    }
    if (this.development) return this.development;
    throw new DomainError(
      "EMAIL_SETUP_REQUIRED",
      "No email account is set up, so sign-in emails cannot be sent. Whoever installed RotaPress can add one.",
      409,
    );
  }
  async send(message: OutgoingEmail, organizationId: string | null) {
    // No silent fallback after a selected provider fails; existing outboxes retain retries.
    return this.transport.send(await this.senderInUse(organizationId), message);
  }
  /** Sends with one given account: a test, or a message that must use exactly this sender. */
  async sendWith(message: OutgoingEmail, connection: EmailTransportConnection) {
    return this.transport.send(connection, message);
  }
}
