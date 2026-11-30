ALTER TABLE `form_webhook_delivery` DROP INDEX `form_webhook_submission`;--> statement-breakpoint
ALTER TABLE `form_webhook` ADD `status_events` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `form_webhook_delivery` ADD `sequence` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `form_webhook_delivery` ADD `response_status` varchar(32);--> statement-breakpoint
ALTER TABLE `form_webhook_delivery` ADD CONSTRAINT `form_webhook_submission_event` UNIQUE(`webhook_id`,`submission_id`,`sequence`);--> statement-breakpoint
ALTER TABLE `form_webhook_delivery` ADD CONSTRAINT `form_webhook_delivery_event` CHECK (`form_webhook_delivery`.`sequence` >= 0 and (`form_webhook_delivery`.`sequence` = 0) = (`form_webhook_delivery`.`response_status` is null) and (`form_webhook_delivery`.`response_status` is null or `form_webhook_delivery`.`response_status` in ('new','reviewing','closed')));