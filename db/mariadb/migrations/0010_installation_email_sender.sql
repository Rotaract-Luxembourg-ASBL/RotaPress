-- The installer saves the club's email account in the database before the club exists:
-- such a row has no organization yet and source 'installation' until owner setup assigns it.
ALTER TABLE `email_connection` DROP CONSTRAINT `email_connection_verified_default`;--> statement-breakpoint
ALTER TABLE `email_connection` MODIFY COLUMN `organization_id` varchar(36);--> statement-breakpoint
ALTER TABLE `email_connection` ADD `source` varchar(32) DEFAULT 'settings' NOT NULL;--> statement-breakpoint
ALTER TABLE `email_connection` ADD CONSTRAINT `email_connection_source` CHECK (`email_connection`.`source` in ('settings','installation') and (`email_connection`.`organization_id` is not null or `email_connection`.`source` = 'installation'));--> statement-breakpoint
ALTER TABLE `email_connection` ADD CONSTRAINT `email_connection_verified_default` CHECK (`email_connection`.`is_default` = 0 or `email_connection`.`verified_at` is not null or `email_connection`.`source` = 'installation');
