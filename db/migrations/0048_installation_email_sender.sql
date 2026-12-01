-- The installer saves the club's email account in the database before the club exists:
-- such a row has no organization yet and source 'installation' until owner setup assigns it.
ALTER TABLE "club"."email_connection" DROP CONSTRAINT "email_connection_verified_default";--> statement-breakpoint
ALTER TABLE "club"."email_connection" ALTER COLUMN "organization_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "club"."email_connection" ADD COLUMN "source" text DEFAULT 'settings' NOT NULL;--> statement-breakpoint
ALTER TABLE "club"."email_connection" ADD CONSTRAINT "email_connection_source" CHECK ("club"."email_connection"."source" in ('settings','installation') and ("club"."email_connection"."organization_id" is not null or "club"."email_connection"."source" = 'installation'));--> statement-breakpoint
ALTER TABLE "club"."email_connection" ADD CONSTRAINT "email_connection_verified_default" CHECK (not "club"."email_connection"."is_default" or "club"."email_connection"."verified_at" is not null or "club"."email_connection"."source" = 'installation');
