import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  int,
  mysqlTable,
  unique,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { cmsContent, cmsRevision, cmsVariant } from "./cms";
import {
  freeText,
  identifier,
  instant,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

/** Purpose-specific durable publication jobs; no arbitrary executable payload. */
export const cmsPublicationJob = mysqlTable(
  "cms_publication_job",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id").notNull(),
    contentId: uuid("content_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    revisionId: uuid("revision_id").notNull(),
    publicationVersion: int("publication_version").notNull(),
    requestId: uuid("request_id").notNull(),
    requestedBy: identifier("requested_by")
      .notNull()
      .references(() => user.id),
    // Session ID only. No bearer token; keep the receipt after library revocation.
    sessionId: freeText("session_id").notNull(),
    dueAt: instant("due_at").notNull(),
    availableAt: instant("available_at").notNull(),
    createdAt: recordedAt("created_at"),
    finishedAt: instant("finished_at"),
    status: varchar("status", {
      length: 32,
      enum: ["pending", "processing", "succeeded", "cancelled", "failed"],
    })
      .notNull()
      .default("pending"),
    attempts: int("attempts").notNull().default(0),
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: instant("lease_expires_at"),
    errorCode: freeText("error_code"),
    activeVariantId: uuid("active_variant_id").generatedAlwaysAs(
      sql`case when \`status\` in ('pending','processing') then \`variant_id\` end`,
      { mode: "stored" },
    ),
  },
  (t) => [
    foreignKey({
      name: "cms_publication_job_content_scope",
      columns: [t.contentId, t.organizationId],
      foreignColumns: [cmsContent.id, cmsContent.organizationId],
    }),
    foreignKey({
      name: "cms_publication_job_variant_scope",
      columns: [t.variantId, t.contentId, t.organizationId],
      foreignColumns: [
        cmsVariant.id,
        cmsVariant.contentId,
        cmsVariant.organizationId,
      ],
    }),
    foreignKey({
      name: "cms_publication_job_revision_scope",
      columns: [t.revisionId, t.variantId],
      foreignColumns: [cmsRevision.id, cmsRevision.variantId],
    }),
    unique("cms_publication_request").on(t.organizationId, t.requestId),
    uniqueIndex("cms_publication_active").on(t.activeVariantId),
    index("cms_publication_due").on(t.status, t.availableAt),
    index("cms_publication_history").on(t.variantId, t.createdAt),
    check(
      "cms_publication_status",
      sql`${t.status} in ('pending','processing','succeeded','cancelled','failed')`,
    ),
    check("cms_publication_attempts", sql`${t.attempts} between 0 and 3`),
    check("cms_publication_version", sql`${t.publicationVersion} >= 0`),
    check(
      "cms_publication_lease",
      sql`${t.status} = 'processing' and ${t.leaseToken} is not null and ${t.leaseExpiresAt} is not null or ${t.status} <> 'processing' and ${t.leaseToken} is null and ${t.leaseExpiresAt} is null`,
    ),
    check(
      "cms_publication_completion",
      sql`${t.status} in ('pending','processing') = (${t.finishedAt} is null)`,
    ),
  ],
);
