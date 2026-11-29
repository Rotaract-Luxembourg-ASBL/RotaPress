CREATE TABLE `event` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`title` longtext NOT NULL,
	`slug` varchar(160) NOT NULL,
	`featured` boolean NOT NULL DEFAULT false,
	`description` longtext NOT NULL DEFAULT '',
	`starts_at` datetime(3) NOT NULL,
	`ends_at` datetime(3),
	`timezone` varchar(80) NOT NULL,
	`venue` longtext NOT NULL DEFAULT '',
	`visibility` varchar(32) NOT NULL DEFAULT 'private',
	`version` int NOT NULL DEFAULT 1,
	`published` json,
	`published_at` datetime(3),
	`archived_at` datetime(3),
	`cancelled_at` datetime(3),
	`creation_request_id` varchar(36),
	`creation_review_token` longtext,
	`created_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`featured_organization_id` varchar(36) GENERATED ALWAYS AS (case when `featured` <> 0 then `organization_id` end) STORED,
	CONSTRAINT `event_id` PRIMARY KEY(`id`),
	CONSTRAINT `event_scope` UNIQUE(`id`,`organization_id`),
	CONSTRAINT `event_slug_scope` UNIQUE(`organization_id`,`slug`),
	CONSTRAINT `event_one_featured` UNIQUE(`featured_organization_id`),
	CONSTRAINT `event_creation_request` UNIQUE(`organization_id`,`created_by`,`creation_request_id`),
	CONSTRAINT `event_slug_format` CHECK(`event`.`slug` regexp '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(`event`.`slug`) <= 160),
	CONSTRAINT `event_creation_receipt` CHECK(`event`.`creation_request_id` is null and `event`.`creation_review_token` is null or `event`.`creation_request_id` is not null and `event`.`creation_review_token` is not null and `event`.`creation_review_token` regexp '^[a-f0-9]{64}$'),
	CONSTRAINT `event_visibility` CHECK(`event`.`visibility` in ('public','unlisted','private')),
	CONSTRAINT `event_version_positive` CHECK(`event`.`version` > 0),
	CONSTRAINT `event_date_order` CHECK(`event`.`ends_at` is null or `event`.`ends_at` > `event`.`starts_at`)
);
--> statement-breakpoint
CREATE TABLE `event_manager` (
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`role` varchar(32) NOT NULL DEFAULT 'manager',
	`manager_event_id` varchar(36) GENERATED ALWAYS AS (case when `role` = 'manager' then `event_id` end) STORED,
	CONSTRAINT `event_manager_event_id_user_id_pk` PRIMARY KEY(`event_id`,`user_id`),
	CONSTRAINT `event_responsible_manager` UNIQUE(`manager_event_id`),
	CONSTRAINT `event_assignment_role` CHECK(`event_manager`.`role` in ('manager','editor','registration-manager'))
);
--> statement-breakpoint
CREATE TABLE `event_module` (
	`last_disabled_at` datetime(3),
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`key` varchar(32) NOT NULL,
	`state` varchar(32) NOT NULL,
	CONSTRAINT `event_module_event_id_key_pk` PRIMARY KEY(`event_id`,`key`),
	CONSTRAINT `event_module_scope` UNIQUE(`event_id`,`key`,`organization_id`),
	CONSTRAINT `event_module_key` CHECK(`event_module`.`key` in ('website','gallery','sponsors','forms','registration','portal','prizes')),
	CONSTRAINT `event_module_state` CHECK(`event_module`.`state` in ('enabled','disabled','suspended'))
);
--> statement-breakpoint
CREATE TABLE `form_webhook` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`form_id` varchar(36) NOT NULL,
	`endpoint` longtext NOT NULL,
	`secret` longtext NOT NULL,
	`enabled` boolean NOT NULL DEFAULT false,
	`revision` int NOT NULL DEFAULT 1,
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `form_webhook_id` PRIMARY KEY(`id`),
	CONSTRAINT `form_webhook_form` UNIQUE(`form_id`),
	CONSTRAINT `form_webhook_scope` UNIQUE(`id`,`form_id`,`organization_id`),
	CONSTRAINT `form_webhook_revision` CHECK(`form_webhook`.`revision` > 0)
);
--> statement-breakpoint
CREATE TABLE `form_webhook_delivery` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`form_id` varchar(36) NOT NULL,
	`submission_id` varchar(36) NOT NULL,
	`webhook_id` varchar(36) NOT NULL,
	`revision` int NOT NULL,
	`status` varchar(32) NOT NULL DEFAULT 'pending',
	`attempts` int NOT NULL DEFAULT 0,
	`reviewed_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`available_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`lease_token` varchar(36),
	`lease_expires_at` datetime(3),
	`last_error_code` longtext,
	`sent_at` datetime(3),
	CONSTRAINT `form_webhook_delivery_id` PRIMARY KEY(`id`),
	CONSTRAINT `form_webhook_submission` UNIQUE(`webhook_id`,`submission_id`),
	CONSTRAINT `form_webhook_delivery_status` CHECK(`form_webhook_delivery`.`status` in ('pending','processing','sent','failed','cancelled')),
	CONSTRAINT `form_webhook_delivery_attempts` CHECK(`form_webhook_delivery`.`attempts` >= 0 and `form_webhook_delivery`.`revision` > 0),
	CONSTRAINT `form_webhook_delivery_lease` CHECK(`form_webhook_delivery`.`status` = 'processing' = (`form_webhook_delivery`.`lease_token` is not null and `form_webhook_delivery`.`lease_expires_at` is not null))
);
--> statement-breakpoint
CREATE TABLE `form` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`event_id` varchar(36),
	`kind` varchar(32) NOT NULL,
	`archived` boolean NOT NULL DEFAULT false,
	`draft_revision` int NOT NULL DEFAULT 1,
	`draft` json NOT NULL,
	`published_version_id` varchar(36),
	`recipients` json NOT NULL DEFAULT ('[]'),
	`retention_days` int,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `form_id` PRIMARY KEY(`id`),
	CONSTRAINT `form_id_org` UNIQUE(`id`,`organization_id`),
	CONSTRAINT `form_event_scope` UNIQUE(`id`,`event_id`,`organization_id`),
	CONSTRAINT `form_kind` CHECK(`form`.`kind` in ('contact','membership','event','registration')),
	CONSTRAINT `form_event_kind` CHECK(`form`.`event_id` is null and `form`.`kind` in ('contact','membership') or `form`.`event_id` is not null and `form`.`kind` in ('event','registration')),
	CONSTRAINT `form_draft_revision` CHECK(`form`.`draft_revision` > 0),
	CONSTRAINT `form_retention_days` CHECK(`form`.`retention_days` is null or `form`.`retention_days` between 1 and 36500)
);
--> statement-breakpoint
CREATE TABLE `form_notification` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`form_id` varchar(36) NOT NULL,
	`submission_id` varchar(36) NOT NULL,
	`recipient` varchar(320) NOT NULL,
	`status` varchar(32) NOT NULL DEFAULT 'pending',
	`attempts` int NOT NULL DEFAULT 0,
	`available_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`reviewed_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`lease_token` varchar(36),
	`lease_expires_at` datetime(3),
	`last_error_code` longtext,
	`sent_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `form_notification_id` PRIMARY KEY(`id`),
	CONSTRAINT `form_notification_submission_recipient` UNIQUE(`submission_id`,`recipient`),
	CONSTRAINT `form_notification_status` CHECK(`form_notification`.`status` in ('pending','processing','sent','failed')),
	CONSTRAINT `form_notification_attempts` CHECK(`form_notification`.`attempts` >= 0),
	CONSTRAINT `form_notification_lease` CHECK(`form_notification`.`status` = 'processing' = (`form_notification`.`lease_token` is not null and `form_notification`.`lease_expires_at` is not null))
);
--> statement-breakpoint
CREATE TABLE `form_submission` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`form_id` varchar(36) NOT NULL,
	`version_id` varchar(36) NOT NULL,
	`request_id` varchar(36) NOT NULL,
	`payload_hash` longtext NOT NULL,
	`answers` json NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`submitted_by_user_id` varchar(255),
	`membership_status` varchar(32),
	`status` varchar(32) NOT NULL DEFAULT 'new',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `form_submission_id` PRIMARY KEY(`id`),
	CONSTRAINT `form_submission_id_form_org` UNIQUE(`id`,`form_id`,`organization_id`),
	CONSTRAINT `form_submission_request` UNIQUE(`form_id`,`request_id`),
	CONSTRAINT `form_submission_version_positive` CHECK(`form_submission`.`version` > 0),
	CONSTRAINT `form_submission_status` CHECK(`form_submission`.`status` in ('new','reviewing','closed')),
	CONSTRAINT `form_submission_membership` CHECK(`form_submission`.`membership_status` is null or `form_submission`.`membership_status` in ('pending','approved') and `form_submission`.`submitted_by_user_id` is not null)
);
--> statement-breakpoint
CREATE TABLE `form_version` (
	`id` varchar(36) NOT NULL,
	`form_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`number` int NOT NULL,
	`definition` json NOT NULL,
	`created_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `form_version_id` PRIMARY KEY(`id`),
	CONSTRAINT `form_version_id_form_org` UNIQUE(`id`,`form_id`,`organization_id`),
	CONSTRAINT `form_version_form_number` UNIQUE(`form_id`,`number`),
	CONSTRAINT `form_version_number` CHECK(`form_version`.`number` > 0)
);
--> statement-breakpoint
CREATE TABLE `event_registration` (
	`id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`form_id` varchar(36) NOT NULL,
	`submission_id` varchar(36) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`event_title` longtext NOT NULL,
	`status` varchar(32) NOT NULL DEFAULT 'confirmed',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`cancelled_at` datetime(3),
	`active_event_id` varchar(36) GENERATED ALWAYS AS (case when `status` = 'confirmed' then `event_id` end) STORED,
	CONSTRAINT `event_registration_id` PRIMARY KEY(`id`),
	CONSTRAINT `event_registration_submission_id_unique` UNIQUE(`submission_id`),
	CONSTRAINT `registration_guest_scope` UNIQUE(`id`,`event_id`,`organization_id`,`user_id`),
	CONSTRAINT `registration_active_person` UNIQUE(`active_event_id`,`user_id`),
	CONSTRAINT `registration_status` CHECK(`event_registration`.`status` = 'confirmed' and `event_registration`.`cancelled_at` is null or `event_registration`.`status` = 'cancelled' and `event_registration`.`cancelled_at` is not null)
);
--> statement-breakpoint
CREATE TABLE `registration_settings` (
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`authority` varchar(32) NOT NULL DEFAULT 'none',
	`form_id` varchar(36),
	`capacity` int,
	`open` boolean NOT NULL DEFAULT false,
	`version` int NOT NULL DEFAULT 1,
	`external_locked` boolean NOT NULL DEFAULT false,
	CONSTRAINT `registration_settings_event_id` PRIMARY KEY(`event_id`),
	CONSTRAINT `registration_authority` CHECK(`registration_settings`.`authority` = 'none' and `registration_settings`.`form_id` is null and `registration_settings`.`open` = 0 or `registration_settings`.`authority` = 'native' and `registration_settings`.`form_id` is not null or `registration_settings`.`authority` = 'luma' and `registration_settings`.`form_id` is null and `registration_settings`.`capacity` is null),
	CONSTRAINT `registration_external_lock` CHECK(`registration_settings`.`external_locked` = 0 or `registration_settings`.`authority` = 'luma'),
	CONSTRAINT `registration_capacity` CHECK(`registration_settings`.`capacity` is null or `registration_settings`.`capacity` > 0),
	CONSTRAINT `registration_version` CHECK(`registration_settings`.`version` > 0)
);
--> statement-breakpoint
ALTER TABLE `event` ADD CONSTRAINT `event_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event` ADD CONSTRAINT `event_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_manager` ADD CONSTRAINT `event_manager_event_scope` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_manager` ADD CONSTRAINT `event_manager_membership_scope` FOREIGN KEY (`organization_id`,`user_id`) REFERENCES `membership`(`organization_id`,`user_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_module` ADD CONSTRAINT `event_module_event_scope` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `form_webhook` ADD CONSTRAINT `form_webhook_form_scope` FOREIGN KEY (`form_id`,`organization_id`) REFERENCES `form`(`id`,`organization_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `form_webhook_delivery` ADD CONSTRAINT `form_webhook_delivery_webhook_scope` FOREIGN KEY (`webhook_id`,`form_id`,`organization_id`) REFERENCES `form_webhook`(`id`,`form_id`,`organization_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `form_webhook_delivery` ADD CONSTRAINT `form_webhook_delivery_submission_scope` FOREIGN KEY (`submission_id`,`form_id`,`organization_id`) REFERENCES `form_submission`(`id`,`form_id`,`organization_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `form` ADD CONSTRAINT `form_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `form` ADD CONSTRAINT `form_event_id_organization_id_event_id_organization_id_fk` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `form` ADD CONSTRAINT `form_published_version_scope` FOREIGN KEY (`published_version_id`,`id`,`organization_id`) REFERENCES `form_version`(`id`,`form_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `form_notification` ADD CONSTRAINT `form_notification_submission_scope` FOREIGN KEY (`submission_id`,`form_id`,`organization_id`) REFERENCES `form_submission`(`id`,`form_id`,`organization_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `form_submission` ADD CONSTRAINT `form_submission_submitted_by_user_id_user_id_fk` FOREIGN KEY (`submitted_by_user_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `form_submission` ADD CONSTRAINT `form_submission_version_scope` FOREIGN KEY (`version_id`,`form_id`,`organization_id`) REFERENCES `form_version`(`id`,`form_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `form_version` ADD CONSTRAINT `form_version_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `form_version` ADD CONSTRAINT `form_version_form_scope` FOREIGN KEY (`form_id`,`organization_id`) REFERENCES `form`(`id`,`organization_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_registration` ADD CONSTRAINT `event_registration_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_registration` ADD CONSTRAINT `event_registration_event_scope` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_registration` ADD CONSTRAINT `event_registration_form_scope` FOREIGN KEY (`form_id`,`event_id`,`organization_id`) REFERENCES `form`(`id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_registration` ADD CONSTRAINT `event_registration_submission_scope` FOREIGN KEY (`submission_id`,`form_id`,`organization_id`) REFERENCES `form_submission`(`id`,`form_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `registration_settings` ADD CONSTRAINT `registration_settings_event_scope` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `registration_settings` ADD CONSTRAINT `registration_settings_form_scope` FOREIGN KEY (`form_id`,`event_id`,`organization_id`) REFERENCES `form`(`id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `event_organization_start` ON `event` (`organization_id`,`starts_at`);--> statement-breakpoint
CREATE INDEX `event_manager_user` ON `event_manager` (`organization_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `form_webhook_queue` ON `form_webhook_delivery` (`status`,`available_at`);--> statement-breakpoint
CREATE INDEX `form_webhook_history` ON `form_webhook_delivery` (`form_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `form_webhook_response` ON `form_webhook_delivery` (`submission_id`);--> statement-breakpoint
CREATE INDEX `form_event` ON `form` (`organization_id`,`event_id`);--> statement-breakpoint
CREATE INDEX `form_notification_pending` ON `form_notification` (`status`,`available_at`);--> statement-breakpoint
CREATE INDEX `form_submission_form_created` ON `form_submission` (`form_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `registration_user` ON `event_registration` (`user_id`,`created_at`);