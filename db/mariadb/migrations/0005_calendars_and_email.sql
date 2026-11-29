CREATE TABLE `calendar_source` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`calendar_id` varchar(36) NOT NULL,
	`provider` longtext NOT NULL,
	`name` longtext NOT NULL,
	`timezone` longtext NOT NULL,
	`endpoint` longtext,
	`host` longtext,
	`draft` longtext NOT NULL,
	`published` longtext,
	`version` int NOT NULL DEFAULT 1,
	`enabled` boolean NOT NULL DEFAULT true,
	`automatic` boolean NOT NULL DEFAULT false,
	`created_by` varchar(255) NOT NULL,
	`session_id` longtext NOT NULL,
	`authorized_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`checked_at` datetime(3),
	`next_sync_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`last_error` longtext,
	CONSTRAINT `calendar_source_id` PRIMARY KEY(`id`),
	CONSTRAINT `calendar_source_version` CHECK(`calendar_source`.`version` > 0),
	CONSTRAINT `calendar_source_size` CHECK(octet_length(`calendar_source`.`draft`) <= 524288 and (`calendar_source`.`published` is null or octet_length(`calendar_source`.`published`) <= 524288))
);
--> statement-breakpoint
CREATE TABLE `calendar` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`draft` json NOT NULL,
	`published` json,
	`version` int NOT NULL DEFAULT 1,
	`archived` boolean NOT NULL DEFAULT false,
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `calendar_id` PRIMARY KEY(`id`),
	CONSTRAINT `calendar_scope` UNIQUE(`id`,`organization_id`),
	CONSTRAINT `calendar_version` CHECK(`calendar`.`version` > 0)
);
--> statement-breakpoint
CREATE TABLE `calendar_notification` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`subscription_id` varchar(36) NOT NULL,
	`key` varchar(255) NOT NULL,
	`kind` varchar(32) NOT NULL,
	`status` varchar(32) NOT NULL DEFAULT 'pending',
	`attempts` int NOT NULL DEFAULT 0,
	`available_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`lease_token` varchar(36),
	`lease_expires_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`read_at` datetime(3),
	CONSTRAINT `calendar_notification_id` PRIMARY KEY(`id`),
	CONSTRAINT `calendar_notice_key` UNIQUE(`subscription_id`,`key`),
	CONSTRAINT `calendar_notice_kind` CHECK(`calendar_notification`.`kind` in ('update','reminder')),
	CONSTRAINT `calendar_notice_status` CHECK(`calendar_notification`.`status` in ('pending','processing','sent','cancelled','failed')),
	CONSTRAINT `calendar_notice_attempts` CHECK(`calendar_notification`.`attempts` between 0 and 5)
);
--> statement-breakpoint
CREATE TABLE `calendar_page` (
	`organization_id` varchar(36) NOT NULL,
	`draft` json NOT NULL,
	`published` json,
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `calendar_page_organization_id` PRIMARY KEY(`organization_id`)
);
--> statement-breakpoint
CREATE TABLE `calendar_schedule` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`calendar_id` varchar(36) NOT NULL,
	`draft` json NOT NULL,
	`published` json,
	`version` int NOT NULL DEFAULT 1,
	`archived` boolean NOT NULL DEFAULT false,
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `calendar_schedule_id` PRIMARY KEY(`id`),
	CONSTRAINT `schedule_version` CHECK(`calendar_schedule`.`version` > 0)
);
--> statement-breakpoint
CREATE TABLE `calendar_subscription` (
	`email_version` varchar(36) NOT NULL,
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`calendar_id` varchar(36) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`active` boolean NOT NULL DEFAULT true,
	`email` boolean NOT NULL DEFAULT true,
	`updates` boolean NOT NULL DEFAULT true,
	`reminder_minutes` int NOT NULL DEFAULT 1440,
	`fingerprint` longtext NOT NULL,
	`subscribed_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`checked_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `calendar_subscription_id` PRIMARY KEY(`id`),
	CONSTRAINT `calendar_subscriber` UNIQUE(`calendar_id`,`user_id`),
	CONSTRAINT `calendar_subscription_scope` UNIQUE(`id`,`organization_id`),
	CONSTRAINT `calendar_reminder` CHECK(`calendar_subscription`.`reminder_minutes` in (0,60,1440))
);
--> statement-breakpoint
CREATE TABLE `email_connection` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`name` longtext NOT NULL,
	`provider` varchar(32) NOT NULL,
	`sender_name` longtext NOT NULL,
	`sender_email` longtext NOT NULL,
	`reply_to` longtext NOT NULL DEFAULT '',
	`smtp` json,
	`secret` longtext NOT NULL,
	`is_default` boolean NOT NULL DEFAULT false,
	`version` int NOT NULL DEFAULT 1,
	`verified_at` datetime(3),
	`default_organization_id` varchar(36) GENERATED ALWAYS AS (case when `is_default` <> 0 then `organization_id` end) STORED,
	CONSTRAINT `email_connection_id` PRIMARY KEY(`id`),
	CONSTRAINT `email_connection_default` UNIQUE(`default_organization_id`),
	CONSTRAINT `email_connection_provider` CHECK(`email_connection`.`provider` in ('smtp','resend')),
	CONSTRAINT `email_connection_version` CHECK(`email_connection`.`version` > 0),
	CONSTRAINT `email_connection_verified_default` CHECK(`email_connection`.`is_default` = 0 or `email_connection`.`verified_at` is not null),
	CONSTRAINT `email_connection_settings` CHECK(`email_connection`.`provider` = 'smtp' = (`email_connection`.`smtp` is not null))
);
--> statement-breakpoint
CREATE TABLE `email_template` (
	`organization_id` varchar(36) NOT NULL,
	`key` varchar(32) NOT NULL,
	`draft` json NOT NULL,
	`published` json,
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `email_template_organization_id_key_pk` PRIMARY KEY(`organization_id`,`key`),
	CONSTRAINT `email_template_key` CHECK(`email_template`.`key` in ('verification','form_submission','calendar_update','calendar_reminder')),
	CONSTRAINT `email_template_version` CHECK(`email_template`.`version` > 0)
);
--> statement-breakpoint
CREATE TABLE `email_template_override` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`calendar_id` varchar(36),
	`form_id` varchar(36),
	`key` varchar(32) NOT NULL,
	`draft` json NOT NULL,
	`published` json,
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `email_template_override_id` PRIMARY KEY(`id`),
	CONSTRAINT `email_calendar_template` UNIQUE(`calendar_id`,`key`),
	CONSTRAINT `email_form_template` UNIQUE(`form_id`,`key`),
	CONSTRAINT `email_template_override_scope` CHECK(`email_template_override`.`calendar_id` is not null and `email_template_override`.`form_id` is null and `email_template_override`.`key` in ('calendar_update','calendar_reminder') or `email_template_override`.`form_id` is not null and `email_template_override`.`calendar_id` is null and `email_template_override`.`key` = 'form_submission'),
	CONSTRAINT `email_template_override_version` CHECK(`email_template_override`.`version` > 0)
);
--> statement-breakpoint
ALTER TABLE `calendar_source` ADD CONSTRAINT `calendar_source_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar_source` ADD CONSTRAINT `calendar_source_calendar_scope` FOREIGN KEY (`calendar_id`,`organization_id`) REFERENCES `calendar`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar` ADD CONSTRAINT `calendar_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar_notification` ADD CONSTRAINT `calendar_notification_subscription_scope` FOREIGN KEY (`subscription_id`,`organization_id`) REFERENCES `calendar_subscription`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar_page` ADD CONSTRAINT `calendar_page_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar_schedule` ADD CONSTRAINT `calendar_schedule_calendar_scope` FOREIGN KEY (`calendar_id`,`organization_id`) REFERENCES `calendar`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar_subscription` ADD CONSTRAINT `calendar_subscription_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `calendar_subscription` ADD CONSTRAINT `calendar_subscription_calendar_scope` FOREIGN KEY (`calendar_id`,`organization_id`) REFERENCES `calendar`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `email_connection` ADD CONSTRAINT `email_connection_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `email_template` ADD CONSTRAINT `email_template_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `email_template_override` ADD CONSTRAINT `email_template_override_calendar_scope` FOREIGN KEY (`calendar_id`,`organization_id`) REFERENCES `calendar`(`id`,`organization_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `email_template_override` ADD CONSTRAINT `email_template_override_form_scope` FOREIGN KEY (`form_id`,`organization_id`) REFERENCES `form`(`id`,`organization_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `calendar_source_calendar` ON `calendar_source` (`calendar_id`,`organization_id`);--> statement-breakpoint
CREATE INDEX `calendar_source_org` ON `calendar_source` (`organization_id`);--> statement-breakpoint
CREATE INDEX `calendar_source_actor` ON `calendar_source` (`created_by`);--> statement-breakpoint
CREATE INDEX `calendar_source_queue` ON `calendar_source` (`enabled`,`next_sync_at`);--> statement-breakpoint
CREATE INDEX `calendar_org` ON `calendar` (`organization_id`);--> statement-breakpoint
CREATE INDEX `calendar_notice_queue` ON `calendar_notification` (`status`,`available_at`);--> statement-breakpoint
CREATE INDEX `calendar_notice_org` ON `calendar_notification` (`organization_id`);--> statement-breakpoint
CREATE INDEX `schedule_calendar` ON `calendar_schedule` (`calendar_id`,`organization_id`);--> statement-breakpoint
CREATE INDEX `schedule_org` ON `calendar_schedule` (`organization_id`);--> statement-breakpoint
CREATE INDEX `calendar_subscription_user` ON `calendar_subscription` (`user_id`);--> statement-breakpoint
CREATE INDEX `calendar_subscription_queue` ON `calendar_subscription` (`active`,`checked_at`);--> statement-breakpoint
CREATE INDEX `calendar_subscription_org` ON `calendar_subscription` (`organization_id`);