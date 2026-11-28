CREATE TABLE `account` (
	`id` varchar(255) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`account_id` varchar(255) NOT NULL,
	`provider_id` varchar(255) NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`access_token_expires_at` datetime(3),
	`refresh_token_expires_at` datetime(3),
	`scope` text,
	`id_token` text,
	`password` text,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `account_id` PRIMARY KEY(`id`),
	CONSTRAINT `account_provider_identity_idx` UNIQUE(`provider_id`,`account_id`)
);
--> statement-breakpoint
CREATE TABLE `rate_limit` (
	`id` varchar(255) NOT NULL,
	`key` varchar(255) NOT NULL,
	`count` int NOT NULL,
	`last_request` bigint NOT NULL,
	CONSTRAINT `rate_limit_id` PRIMARY KEY(`id`),
	CONSTRAINT `rate_limit_key_unique` UNIQUE(`key`)
);
--> statement-breakpoint
CREATE TABLE `session` (
	`id` varchar(255) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`token` varchar(255) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`auth_method` varchar(32) NOT NULL DEFAULT 'unknown',
	`auth_provider_version` text,
	CONSTRAINT `session_id` PRIMARY KEY(`id`),
	CONSTRAINT `session_token_unique` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE TABLE `user` (
	`id` varchar(255) NOT NULL,
	`name` text NOT NULL,
	`email` varchar(320) NOT NULL,
	`email_verified` boolean NOT NULL DEFAULT false,
	`image` text,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `user_id` PRIMARY KEY(`id`),
	CONSTRAINT `user_email_unique` UNIQUE(`email`)
);
--> statement-breakpoint
CREATE TABLE `verification` (
	`id` varchar(255) NOT NULL,
	`identifier` varchar(255) NOT NULL,
	`value` text NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `verification_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `audit_entry` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`actor_user_id` varchar(255),
	`action` text NOT NULL,
	`target_id` text,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `audit_entry_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `installation` (
	`id` smallint NOT NULL DEFAULT 1,
	`claim_hash` text,
	`nominated_email` text NOT NULL,
	`claim_expires_at` datetime(3),
	`organization_id` varchar(36),
	`completed_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `installation_id` PRIMARY KEY(`id`),
	CONSTRAINT `installation_singleton` CHECK(`installation`.`id` = 1),
	CONSTRAINT `installation_completion` CHECK((
    `installation`.`completed_at` is null and `installation`.`organization_id` is null
  ) or (
    `installation`.`completed_at` is not null and `installation`.`organization_id` is not null
    and `installation`.`claim_hash` is null and `installation`.`claim_expires_at` is null
  ))
);
--> statement-breakpoint
CREATE TABLE `membership` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`role` varchar(32) NOT NULL DEFAULT 'member',
	`status` varchar(32) NOT NULL DEFAULT 'pending',
	`version` int NOT NULL DEFAULT 1,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `membership_id` PRIMARY KEY(`id`),
	CONSTRAINT `membership_organization_user` UNIQUE(`organization_id`,`user_id`),
	CONSTRAINT `membership_role` CHECK(`membership`.`role` in ('owner', 'administrator', 'editor', 'member')),
	CONSTRAINT `membership_status` CHECK(`membership`.`status` in ('pending', 'approved', 'suspended', 'rejected', 'former')),
	CONSTRAINT `membership_version` CHECK(`membership`.`version` > 0),
	CONSTRAINT `membership_pending_role` CHECK(`membership`.`status` != 'pending' or `membership`.`role` = 'member')
);
--> statement-breakpoint
CREATE TABLE `organization` (
	`id` varchar(36) NOT NULL,
	`singleton` smallint NOT NULL DEFAULT 1,
	`name` text NOT NULL,
	`tagline` text NOT NULL DEFAULT (''),
	`description` text NOT NULL DEFAULT (''),
	`profile` json NOT NULL DEFAULT ('{}'),
	`staff_login` json NOT NULL DEFAULT ('{}'),
	`locale` varchar(35) NOT NULL DEFAULT 'en',
	`timezone` varchar(80) NOT NULL DEFAULT 'Europe/Luxembourg',
	`accent_color` varchar(32) NOT NULL DEFAULT '#25636b',
	`staff_auth_policy` varchar(32) NOT NULL DEFAULT 'email-or-google',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `organization_id` PRIMARY KEY(`id`),
	CONSTRAINT `organization_singleton_unique` UNIQUE(`singleton`),
	CONSTRAINT `organization_singleton` CHECK(`organization`.`singleton` = 1),
	CONSTRAINT `organization_staff_auth_policy` CHECK(`organization`.`staff_auth_policy` in ('email-or-google', 'google'))
);
--> statement-breakpoint
CREATE TABLE `owner_recovery` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`nominated_email` text NOT NULL,
	`claim_hash` varchar(255) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`used_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `owner_recovery_id` PRIMARY KEY(`id`),
	CONSTRAINT `owner_recovery_claim_hash_unique` UNIQUE(`claim_hash`)
);
--> statement-breakpoint
CREATE TABLE `content_generation` (
	`organization_id` varchar(36) NOT NULL,
	`generation` varchar(36) NOT NULL,
	`reset_at` datetime(3),
	CONSTRAINT `content_generation_organization_id` PRIMARY KEY(`organization_id`)
);
--> statement-breakpoint
ALTER TABLE `account` ADD CONSTRAINT `account_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `session` ADD CONSTRAINT `session_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `audit_entry` ADD CONSTRAINT `audit_entry_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `audit_entry` ADD CONSTRAINT `audit_entry_actor_user_id_user_id_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `installation` ADD CONSTRAINT `installation_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `membership` ADD CONSTRAINT `membership_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `membership` ADD CONSTRAINT `membership_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `owner_recovery` ADD CONSTRAINT `owner_recovery_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `owner_recovery` ADD CONSTRAINT `owner_recovery_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `content_generation` ADD CONSTRAINT `content_generation_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `account_user_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE INDEX `session_user_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);--> statement-breakpoint
CREATE INDEX `audit_entry_organization_created` ON `audit_entry` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `membership_organization_status` ON `membership` (`organization_id`,`status`);--> statement-breakpoint
CREATE INDEX `owner_recovery_user` ON `owner_recovery` (`user_id`);