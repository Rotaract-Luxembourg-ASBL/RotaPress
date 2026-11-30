import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  int,
  mysqlTable,
  primaryKey,
  unique,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { calendar } from "./calendar";
import { organization } from "./club";
import { form } from "./forms";
import { freeText, instant, json, uuid, uuidKey } from "./columns";
import type {
  EmailTemplate,
  EmailTemplateKey,
  SmtpSettings,
} from "../../../src/integrations/email/email_schemas";

// Mirrors db/schema/email.ts.
export const emailConnection = mysqlTable(
  "email_connection",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id").references(() => organization.id, {
      onDelete: "cascade",
    }),
    source: varchar("source", {
      length: 32,
      enum: ["settings", "installation"],
    })
      .notNull()
      .default("settings"),
    name: freeText("name").notNull(),
    provider: varchar("provider", {
      length: 32,
      enum: ["smtp", "resend"],
    }).notNull(),
    senderName: freeText("sender_name").notNull(),
    senderEmail: freeText("sender_email").notNull(),
    replyTo: freeText("reply_to").notNull().default(""),
    smtp: json("smtp").$type<SmtpSettings | null>(),
    secret: freeText("secret").notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    version: int("version").notNull().default(1),
    verifiedAt: instant("verified_at"),
    defaultOrganizationId: uuid("default_organization_id").generatedAlwaysAs(
      sql`case when \`is_default\` <> 0 then \`organization_id\` end`,
      { mode: "stored" },
    ),
  },
  (t) => [
    uniqueIndex("email_connection_default").on(t.defaultOrganizationId),
    check("email_connection_provider", sql`${t.provider} in ('smtp','resend')`),
    check("email_connection_version", sql`${t.version} > 0`),
    check(
      "email_connection_source",
      sql`${t.source} in ('settings','installation') and (${t.organizationId} is not null or ${t.source} = 'installation')`,
    ),
    check(
      "email_connection_verified_default",
      sql`${t.isDefault} = 0 or ${t.verifiedAt} is not null or ${t.source} = 'installation'`,
    ),
    check(
      "email_connection_settings",
      sql`${t.provider} = 'smtp' = (${t.smtp} is not null)`,
    ),
  ],
);

export const emailTemplate = mysqlTable(
  "email_template",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    key: varchar("key", { length: 32 }).$type<EmailTemplateKey>().notNull(),
    draft: json("draft").$type<EmailTemplate>().notNull(),
    published: json("published").$type<EmailTemplate>(),
    version: int("version").notNull().default(1),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.key] }),
    check(
      "email_template_key",
      sql`${t.key} in ('verification','form_submission','calendar_update','calendar_reminder')`,
    ),
    check("email_template_version", sql`${t.version} > 0`),
  ],
);

export const emailTemplateOverride = mysqlTable(
  "email_template_override",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id").notNull(),
    calendarId: uuid("calendar_id"),
    formId: uuid("form_id"),
    key: varchar("key", { length: 32 }).$type<EmailTemplateKey>().notNull(),
    draft: json("draft").$type<EmailTemplate>().notNull(),
    published: json("published").$type<EmailTemplate>(),
    version: int("version").notNull().default(1),
  },
  (t) => [
    foreignKey({
      name: "email_template_override_calendar_scope",
      columns: [t.calendarId, t.organizationId],
      foreignColumns: [calendar.id, calendar.organizationId],
    }).onDelete("cascade"),
    foreignKey({
      name: "email_template_override_form_scope",
      columns: [t.formId, t.organizationId],
      foreignColumns: [form.id, form.organizationId],
    }).onDelete("cascade"),
    unique("email_calendar_template").on(t.calendarId, t.key),
    unique("email_form_template").on(t.formId, t.key),
    check(
      "email_template_override_scope",
      sql`${t.calendarId} is not null and ${t.formId} is null and ${t.key} in ('calendar_update','calendar_reminder') or ${t.formId} is not null and ${t.calendarId} is null and ${t.key} = 'form_submission'`,
    ),
    check("email_template_override_version", sql`${t.version} > 0`),
  ],
);
