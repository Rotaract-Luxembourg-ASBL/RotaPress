ALTER TABLE "club"."form_notification" DROP CONSTRAINT "form_notification_submission_recipient";--> statement-breakpoint
ALTER TABLE "club"."form" ADD COLUMN "thank_you" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "club"."form_notification" ADD COLUMN "kind" text DEFAULT 'alert' NOT NULL;--> statement-breakpoint
ALTER TABLE "club"."form_notification" ADD CONSTRAINT "form_notification_submission_recipient_kind" UNIQUE("submission_id","recipient","kind");--> statement-breakpoint
ALTER TABLE "club"."form_notification" ADD CONSTRAINT "form_notification_kind" CHECK ("club"."form_notification"."kind" in ('alert', 'thank_you'));