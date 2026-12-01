-- Generated statements, reordered: the delivery key is dropped before the unique
-- key it references. InnoDB named an index after that key when it was added;
-- dropping the key leaves the index behind, so it is removed here.
ALTER TABLE `form_webhook_delivery` DROP FOREIGN KEY `form_webhook_delivery_webhook_scope`;
--> statement-breakpoint
ALTER TABLE `form_webhook_delivery` DROP INDEX IF EXISTS `form_webhook_delivery_webhook_scope`;--> statement-breakpoint
ALTER TABLE `form_webhook` DROP INDEX `form_webhook_scope`;--> statement-breakpoint
ALTER TABLE `form_webhook` MODIFY COLUMN `form_id` varchar(36);--> statement-breakpoint
ALTER TABLE `form_webhook` ADD `club_organization_id` varchar(36) GENERATED ALWAYS AS (case when `form_id` is null then `organization_id` end) STORED;--> statement-breakpoint
ALTER TABLE `form_webhook` ADD CONSTRAINT `form_webhook_org` UNIQUE(`id`,`organization_id`);--> statement-breakpoint
ALTER TABLE `form_webhook` ADD CONSTRAINT `form_webhook_club` UNIQUE(`club_organization_id`);--> statement-breakpoint
ALTER TABLE `form_webhook` ADD CONSTRAINT `form_webhook_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `form_webhook_delivery` ADD CONSTRAINT `form_webhook_delivery_webhook_org` FOREIGN KEY (`webhook_id`,`organization_id`) REFERENCES `form_webhook`(`id`,`organization_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `form_webhook_recent` ON `form_webhook_delivery` (`webhook_id`,`created_at`);
