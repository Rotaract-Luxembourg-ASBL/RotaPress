ALTER TABLE `form_notification` DROP INDEX `form_notification_submission_recipient`;--> statement-breakpoint
ALTER TABLE `form` ADD `thank_you` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `form_notification` ADD `kind` varchar(32) DEFAULT 'alert' NOT NULL;--> statement-breakpoint
ALTER TABLE `form_notification` ADD CONSTRAINT `form_notification_submission_recipient_kind` UNIQUE(`submission_id`,`recipient`,`kind`);--> statement-breakpoint
ALTER TABLE `form_notification` ADD CONSTRAINT `form_notification_kind` CHECK (`form_notification`.`kind` in ('alert','thank_you'));