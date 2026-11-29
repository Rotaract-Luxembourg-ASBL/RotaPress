CREATE TABLE `feature` (
	`organization_id` varchar(36) NOT NULL,
	`key` varchar(32) NOT NULL,
	`enabled` boolean NOT NULL,
	`version` int NOT NULL,
	`last_disabled_at` datetime(3),
	CONSTRAINT `feature_organization_id_key_pk` PRIMARY KEY(`organization_id`,`key`),
	CONSTRAINT `feature_key` CHECK(`feature`.`key` in ('forms', 'events', 'calendar', 'projects')),
	CONSTRAINT `feature_version` CHECK(`feature`.`version` > 0),
	CONSTRAINT `feature_disabled_at` CHECK(`feature`.`enabled` <> 0 or `feature`.`last_disabled_at` is not null)
);
--> statement-breakpoint
CREATE TABLE `google_auth_configuration` (
	`organization_id` varchar(36) NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`client_id` longtext,
	`hosted_domain` longtext NOT NULL DEFAULT '',
	`client_secret` longtext,
	`enabled` boolean NOT NULL DEFAULT false,
	`verified_at` datetime(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `google_auth_configuration_organization_id` PRIMARY KEY(`organization_id`),
	CONSTRAINT `google_auth_version` CHECK(`google_auth_configuration`.`version` > 0),
	CONSTRAINT `google_auth_credentials` CHECK(`google_auth_configuration`.`client_id` is null = (`google_auth_configuration`.`client_secret` is null)),
	CONSTRAINT `google_auth_enabled` CHECK(`google_auth_configuration`.`enabled` = 0 or `google_auth_configuration`.`client_secret` is not null)
);
--> statement-breakpoint
CREATE TABLE `member_profile` (
	`organization_id` varchar(36) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`profile` json NOT NULL,
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `member_profile_organization_id_user_id_pk` PRIMARY KEY(`organization_id`,`user_id`)
);
--> statement-breakpoint
ALTER TABLE `feature` ADD CONSTRAINT `feature_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `google_auth_configuration` ADD CONSTRAINT `google_auth_configuration_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `member_profile` ADD CONSTRAINT `member_profile_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `member_profile` ADD CONSTRAINT `member_profile_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;