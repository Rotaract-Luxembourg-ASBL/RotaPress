CREATE TABLE `event_check_in` (
	`registration_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`registration_user_id` varchar(255) NOT NULL,
	`code` varchar(22) NOT NULL,
	`arrived_at` datetime(3),
	`arrived_by` varchar(255),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `event_check_in_registration_id` PRIMARY KEY(`registration_id`),
	CONSTRAINT `event_check_in_code` UNIQUE(`code`),
	CONSTRAINT `event_check_in_arrival` CHECK(`event_check_in`.`arrived_at` is null = (`event_check_in`.`arrived_by` is null)),
	CONSTRAINT `event_check_in_code_length` CHECK(char_length(`event_check_in`.`code`) = 22)
);
--> statement-breakpoint
ALTER TABLE `event_check_in` ADD CONSTRAINT `event_check_in_arrived_by_user_id_fk` FOREIGN KEY (`arrived_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_check_in` ADD CONSTRAINT `event_check_in_registration_scope` FOREIGN KEY (`registration_id`,`event_id`,`organization_id`,`registration_user_id`) REFERENCES `event_registration`(`id`,`event_id`,`organization_id`,`user_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `event_check_in_event` ON `event_check_in` (`event_id`,`arrived_at`);--> statement-breakpoint
CREATE INDEX `event_check_in_arrived_by` ON `event_check_in` (`arrived_by`);