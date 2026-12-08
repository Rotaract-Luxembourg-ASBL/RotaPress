CREATE TABLE "club"."event_check_in" (
	"registration_id" uuid PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"registration_user_id" text NOT NULL,
	"code" text NOT NULL,
	"arrived_at" timestamp with time zone,
	"arrived_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_check_in_arrival" CHECK (("club"."event_check_in"."arrived_at" is null) = ("club"."event_check_in"."arrived_by" is null)),
	CONSTRAINT "event_check_in_code_length" CHECK (char_length("club"."event_check_in"."code") = 22)
);
--> statement-breakpoint
ALTER TABLE "club"."event_check_in" ADD CONSTRAINT "event_check_in_arrived_by_user_id_fk" FOREIGN KEY ("arrived_by") REFERENCES "club"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club"."event_check_in" ADD CONSTRAINT "event_check_in_registration_scope" FOREIGN KEY ("registration_id","event_id","organization_id","registration_user_id") REFERENCES "club"."event_registration"("id","event_id","organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_check_in_code" ON "club"."event_check_in" USING btree ("code");--> statement-breakpoint
CREATE INDEX "event_check_in_event" ON "club"."event_check_in" USING btree ("event_id","arrived_at");--> statement-breakpoint
CREATE INDEX "event_check_in_arrived_by" ON "club"."event_check_in" USING btree ("arrived_by");