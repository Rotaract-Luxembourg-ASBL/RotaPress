import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { emailConnection, emailTemplate } from "@schema/email";
import { organization } from "@schema/club";
import {
  AuthorizationService,
  DomainError,
  type TrustedActor,
  type DatabaseExecutor,
  type Transaction,
} from "@/core/authorization/AuthorizationService";
import { AuditRepository } from "@/core/audit/AuditRepository";
import type { Database } from "@/infrastructure/database/client";
import type { EmailTransportConnection } from "@/infrastructure/email/EmailTransport";
import { EmailDelivery } from "./EmailDelivery";
import { emailSecretScope } from "../../../scripts/release/credential_envelope.mjs";
import {
  connectionSaveSchema,
  connectionActionSchema,
  templateSaveSchema,
  templatePublishSchema,
  templateKeys,
  type ConnectionInput,
  type EmailWorkspace,
} from "./email_schemas";
import { emailTemplateCatalogue, renderEmail } from "./email_templates";

/** The account as entered, for a test before it replaces the account in use. */
function connectionFrom(
  values: ConnectionInput,
  secret: string,
): EmailTransportConnection {
  const sender = {
    from: { name: values.senderName, address: values.senderEmail },
    ...(values.replyTo ? { replyTo: values.replyTo } : {}),
  };
  return values.provider === "smtp" && values.smtp
    ? { ...sender, provider: "smtp", settings: values.smtp, secret }
    : { ...sender, provider: "resend", secret };
}

export class EmailSettingsService {
  private readonly audit = new AuditRepository();
  constructor(
    private readonly db: Database,
    private readonly authorization: AuthorizationService,
    private readonly delivery: EmailDelivery,
    private readonly origin: string,
  ) {}
  async workspace(
    actor: TrustedActor,
    executor: DatabaseExecutor = this.db,
  ): Promise<EmailWorkspace> {
    const scope = await this.authorization.require(
      actor,
      "integrations.manage",
      executor,
    );
    const connections = await executor
      .select()
      .from(emailConnection)
      .where(eq(emailConnection.organizationId, scope.organizationId));
    const templates = await executor
      .select()
      .from(emailTemplate)
      .where(eq(emailTemplate.organizationId, scope.organizationId));
    const [club] = await executor
      .select({ name: organization.name })
      .from(organization)
      .where(eq(organization.id, scope.organizationId));
    return {
      // Never the password or key: only whether one is saved.
      connections: connections
        .map((c) => ({
          id: c.id,
          name: c.name,
          provider: c.provider,
          senderName: c.senderName,
          senderEmail: c.senderEmail,
          replyTo: c.replyTo,
          smtp: c.smtp,
          version: c.version,
          hasSecret: Boolean(c.secret),
          isDefault: c.isDefault,
          fromInstallation: c.source === "installation",
          verifiedAt: c.verifiedAt?.toISOString() ?? null,
        }))
        .sort(
          (a, b) =>
            Number(b.isDefault) - Number(a.isDefault) ||
            Number(b.fromInstallation) - Number(a.fromInstallation) ||
            a.name.localeCompare(b.name),
        ),
      templates: templateKeys.map((key) => {
        const row = templates.find((t) => t.key === key);
        return {
          key,
          version: row?.version ?? 0,
          draft: row?.draft ?? emailTemplateCatalogue[key].defaults,
          published: row?.published ?? null,
        };
      }),
      canManageConnections: scope.capabilities.includes("ownership.manage"),
      encryptionReady: this.delivery.cipher.ready,
      remoteEnabled: this.delivery.transport.remoteEnabled,
      developmentCapture: this.delivery.developmentCapture,
      clubName: club.name,
    };
  }
  private conflict() {
    return new DomainError(
      "EMAIL_SETTINGS_CHANGED",
      "These settings changed. Reload before saving again.",
      409,
    );
  }
  /**
   * Saves a new or changed account. Changing the account in use first sends a
   * test with the new details to the owner and saves only when it is accepted,
   * so sign-in emails never switch to untested details. A password or key left
   * empty keeps the saved one; it is never read back to the browser.
   */
  async saveConnection(actor: TrustedActor, raw: unknown) {
    const values = connectionSaveSchema.parse(raw);
    this.authorization.requireRecent(actor);
    await this.db.transaction(async (tx) => {
      const scope = await this.authorization.lock(
        actor,
        "ownership.manage",
        tx,
      );
      const rows = await tx
        .select()
        .from(emailConnection)
        .where(eq(emailConnection.organizationId, scope.organizationId));
      const current = rows.find((c) => c.id === values.id);
      if (values.id && !current)
        throw new DomainError(
          "EMAIL_CONNECTION_MISSING",
          "This email account no longer exists. Reload the page.",
          404,
        );
      if ((current?.version ?? 0) !== values.expectedVersion)
        throw this.conflict();
      if (current?.isDefault && !this.delivery.transport.remoteEnabled)
        throw new DomainError(
          "REMOTE_EMAIL_DISABLED",
          "Sending is turned off on this server, so the account in use cannot be tested or changed.",
          409,
        );
      if (!current && rows.length >= 10)
        throw new DomainError(
          "EMAIL_CONNECTION_LIMIT",
          "You can keep up to 10 email accounts. Delete one you no longer use first.",
          409,
        );
      const id = current?.id ?? randomUUID();
      const sameAccount =
        current?.provider === values.provider &&
        JSON.stringify(current.smtp) === JSON.stringify(values.smtp);
      if (!values.secret && (!current || !sameAccount))
        throw new DomainError(
          "EMAIL_SECRET_REQUIRED",
          "Enter the password or API key for this account.",
          422,
        );
      let verifiedAt: Date | null = null;
      if (current?.isDefault) {
        const saved = this.delivery.connection(current);
        const credential =
          values.secret ?? ("secret" in saved ? saved.secret : "");
        await this.sendConnectionTest(actor, connectionFrom(values, credential));
        verifiedAt = new Date();
      }
      const secret = values.secret
        ? this.delivery.cipher.seal(
            JSON.stringify({ value: values.secret, purpose: "email" }),
            emailSecretScope(scope.organizationId, id),
          )
        : current!.secret;
      const saved = {
        name: values.name,
        provider: values.provider,
        senderName: values.senderName,
        senderEmail: values.senderEmail,
        replyTo: values.replyTo,
        smtp: values.smtp,
        secret,
        verifiedAt,
        version: values.expectedVersion + 1,
      };
      if (current)
        await tx
          .update(emailConnection)
          .set(saved)
          .where(
            and(
              eq(emailConnection.id, id),
              eq(emailConnection.organizationId, scope.organizationId),
            ),
          );
      else
        await tx
          .insert(emailConnection)
          .values({ ...saved, id, organizationId: scope.organizationId });
      await this.audit.record(tx, {
        organizationId: scope.organizationId,
        actorUserId: actor.userId,
        action: "email.connection_saved",
        targetId: id,
      });
    });
    return this.workspace(actor);
  }
  private async lockedRow(
    tx: Transaction,
    organizationId: string,
    values: { id: string; expectedVersion: number },
  ) {
    const [row] = await tx
      .select()
      .from(emailConnection)
      .where(
        and(
          eq(emailConnection.id, values.id),
          eq(emailConnection.organizationId, organizationId),
        ),
      );
    if (!row || row.version !== values.expectedVersion) throw this.conflict();
    return row;
  }
  async useConnection(actor: TrustedActor, raw: unknown) {
    const values = connectionActionSchema.parse(raw);
    this.authorization.requireRecent(actor);
    await this.db.transaction(async (tx) => {
      const scope = await this.authorization.lock(
        actor,
        "ownership.manage",
        tx,
      );
      const row = await this.lockedRow(tx, scope.organizationId, values);
      if (!row.verifiedAt || !this.delivery.transport.remoteEnabled)
        throw new DomainError(
          "EMAIL_TEST_REQUIRED",
          "Send a successful test email before sending with this account. Sending must also be turned on for this server.",
          409,
        );
      await tx
        .update(emailConnection)
        .set({ isDefault: false, version: sql`${emailConnection.version} + 1` })
        .where(
          and(
            eq(emailConnection.organizationId, scope.organizationId),
            eq(emailConnection.isDefault, true),
          ),
        );
      await tx
        .update(emailConnection)
        .set({ isDefault: true, version: row.version + 1 })
        .where(eq(emailConnection.id, row.id));
      await this.audit.record(tx, {
        organizationId: scope.organizationId,
        actorUserId: actor.userId,
        action: "email.sender_selected",
        targetId: row.id,
      });
    });
    return this.workspace(actor);
  }
  async deleteConnection(actor: TrustedActor, raw: unknown) {
    const values = connectionActionSchema.parse(raw);
    this.authorization.requireRecent(actor);
    await this.db.transaction(async (tx) => {
      const scope = await this.authorization.lock(
        actor,
        "ownership.manage",
        tx,
      );
      const row = await this.lockedRow(tx, scope.organizationId, values);
      if (row.isDefault)
        throw new DomainError(
          "EMAIL_CONNECTION_ACTIVE",
          "Choose another email account to send with before deleting this one.",
          409,
        );
      await tx.delete(emailConnection).where(eq(emailConnection.id, row.id));
      await this.audit.record(tx, {
        organizationId: scope.organizationId,
        actorUserId: actor.userId,
        action: "email.connection_deleted",
        targetId: row.id,
      });
    });
    return this.workspace(actor);
  }
  private async sendConnectionTest(
    actor: TrustedActor,
    connection: EmailTransportConnection,
  ) {
    const content = renderEmail(
      "form_submission",
      {
        ...emailTemplateCatalogue.form_submission.defaults,
        subject: "RotaPress email connection test",
        heading: "Your email connection works",
        body: "This is a test requested from Email settings.",
        buttonLabel: "Email settings",
      },
      {
        clubName: "RotaPress",
        actionUrl: new URL("/admin/integrations/email", this.origin).href,
      },
    );
    try {
      await this.delivery.sendWith(
        {
          ...content,
          to: actor.email,
          messageId: `<test-${randomUUID()}@rotapress.local>`,
        },
        connection,
      );
    } catch {
      throw new DomainError(
        "EMAIL_TEST_FAILED",
        "The test could not be sent. Check the sender, credentials and server settings, then try again.",
        422,
      );
    }
  }
  async testConnection(actor: TrustedActor, raw: unknown) {
    const values = connectionActionSchema.parse(raw);
    this.authorization.requireRecent(actor);
    // Lock scope while sending the bounded test, so revoked owners cannot use saved credentials.
    await this.db.transaction(async (tx) => {
      const scope = await this.authorization.lock(
        actor,
        "ownership.manage",
        tx,
      );
      const row = await this.lockedRow(tx, scope.organizationId, values);
      if (!this.delivery.transport.remoteEnabled)
        throw new DomainError(
          "REMOTE_EMAIL_DISABLED",
          "Sending is turned off on this server, so no test can be sent. The account is saved for later.",
          409,
        );
      await this.sendConnectionTest(actor, this.delivery.connection(row));
      await tx
        .update(emailConnection)
        .set({ verifiedAt: new Date(), version: row.version + 1 })
        .where(eq(emailConnection.id, row.id));
      await this.audit.record(tx, {
        organizationId: scope.organizationId,
        actorUserId: actor.userId,
        action: "email.connection_tested",
        targetId: row.id,
      });
    });
    return this.workspace(actor);
  }
  async saveTemplate(
    actor: TrustedActor,
    raw: unknown,
    executor?: Transaction,
  ) {
    const values = templateSaveSchema.parse(raw);
    const apply = async (tx: Transaction) => {
      const scope = await this.authorization.lock(
        actor,
        "integrations.manage",
        tx,
      );
      const where = and(
        eq(emailTemplate.organizationId, scope.organizationId),
        eq(emailTemplate.key, values.key),
      );
      const [row] = await tx.select().from(emailTemplate).where(where);
      if ((row?.version ?? 0) !== values.expectedVersion) throw this.conflict();
      if (row)
        await tx
          .update(emailTemplate)
          .set({ draft: values.draft, version: row.version + 1 })
          .where(where);
      else
        await tx.insert(emailTemplate).values({
          organizationId: scope.organizationId,
          key: values.key,
          draft: values.draft,
        });
      await this.audit.record(tx, {
        organizationId: scope.organizationId,
        actorUserId: actor.userId,
        action: "email.template_saved",
        targetId: values.key,
      });
    };
    if (executor) {
      await apply(executor);
      return this.workspace(actor, executor);
    }
    await this.db.transaction(apply);
    return this.workspace(actor);
  }
  async publishTemplate(
    actor: TrustedActor,
    raw: unknown,
    executor?: Transaction,
  ) {
    const values = templatePublishSchema.parse(raw);
    const apply = async (tx: Transaction) => {
      const scope = await this.authorization.lock(
        actor,
        "integrations.manage",
        tx,
      );
      const where = and(
        eq(emailTemplate.organizationId, scope.organizationId),
        eq(emailTemplate.key, values.key),
      );
      const [row] = await tx.select().from(emailTemplate).where(where);
      if (!row || row.version !== values.expectedVersion) throw this.conflict();
      await tx
        .update(emailTemplate)
        .set({ published: row.draft, version: row.version + 1 })
        .where(where);
      await this.audit.record(tx, {
        organizationId: scope.organizationId,
        actorUserId: actor.userId,
        action: "email.template_published",
        targetId: values.key,
      });
    };
    if (executor) {
      await apply(executor);
      return this.workspace(actor, executor);
    }
    await this.db.transaction(apply);
    return this.workspace(actor);
  }
}
