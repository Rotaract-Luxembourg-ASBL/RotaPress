-- Generated statements, reordered: the delivery key is dropped before the unique
-- constraint it references, and re-created after the constraint that replaces it.
ALTER TABLE "club"."form_webhook_delivery" DROP CONSTRAINT "form_webhook_delivery_webhook_id_form_id_organization_id_form_webhook_id_form_id_organization_id_fk";
--> statement-breakpoint
ALTER TABLE "club"."form_webhook" DROP CONSTRAINT "form_webhook_scope";--> statement-breakpoint
ALTER TABLE "club"."form_webhook" ALTER COLUMN "form_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "club"."form_webhook" ADD CONSTRAINT "form_webhook_org" UNIQUE("id","organization_id");--> statement-breakpoint
ALTER TABLE "club"."form_webhook" ADD CONSTRAINT "form_webhook_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "club"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club"."form_webhook_delivery" ADD CONSTRAINT "form_webhook_delivery_webhook_org" FOREIGN KEY ("webhook_id","organization_id") REFERENCES "club"."form_webhook"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "form_webhook_club" ON "club"."form_webhook" USING btree ("organization_id") WHERE "club"."form_webhook"."form_id" is null;--> statement-breakpoint
CREATE INDEX "form_webhook_recent" ON "club"."form_webhook_delivery" USING btree ("webhook_id","created_at");
