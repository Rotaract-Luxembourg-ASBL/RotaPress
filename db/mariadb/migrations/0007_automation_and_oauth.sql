CREATE TABLE `apikey` (
	`id` varchar(255) NOT NULL,
	`config_id` varchar(255) NOT NULL DEFAULT 'default',
	`name` longtext,
	`start` longtext,
	`reference_id` varchar(255) NOT NULL,
	`prefix` longtext,
	`key` varchar(255) NOT NULL,
	`refill_interval` int,
	`refill_amount` int,
	`last_refill_at` datetime(3),
	`enabled` boolean DEFAULT true,
	`rate_limit_enabled` boolean DEFAULT true,
	`rate_limit_time_window` int DEFAULT 60000,
	`rate_limit_max` int DEFAULT 120,
	`request_count` int DEFAULT 0,
	`remaining` int,
	`last_request` datetime(3),
	`expires_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`permissions` longtext,
	`metadata` longtext,
	CONSTRAINT `apikey_id` PRIMARY KEY(`id`),
	CONSTRAINT `apikey_key_unique` UNIQUE(`key`)
);
--> statement-breakpoint
CREATE TABLE `automation_availability` (
	`organization_id` varchar(36) NOT NULL,
	`kind` varchar(32) NOT NULL,
	`enabled` boolean NOT NULL DEFAULT false,
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `automation_availability_organization_id_kind_pk` PRIMARY KEY(`organization_id`,`kind`),
	CONSTRAINT `automation_availability_kind` CHECK(`automation_availability`.`kind` in ('rest','mcp')),
	CONSTRAINT `automation_availability_version` CHECK(`automation_availability`.`version` > 0)
);
--> statement-breakpoint
CREATE TABLE `automation_proposal` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`created_by` varchar(255) NOT NULL,
	`request_id` varchar(36) NOT NULL,
	`input_hash` longtext NOT NULL,
	`kind` varchar(32) NOT NULL,
	`payload` json NOT NULL,
	`status` varchar(32) NOT NULL DEFAULT 'pending',
	`reviewed_by` varchar(255),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`reviewed_at` datetime(3),
	CONSTRAINT `automation_proposal_id` PRIMARY KEY(`id`),
	CONSTRAINT `automation_proposal_request` UNIQUE(`organization_id`,`created_by`,`request_id`),
	CONSTRAINT `automation_proposal_kind` CHECK(`automation_proposal`.`kind` in ('registration','feature')),
	CONSTRAINT `automation_proposal_status` CHECK(`automation_proposal`.`status` in ('pending','applied','rejected'))
);
--> statement-breakpoint
CREATE TABLE `automation_export` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`actor_user_id` varchar(255) NOT NULL,
	`connection_id` longtext NOT NULL,
	`generation` varchar(36) NOT NULL,
	`form_id` varchar(36) NOT NULL,
	`data` longtext NOT NULL,
	`size` int NOT NULL,
	`sha256` longtext NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	CONSTRAINT `automation_export_id` PRIMARY KEY(`id`),
	CONSTRAINT `automation_export_size` CHECK(`automation_export`.`size` >= 0 and `automation_export`.`size` <= 10485760),
	CONSTRAINT `automation_export_hash` CHECK(`automation_export`.`sha256` regexp '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE `automation_receipt` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`actor_user_id` varchar(255) NOT NULL,
	`connection_id` longtext NOT NULL,
	`request_id` varchar(36) NOT NULL,
	`task_id` varchar(36),
	`generation` varchar(36) NOT NULL,
	`operation` longtext NOT NULL,
	`input_hash` longtext NOT NULL,
	`result` json,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `automation_receipt_id` PRIMARY KEY(`id`),
	CONSTRAINT `automation_receipt_request` UNIQUE(`organization_id`,`actor_user_id`,`request_id`),
	CONSTRAINT `automation_receipt_hash` CHECK(`automation_receipt`.`input_hash` regexp '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE `automation_import` (
	`organization_id` varchar(36) NOT NULL,
	`request_id` varchar(36) NOT NULL,
	`created_by` varchar(255) NOT NULL,
	`input_hash` longtext NOT NULL,
	`receipt` json NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `automation_import_organization_id_request_id_pk` PRIMARY KEY(`organization_id`,`request_id`)
);
--> statement-breakpoint
CREATE TABLE `oauth_access_token` (
	`id` varchar(255) NOT NULL,
	`token` varchar(255) NOT NULL,
	`client_id` varchar(255) NOT NULL,
	`session_id` varchar(255),
	`user_id` varchar(255),
	`reference_id` longtext,
	`authorization_code_id` varchar(255),
	`resources` json,
	`requested_user_info_claims` json,
	`refresh_id` varchar(255),
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`revoked` datetime(3),
	`confirmation` json,
	`scopes` json NOT NULL,
	CONSTRAINT `oauth_access_token_id` PRIMARY KEY(`id`),
	CONSTRAINT `oauth_access_token_token_unique` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE TABLE `oauth_client` (
	`id` varchar(255) NOT NULL,
	`client_id` varchar(255) NOT NULL,
	`client_secret` longtext,
	`client_discovery_id` longtext,
	`disabled` boolean DEFAULT false,
	`skip_consent` boolean,
	`enable_end_session` boolean,
	`subject_type` longtext,
	`scopes` json,
	`client_credentials_scopes` json DEFAULT ('[]'),
	`user_id` varchar(255),
	`created_at` datetime(3),
	`updated_at` datetime(3),
	`name` longtext,
	`uri` longtext,
	`icon` longtext,
	`contacts` json,
	`tos` longtext,
	`policy` longtext,
	`software_id` longtext,
	`software_version` longtext,
	`software_statement` longtext,
	`redirect_uris` json NOT NULL,
	`post_logout_redirect_uris` json,
	`backchannel_logout_uri` longtext,
	`backchannel_logout_session_required` boolean,
	`token_endpoint_auth_method` longtext,
	`application_type` longtext,
	`jwks` longtext,
	`jwks_uri` longtext,
	`grant_types` json,
	`response_types` json,
	`require_pkce` boolean,
	`dpop_bound_access_tokens` boolean DEFAULT false,
	`reference_id` longtext,
	`metadata` json,
	CONSTRAINT `oauth_client_id` PRIMARY KEY(`id`),
	CONSTRAINT `oauth_client_client_id_unique` UNIQUE(`client_id`)
);
--> statement-breakpoint
CREATE TABLE `oauth_client_assertion` (
	`id` varchar(255) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	CONSTRAINT `oauth_client_assertion_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `oauth_client_resource` (
	`id` varchar(255) NOT NULL,
	`client_id` varchar(255) NOT NULL,
	`resource_id` varchar(512) NOT NULL,
	`metadata` json,
	`created_at` datetime(3),
	CONSTRAINT `oauth_client_resource_id` PRIMARY KEY(`id`),
	CONSTRAINT `oauth_client_resource_pair_idx` UNIQUE(`client_id`,`resource_id`)
);
--> statement-breakpoint
CREATE TABLE `oauth_consent` (
	`id` varchar(255) NOT NULL,
	`client_id` varchar(255) NOT NULL,
	`user_id` varchar(255),
	`reference_id` longtext,
	`resources` json,
	`requested_user_info_claims` json,
	`scopes` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `oauth_consent_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `oauth_refresh_token` (
	`id` varchar(255) NOT NULL,
	`token` varchar(255) NOT NULL,
	`client_id` varchar(255) NOT NULL,
	`session_id` varchar(255),
	`user_id` varchar(255) NOT NULL,
	`reference_id` longtext,
	`authorization_code_id` varchar(255),
	`resources` json,
	`requested_user_info_claims` json,
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`revoked` datetime(3),
	`rotated_at` datetime(3),
	`rotation_replay_response` longtext,
	`rotation_replay_expires_at` datetime(3),
	`auth_time` datetime(3),
	`confirmation` json,
	`scopes` json NOT NULL,
	CONSTRAINT `oauth_refresh_token_id` PRIMARY KEY(`id`),
	CONSTRAINT `oauth_refresh_token_token_unique` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE TABLE `oauth_resource` (
	`id` varchar(255) NOT NULL,
	`identifier` varchar(512) NOT NULL,
	`name` longtext NOT NULL,
	`access_token_ttl` int,
	`refresh_token_ttl` int,
	`signing_algorithm` longtext,
	`signing_key_id` longtext,
	`allowed_scopes` json,
	`custom_claims` json,
	`dpop_bound_access_tokens_required` boolean DEFAULT false,
	`disabled` boolean DEFAULT false,
	`created_at` datetime(3),
	`updated_at` datetime(3),
	`policy_version` int DEFAULT 1,
	`metadata` json,
	CONSTRAINT `oauth_resource_id` PRIMARY KEY(`id`),
	CONSTRAINT `oauth_resource_identifier_unique` UNIQUE(`identifier`)
);
--> statement-breakpoint
ALTER TABLE `automation_availability` ADD CONSTRAINT `automation_availability_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `automation_proposal` ADD CONSTRAINT `automation_proposal_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `automation_proposal` ADD CONSTRAINT `automation_proposal_event_id_event_id_fk` FOREIGN KEY (`event_id`) REFERENCES `event`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `automation_proposal` ADD CONSTRAINT `automation_proposal_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `automation_proposal` ADD CONSTRAINT `automation_proposal_reviewed_by_user_id_fk` FOREIGN KEY (`reviewed_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `automation_export` ADD CONSTRAINT `automation_export_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `automation_export` ADD CONSTRAINT `automation_export_actor_user_id_user_id_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `automation_receipt` ADD CONSTRAINT `automation_receipt_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `automation_receipt` ADD CONSTRAINT `automation_receipt_actor_user_id_user_id_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `automation_import` ADD CONSTRAINT `automation_import_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `automation_import` ADD CONSTRAINT `automation_import_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `oauth_access_token` ADD CONSTRAINT `oauth_access_token_client_id_oauth_client_client_id_fk` FOREIGN KEY (`client_id`) REFERENCES `oauth_client`(`client_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `oauth_access_token` ADD CONSTRAINT `oauth_access_token_session_id_session_id_fk` FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `oauth_access_token` ADD CONSTRAINT `oauth_access_token_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `oauth_access_token` ADD CONSTRAINT `oauth_access_token_refresh_id_oauth_refresh_token_id_fk` FOREIGN KEY (`refresh_id`) REFERENCES `oauth_refresh_token`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `oauth_client` ADD CONSTRAINT `oauth_client_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `oauth_client_resource` ADD CONSTRAINT `oauth_client_resource_client_id_oauth_client_client_id_fk` FOREIGN KEY (`client_id`) REFERENCES `oauth_client`(`client_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `oauth_client_resource` ADD CONSTRAINT `oauth_client_resource_resource_id_oauth_resource_identifier_fk` FOREIGN KEY (`resource_id`) REFERENCES `oauth_resource`(`identifier`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `oauth_consent` ADD CONSTRAINT `oauth_consent_client_id_oauth_client_client_id_fk` FOREIGN KEY (`client_id`) REFERENCES `oauth_client`(`client_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `oauth_consent` ADD CONSTRAINT `oauth_consent_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `oauth_refresh_token` ADD CONSTRAINT `oauth_refresh_token_client_id_oauth_client_client_id_fk` FOREIGN KEY (`client_id`) REFERENCES `oauth_client`(`client_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `oauth_refresh_token` ADD CONSTRAINT `oauth_refresh_token_session_id_session_id_fk` FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `oauth_refresh_token` ADD CONSTRAINT `oauth_refresh_token_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `apikey_reference_idx` ON `apikey` (`reference_id`);--> statement-breakpoint
CREATE INDEX `apikey_config_idx` ON `apikey` (`config_id`);--> statement-breakpoint
CREATE INDEX `automation_proposal_event` ON `automation_proposal` (`organization_id`,`event_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `automation_export_expiry` ON `automation_export` (`expires_at`);--> statement-breakpoint
CREATE INDEX `automation_receipt_task` ON `automation_receipt` (`organization_id`,`actor_user_id`,`task_id`);--> statement-breakpoint
CREATE INDEX `oauth_access_client_idx` ON `oauth_access_token` (`client_id`);--> statement-breakpoint
CREATE INDEX `oauth_access_session_idx` ON `oauth_access_token` (`session_id`);--> statement-breakpoint
CREATE INDEX `oauth_access_user_idx` ON `oauth_access_token` (`user_id`);--> statement-breakpoint
CREATE INDEX `oauth_access_code_idx` ON `oauth_access_token` (`authorization_code_id`);--> statement-breakpoint
CREATE INDEX `oauth_access_refresh_idx` ON `oauth_access_token` (`refresh_id`);--> statement-breakpoint
CREATE INDEX `oauth_client_user_idx` ON `oauth_client` (`user_id`);--> statement-breakpoint
CREATE INDEX `oauth_client_resource_client_idx` ON `oauth_client_resource` (`client_id`);--> statement-breakpoint
CREATE INDEX `oauth_client_resource_resource_idx` ON `oauth_client_resource` (`resource_id`);--> statement-breakpoint
CREATE INDEX `oauth_consent_client_idx` ON `oauth_consent` (`client_id`);--> statement-breakpoint
CREATE INDEX `oauth_consent_user_idx` ON `oauth_consent` (`user_id`);--> statement-breakpoint
CREATE INDEX `oauth_refresh_client_idx` ON `oauth_refresh_token` (`client_id`);--> statement-breakpoint
CREATE INDEX `oauth_refresh_session_idx` ON `oauth_refresh_token` (`session_id`);--> statement-breakpoint
CREATE INDEX `oauth_refresh_user_idx` ON `oauth_refresh_token` (`user_id`);--> statement-breakpoint
CREATE INDEX `oauth_refresh_code_idx` ON `oauth_refresh_token` (`authorization_code_id`);