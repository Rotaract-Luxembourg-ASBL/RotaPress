ALTER TABLE "club"."cms_variant" ADD COLUMN "first_published_at" timestamp with time zone;--> statement-breakpoint
-- Pages published before this column existed take their earliest recorded
-- publication, or the live version's save time when no record remains.
UPDATE "club"."cms_variant" AS "variant"
SET "first_published_at" = LEAST(
  (SELECT min("entry"."created_at") FROM "club"."audit_entry" AS "entry"
    WHERE "entry"."organization_id" = "variant"."organization_id"
      AND "entry"."action" = 'cms.published'
      AND "entry"."target_id" = "variant"."content_id"::text),
  (SELECT "revision"."created_at" FROM "club"."cms_revision" AS "revision"
    WHERE "revision"."id" = "variant"."published_revision_id")
);
