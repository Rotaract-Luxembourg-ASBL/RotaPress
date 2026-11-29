CREATE TABLE `event_draw` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`mode` varchar(32) NOT NULL DEFAULT 'demo',
	`snapshot` json NOT NULL,
	`digest` longtext NOT NULL,
	`request_id` varchar(36) NOT NULL,
	`request_hash` longtext NOT NULL,
	`created_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `event_draw_id` PRIMARY KEY(`id`),
	CONSTRAINT `draw_scope` UNIQUE(`id`,`event_id`,`organization_id`),
	CONSTRAINT `draw_request` UNIQUE(`organization_id`,`request_id`),
	CONSTRAINT `draw_demo_only` CHECK(`event_draw`.`mode` = 'demo' and json_value(`event_draw`.`snapshot`,'$.mode') = 'demo'),
	CONSTRAINT `draw_digest` CHECK(`event_draw`.`digest` regexp '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE `event_draw_result` (
	`draw_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`awards` json NOT NULL,
	`digest` longtext NOT NULL,
	`created_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `event_draw_result_draw_id` PRIMARY KEY(`draw_id`),
	CONSTRAINT `draw_result_digest` CHECK(`event_draw_result`.`digest` regexp '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE `event_draw_review` (
	`id` varchar(36) NOT NULL,
	`draw_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`version` int NOT NULL,
	`operation` varchar(32) NOT NULL,
	`reason` longtext NOT NULL,
	`public_winners` json NOT NULL,
	`request_id` varchar(36) NOT NULL,
	`request_hash` longtext NOT NULL,
	`created_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `event_draw_review_id` PRIMARY KEY(`id`),
	CONSTRAINT `draw_review_version` UNIQUE(`draw_id`,`version`),
	CONSTRAINT `draw_review_request` UNIQUE(`organization_id`,`request_id`),
	CONSTRAINT `draw_review_version_positive` CHECK(`event_draw_review`.`version` > 0),
	CONSTRAINT `draw_review_operation` CHECK(`event_draw_review`.`operation` in ('cancel','publish','unpublish')),
	CONSTRAINT `draw_review_reason` CHECK(char_length(trim(`event_draw_review`.`reason`)) between 5 and 1000),
	CONSTRAINT `draw_review_publication` CHECK(json_type(`event_draw_review`.`public_winners`) = 'ARRAY' and (`event_draw_review`.`operation` = 'publish' or json_length(`event_draw_review`.`public_winners`) = 0))
);
--> statement-breakpoint
CREATE TABLE `event_draw_slot` (
	`draw_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`prize_id` varchar(36) NOT NULL,
	`unit` int NOT NULL,
	CONSTRAINT `event_draw_slot_draw_id_prize_id_unit_pk` PRIMARY KEY(`draw_id`,`prize_id`,`unit`),
	CONSTRAINT `draw_reserved_prize_unit` UNIQUE(`prize_id`,`unit`),
	CONSTRAINT `draw_slot_unit` CHECK(`event_draw_slot`.`unit` between 1 and 10000)
);
--> statement-breakpoint
CREATE TABLE `event_entry` (
	`id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`mode` varchar(32) NOT NULL DEFAULT 'demo',
	`guest_id` varchar(36),
	`label` longtext NOT NULL,
	`reference` varchar(255) NOT NULL,
	`created_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`demo_event_id` varchar(36) GENERATED ALWAYS AS (case when `guest_id` is null then `event_id` end) STORED,
	CONSTRAINT `event_entry_id` PRIMARY KEY(`id`),
	CONSTRAINT `entry_scope` UNIQUE(`id`,`event_id`,`organization_id`),
	CONSTRAINT `entry_guest_scope` UNIQUE(`id`,`guest_id`,`event_id`,`organization_id`),
	CONSTRAINT `entry_demo_reference` UNIQUE(`demo_event_id`,`reference`),
	CONSTRAINT `entry_purchase_reference` UNIQUE(`guest_id`,`reference`),
	CONSTRAINT `entry_demo_only` CHECK(`event_entry`.`mode` = 'demo'),
	CONSTRAINT `entry_label` CHECK(char_length(trim(`event_entry`.`label`)) between 1 and 100),
	CONSTRAINT `entry_reference` CHECK(char_length(trim(`event_entry`.`reference`)) between 1 and 240)
);
--> statement-breakpoint
CREATE TABLE `event_entry_review` (
	`id` varchar(36) NOT NULL,
	`entry_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`guest_id` varchar(36),
	`version` int NOT NULL,
	`quantity` int NOT NULL,
	`decision` varchar(32) NOT NULL,
	`reason` longtext NOT NULL,
	`receipt_id` varchar(36),
	`evidence_key` longtext NOT NULL,
	`request_id` varchar(36) NOT NULL,
	`request_hash` longtext NOT NULL,
	`created_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `event_entry_review_id` PRIMARY KEY(`id`),
	CONSTRAINT `entry_review_version` UNIQUE(`entry_id`,`version`),
	CONSTRAINT `entry_review_request` UNIQUE(`organization_id`,`request_id`),
	CONSTRAINT `entry_review_version_positive` CHECK(`event_entry_review`.`version` > 0),
	CONSTRAINT `entry_review_quantity` CHECK(`event_entry_review`.`quantity` between 1 and 10000),
	CONSTRAINT `entry_review_decision` CHECK(`event_entry_review`.`decision` in ('approve','hold','void')),
	CONSTRAINT `entry_review_reason` CHECK(char_length(trim(`event_entry_review`.`reason`)) between 5 and 1000),
	CONSTRAINT `entry_review_receipt_guest` CHECK(`event_entry_review`.`receipt_id` is null or `event_entry_review`.`guest_id` is not null)
);
--> statement-breakpoint
CREATE TABLE `event_package` (
	`id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`draft` json NOT NULL,
	`source_id` varchar(36),
	`version` int NOT NULL DEFAULT 1,
	`published_revision_id` varchar(36),
	CONSTRAINT `event_package_id` PRIMARY KEY(`id`),
	CONSTRAINT `package_scope` UNIQUE(`id`,`event_id`,`organization_id`),
	CONSTRAINT `package_version` CHECK(`event_package`.`version` > 0)
);
--> statement-breakpoint
CREATE TABLE `event_package_revision` (
	`id` varchar(36) NOT NULL,
	`package_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`snapshot` json NOT NULL,
	`source_id` varchar(36),
	`created_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `event_package_revision_id` PRIMARY KEY(`id`),
	CONSTRAINT `package_revision_scope` UNIQUE(`id`,`package_id`,`event_id`,`organization_id`)
);
--> statement-breakpoint
CREATE TABLE `event_package_source` (
	`id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`label` longtext NOT NULL,
	`url` varchar(255) NOT NULL,
	`enabled` boolean NOT NULL DEFAULT true,
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `event_package_source_id` PRIMARY KEY(`id`),
	CONSTRAINT `package_source_scope` UNIQUE(`id`,`event_id`,`organization_id`),
	CONSTRAINT `package_source_url` UNIQUE(`event_id`,`url`),
	CONSTRAINT `package_source_version` CHECK(`event_package_source`.`version` > 0),
	CONSTRAINT `package_source_label` CHECK(char_length(`event_package_source`.`label`) between 1 and 120),
	CONSTRAINT `package_source_url_format` CHECK(`event_package_source`.`url` regexp '^https://luma[.]com/[A-Za-z0-9][A-Za-z0-9_-]{0,199}$')
);
--> statement-breakpoint
CREATE TABLE `event_prize` (
	`id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`draft` json NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`published_revision_id` varchar(36),
	CONSTRAINT `event_prize_id` PRIMARY KEY(`id`),
	CONSTRAINT `prize_scope` UNIQUE(`id`,`event_id`,`organization_id`),
	CONSTRAINT `prize_version` CHECK(`event_prize`.`version` > 0)
);
--> statement-breakpoint
CREATE TABLE `event_prize_revision` (
	`id` varchar(36) NOT NULL,
	`prize_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`snapshot` json NOT NULL,
	`created_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `event_prize_revision_id` PRIMARY KEY(`id`),
	CONSTRAINT `prize_revision_scope` UNIQUE(`id`,`prize_id`,`event_id`,`organization_id`)
);
--> statement-breakpoint
CREATE TABLE `guest_access` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`registration_id` varchar(36),
	`registration_user_id` varchar(255),
	`luma_guest_id` varchar(36),
	`recipient_email` varchar(254) NOT NULL,
	`claimed_by` varchar(255),
	`claimed_at` datetime(3),
	`revoked_at` datetime(3),
	`created_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`version` int NOT NULL DEFAULT 1,
	`active_registration_id` varchar(36) GENERATED ALWAYS AS (case when `revoked_at` is null then `registration_id` end) STORED,
	`active_luma_guest_id` varchar(36) GENERATED ALWAYS AS (case when `revoked_at` is null then `luma_guest_id` end) STORED,
	CONSTRAINT `guest_access_id` PRIMARY KEY(`id`),
	CONSTRAINT `guest_access_native_active` UNIQUE(`active_registration_id`),
	CONSTRAINT `guest_access_provider_active` UNIQUE(`active_luma_guest_id`),
	CONSTRAINT `guest_access_source` CHECK(`guest_access`.`registration_id` is not null and `guest_access`.`registration_user_id` is not null and `guest_access`.`luma_guest_id` is null or `guest_access`.`registration_id` is null and `guest_access`.`registration_user_id` is null and `guest_access`.`luma_guest_id` is not null),
	CONSTRAINT `guest_access_claim` CHECK(`guest_access`.`claimed_by` is null = (`guest_access`.`claimed_at` is null)),
	CONSTRAINT `guest_access_native_identity` CHECK(`guest_access`.`registration_user_id` is null or `guest_access`.`claimed_by` is null or `guest_access`.`registration_user_id` = `guest_access`.`claimed_by`),
	CONSTRAINT `guest_access_email` CHECK(`guest_access`.`recipient_email` = lcase(trim(`guest_access`.`recipient_email`)) and char_length(`guest_access`.`recipient_email`) between 3 and 254),
	CONSTRAINT `guest_access_version` CHECK(`guest_access`.`version` > 0)
);
--> statement-breakpoint
CREATE TABLE `luma_availability` (
	`organization_id` varchar(36) NOT NULL,
	`enabled` boolean NOT NULL DEFAULT false,
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `luma_availability_organization_id` PRIMARY KEY(`organization_id`),
	CONSTRAINT `luma_availability_version` CHECK(`luma_availability`.`version` > 0)
);
--> statement-breakpoint
CREATE TABLE `luma_connection` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`credential` longtext,
	`calendar_id` longtext,
	`version` int NOT NULL DEFAULT 1,
	`check_state` varchar(32) NOT NULL DEFAULT 'unchecked',
	`check_code` longtext,
	`attempted_at` datetime(3),
	`checked_at` datetime(3),
	`last_success_at` datetime(3),
	CONSTRAINT `luma_connection_id` PRIMARY KEY(`id`),
	CONSTRAINT `luma_connection_organization` UNIQUE(`organization_id`),
	CONSTRAINT `luma_connection_scope` UNIQUE(`id`,`organization_id`),
	CONSTRAINT `luma_connection_version` CHECK(`luma_connection`.`version` > 0),
	CONSTRAINT `luma_connection_state` CHECK(`luma_connection`.`check_state` in ('unchecked','checking','verified','failed','disconnected')),
	CONSTRAINT `luma_connection_credential` CHECK(`luma_connection`.`check_state` = 'disconnected' = (`luma_connection`.`credential` is null)),
	CONSTRAINT `luma_connection_verified` CHECK(`luma_connection`.`check_state` <> 'verified' or `luma_connection`.`calendar_id` is not null and `luma_connection`.`last_success_at` is not null)
);
--> statement-breakpoint
CREATE TABLE `luma_event_link` (
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`draft_url` longtext NOT NULL,
	`published_url` longtext,
	`published_at` datetime(3),
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `luma_event_link_event_id` PRIMARY KEY(`event_id`),
	CONSTRAINT `luma_link_version` CHECK(`luma_event_link`.`version` > 0),
	CONSTRAINT `luma_link_publication` CHECK(`luma_event_link`.`published_at` is null or `luma_event_link`.`published_url` is not null),
	CONSTRAINT `luma_link_urls` CHECK(`luma_event_link`.`draft_url` regexp '^https://(luma[.]com|lu[.]ma)/[A-Za-z0-9_-]+$' and (`luma_event_link`.`published_url` is null or `luma_event_link`.`published_url` regexp '^https://(luma[.]com|lu[.]ma)/[A-Za-z0-9_-]+$'))
);
--> statement-breakpoint
CREATE TABLE `luma_reconciliation_job` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`source_id` varchar(36) NOT NULL,
	`source_version` int NOT NULL,
	`connection_id` varchar(36) NOT NULL,
	`connection_version` int NOT NULL,
	`event_version` int NOT NULL,
	`registration_version` int NOT NULL,
	`requested_version` int NOT NULL,
	`link_version` int NOT NULL,
	`request_id` varchar(36) NOT NULL,
	`requested_by` varchar(255) NOT NULL,
	`session_id` longtext NOT NULL,
	`due_at` datetime(3) NOT NULL,
	`available_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`finished_at` datetime(3),
	`status` varchar(32) NOT NULL DEFAULT 'pending',
	`attempts` int NOT NULL DEFAULT 0,
	`lease_token` varchar(36),
	`lease_expires_at` datetime(3),
	`error_code` longtext,
	`active_source_id` varchar(36) GENERATED ALWAYS AS (case when `status` in ('pending','processing') then `source_id` end) STORED,
	CONSTRAINT `luma_reconciliation_job_id` PRIMARY KEY(`id`),
	CONSTRAINT `luma_job_request` UNIQUE(`organization_id`,`request_id`),
	CONSTRAINT `luma_job_active` UNIQUE(`active_source_id`),
	CONSTRAINT `luma_job_status` CHECK(`luma_reconciliation_job`.`status` in ('pending','processing','succeeded','cancelled','failed')),
	CONSTRAINT `luma_job_attempts` CHECK(`luma_reconciliation_job`.`attempts` between 0 and 3),
	CONSTRAINT `luma_job_versions` CHECK(`luma_reconciliation_job`.`source_version` > 0 and `luma_reconciliation_job`.`connection_version` > 0 and `luma_reconciliation_job`.`event_version` > 0 and `luma_reconciliation_job`.`registration_version` >= 0 and `luma_reconciliation_job`.`requested_version` > 0 and `luma_reconciliation_job`.`link_version` >= `luma_reconciliation_job`.`requested_version`),
	CONSTRAINT `luma_job_lease` CHECK(`luma_reconciliation_job`.`status` = 'processing' and `luma_reconciliation_job`.`lease_token` is not null and `luma_reconciliation_job`.`lease_expires_at` is not null or `luma_reconciliation_job`.`status` <> 'processing' and `luma_reconciliation_job`.`lease_token` is null and `luma_reconciliation_job`.`lease_expires_at` is null),
	CONSTRAINT `luma_job_completion` CHECK(`luma_reconciliation_job`.`status` in ('pending','processing') = (`luma_reconciliation_job`.`finished_at` is null))
);
--> statement-breakpoint
CREATE TABLE `luma_purchase_identity` (
	`guest_id` varchar(36) NOT NULL,
	`source_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`provider_user_id` longtext NOT NULL,
	CONSTRAINT `luma_purchase_identity_guest_id` PRIMARY KEY(`guest_id`)
);
--> statement-breakpoint
CREATE TABLE `luma_purchase_order` (
	`id` varchar(36) NOT NULL,
	`guest_id` varchar(36) NOT NULL,
	`source_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`provider_order_id` varchar(255) NOT NULL,
	CONSTRAINT `luma_purchase_order_id` PRIMARY KEY(`id`),
	CONSTRAINT `purchase_order_source_identity` UNIQUE(`source_id`,`provider_order_id`)
);
--> statement-breakpoint
CREATE TABLE `luma_purchase_refresh` (
	`id` varchar(36) NOT NULL,
	`guest_id` varchar(36) NOT NULL,
	`source_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`request_id` varchar(36) NOT NULL,
	`version` int NOT NULL,
	`status` varchar(32) NOT NULL,
	`failure_code` varchar(32),
	`mode` varchar(32) NOT NULL,
	`recipient_email` longtext NOT NULL,
	`source_version` int NOT NULL,
	`api_version` int NOT NULL,
	`connection_id` varchar(36) NOT NULL,
	`connection_version` int NOT NULL,
	`guest_observed_at` datetime(3) NOT NULL,
	`snapshot` json,
	`started_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`finished_at` datetime(3),
	CONSTRAINT `luma_purchase_refresh_id` PRIMARY KEY(`id`),
	CONSTRAINT `purchase_refresh_request` UNIQUE(`organization_id`,`request_id`),
	CONSTRAINT `purchase_refresh_entry_scope` UNIQUE(`id`,`guest_id`,`event_id`,`organization_id`),
	CONSTRAINT `purchase_refresh_guest_version` UNIQUE(`guest_id`,`version`),
	CONSTRAINT `purchase_refresh_versions` CHECK(`luma_purchase_refresh`.`version` > 0 and `luma_purchase_refresh`.`source_version` > 0 and `luma_purchase_refresh`.`api_version` > 0 and `luma_purchase_refresh`.`connection_version` > 0),
	CONSTRAINT `purchase_refresh_state` CHECK(`luma_purchase_refresh`.`status` = 'running' and `luma_purchase_refresh`.`finished_at` is null and `luma_purchase_refresh`.`snapshot` is null or `luma_purchase_refresh`.`status` = 'failed' and `luma_purchase_refresh`.`finished_at` is not null and `luma_purchase_refresh`.`snapshot` is null or `luma_purchase_refresh`.`status` = 'succeeded' and `luma_purchase_refresh`.`finished_at` is not null and `luma_purchase_refresh`.`snapshot` is not null),
	CONSTRAINT `purchase_refresh_mode` CHECK(`luma_purchase_refresh`.`mode` in ('fixture','live')),
	CONSTRAINT `purchase_refresh_failure` CHECK(`luma_purchase_refresh`.`status` = 'failed' and `luma_purchase_refresh`.`failure_code` is not null and `luma_purchase_refresh`.`failure_code` in ('refresh_failed','identity_changed') or `luma_purchase_refresh`.`status` <> 'failed' and `luma_purchase_refresh`.`failure_code` is null),
	CONSTRAINT `purchase_refresh_email` CHECK(`luma_purchase_refresh`.`recipient_email` = lcase(trim(`luma_purchase_refresh`.`recipient_email`)) and char_length(`luma_purchase_refresh`.`recipient_email`) between 3 and 254)
);
--> statement-breakpoint
CREATE TABLE `luma_api_event` (
	`source_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`connection_id` varchar(36) NOT NULL,
	`provider_event_id` varchar(255) NOT NULL,
	`enabled` boolean NOT NULL DEFAULT true,
	`version` int NOT NULL DEFAULT 1,
	`attempted_at` datetime(3),
	`last_success_at` datetime(3),
	CONSTRAINT `luma_api_event_source_id` PRIMARY KEY(`source_id`),
	CONSTRAINT `luma_api_event_scope` UNIQUE(`source_id`,`event_id`,`organization_id`),
	CONSTRAINT `luma_api_provider_event` UNIQUE(`connection_id`,`provider_event_id`),
	CONSTRAINT `luma_api_event_version` CHECK(`luma_api_event`.`version` > 0)
);
--> statement-breakpoint
CREATE TABLE `luma_guest_projection` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`source_id` varchar(36) NOT NULL,
	`provider_guest_id` varchar(255) NOT NULL,
	`name` longtext,
	`email` longtext NOT NULL,
	`approval_status` varchar(32) NOT NULL,
	`ticket_count` int NOT NULL,
	`present` boolean NOT NULL DEFAULT true,
	`observed_at` datetime(3) NOT NULL,
	`last_seen_run_id` varchar(36) NOT NULL,
	CONSTRAINT `luma_guest_projection_id` PRIMARY KEY(`id`),
	CONSTRAINT `luma_guest_provider_identity` UNIQUE(`source_id`,`provider_guest_id`),
	CONSTRAINT `luma_guest_scope` UNIQUE(`id`,`event_id`,`organization_id`),
	CONSTRAINT `luma_guest_purchase_scope` UNIQUE(`id`,`source_id`,`event_id`,`organization_id`),
	CONSTRAINT `luma_guest_ticket_count` CHECK(`luma_guest_projection`.`ticket_count` >= 0 and `luma_guest_projection`.`ticket_count` <= 200),
	CONSTRAINT `luma_guest_status` CHECK(`luma_guest_projection`.`approval_status` in ('approved','session','pending_approval','invited','declined','waitlist'))
);
--> statement-breakpoint
CREATE TABLE `luma_sync_run` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`source_id` varchar(36) NOT NULL,
	`request_id` varchar(36) NOT NULL,
	`status` varchar(32) NOT NULL,
	`error_code` longtext,
	`started_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`finished_at` datetime(3),
	`guest_count` int,
	CONSTRAINT `luma_sync_run_id` PRIMARY KEY(`id`),
	CONSTRAINT `luma_sync_request` UNIQUE(`event_id`,`request_id`),
	CONSTRAINT `luma_sync_status` CHECK(`luma_sync_run`.`status` in ('running','succeeded','failed','interrupted')),
	CONSTRAINT `luma_sync_completion` CHECK(`luma_sync_run`.`status` = 'running' = (`luma_sync_run`.`finished_at` is null)),
	CONSTRAINT `luma_sync_count` CHECK(`luma_sync_run`.`guest_count` is null or `luma_sync_run`.`guest_count` between 0 and 1000)
);
--> statement-breakpoint
CREATE TABLE `luma_webhook` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`secret` longtext,
	`enabled` boolean NOT NULL DEFAULT false,
	`event_types` json NOT NULL DEFAULT ('[]'),
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `luma_webhook_id` PRIMARY KEY(`id`),
	CONSTRAINT `luma_webhook_organization` UNIQUE(`organization_id`),
	CONSTRAINT `luma_webhook_version` CHECK(`luma_webhook`.`version` > 0),
	CONSTRAINT `luma_webhook_enabled` CHECK(`luma_webhook`.`enabled` = 0 or `luma_webhook`.`secret` is not null and json_length(`luma_webhook`.`event_types`) > 0),
	CONSTRAINT `luma_webhook_types` CHECK(json_type(`luma_webhook`.`event_types`) = 'ARRAY' and json_contains('["event.created","event.updated","event.canceled","guest.registered","guest.updated","guest.refunded"]',`luma_webhook`.`event_types`))
);
--> statement-breakpoint
CREATE TABLE `luma_webhook_receipt` (
	`id` varchar(36) NOT NULL,
	`webhook_id` varchar(36) NOT NULL,
	`body_hash` varchar(64) NOT NULL,
	`event_type` longtext NOT NULL,
	`provider_event_id` longtext NOT NULL,
	`received_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `luma_webhook_receipt_id` PRIMARY KEY(`id`),
	CONSTRAINT `luma_webhook_delivery_body` UNIQUE(`webhook_id`,`body_hash`),
	CONSTRAINT `luma_webhook_body_hash` CHECK(`luma_webhook_receipt`.`body_hash` regexp '^[a-f0-9]{64}$')
);
--> statement-breakpoint
ALTER TABLE `event_draw` ADD CONSTRAINT `event_draw_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_draw` ADD CONSTRAINT `event_draw_event_scope` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_draw_result` ADD CONSTRAINT `event_draw_result_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_draw_result` ADD CONSTRAINT `event_draw_result_draw_scope` FOREIGN KEY (`draw_id`,`event_id`,`organization_id`) REFERENCES `event_draw`(`id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_draw_review` ADD CONSTRAINT `event_draw_review_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_draw_review` ADD CONSTRAINT `event_draw_review_draw_scope` FOREIGN KEY (`draw_id`,`event_id`,`organization_id`) REFERENCES `event_draw`(`id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_draw_slot` ADD CONSTRAINT `event_draw_slot_draw_scope` FOREIGN KEY (`draw_id`,`event_id`,`organization_id`) REFERENCES `event_draw`(`id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_draw_slot` ADD CONSTRAINT `event_draw_slot_prize_scope` FOREIGN KEY (`prize_id`,`event_id`,`organization_id`) REFERENCES `event_prize`(`id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_entry` ADD CONSTRAINT `event_entry_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_entry` ADD CONSTRAINT `event_entry_event_scope` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_entry` ADD CONSTRAINT `event_entry_guest_scope` FOREIGN KEY (`guest_id`,`event_id`,`organization_id`) REFERENCES `luma_guest_projection`(`id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_entry_review` ADD CONSTRAINT `event_entry_review_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_entry_review` ADD CONSTRAINT `event_entry_review_entry_scope` FOREIGN KEY (`entry_id`,`event_id`,`organization_id`) REFERENCES `event_entry`(`id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_entry_review` ADD CONSTRAINT `entry_review_guest_scope` FOREIGN KEY (`entry_id`,`guest_id`,`event_id`,`organization_id`) REFERENCES `event_entry`(`id`,`guest_id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_entry_review` ADD CONSTRAINT `entry_review_receipt_scope` FOREIGN KEY (`receipt_id`,`guest_id`,`event_id`,`organization_id`) REFERENCES `luma_purchase_refresh`(`id`,`guest_id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_package` ADD CONSTRAINT `event_package_event_scope` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_package` ADD CONSTRAINT `event_package_source_scope` FOREIGN KEY (`source_id`,`event_id`,`organization_id`) REFERENCES `event_package_source`(`id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_package` ADD CONSTRAINT `package_published_revision_scope` FOREIGN KEY (`published_revision_id`,`id`,`event_id`,`organization_id`) REFERENCES `event_package_revision`(`id`,`package_id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_package_revision` ADD CONSTRAINT `event_package_revision_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_package_revision` ADD CONSTRAINT `event_package_revision_package_scope` FOREIGN KEY (`package_id`,`event_id`,`organization_id`) REFERENCES `event_package`(`id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_package_revision` ADD CONSTRAINT `event_package_revision_source_scope` FOREIGN KEY (`source_id`,`event_id`,`organization_id`) REFERENCES `event_package_source`(`id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_package_source` ADD CONSTRAINT `event_package_source_event_scope` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_prize` ADD CONSTRAINT `event_prize_event_scope` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_prize` ADD CONSTRAINT `prize_published_revision_scope` FOREIGN KEY (`published_revision_id`,`id`,`event_id`,`organization_id`) REFERENCES `event_prize_revision`(`id`,`prize_id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_prize_revision` ADD CONSTRAINT `event_prize_revision_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_prize_revision` ADD CONSTRAINT `event_prize_revision_prize_scope` FOREIGN KEY (`prize_id`,`event_id`,`organization_id`) REFERENCES `event_prize`(`id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `guest_access` ADD CONSTRAINT `guest_access_claimed_by_user_id_fk` FOREIGN KEY (`claimed_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `guest_access` ADD CONSTRAINT `guest_access_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `guest_access` ADD CONSTRAINT `guest_access_event_scope` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `guest_access` ADD CONSTRAINT `guest_access_registration_scope` FOREIGN KEY (`registration_id`,`event_id`,`organization_id`,`registration_user_id`) REFERENCES `event_registration`(`id`,`event_id`,`organization_id`,`user_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `guest_access` ADD CONSTRAINT `guest_access_provider_scope` FOREIGN KEY (`luma_guest_id`,`event_id`,`organization_id`) REFERENCES `luma_guest_projection`(`id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_availability` ADD CONSTRAINT `luma_availability_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_connection` ADD CONSTRAINT `luma_connection_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_event_link` ADD CONSTRAINT `luma_event_link_event_scope` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_reconciliation_job` ADD CONSTRAINT `luma_reconciliation_job_requested_by_user_id_fk` FOREIGN KEY (`requested_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_reconciliation_job` ADD CONSTRAINT `luma_job_api_source_scope` FOREIGN KEY (`source_id`,`event_id`,`organization_id`) REFERENCES `luma_api_event`(`source_id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_reconciliation_job` ADD CONSTRAINT `luma_job_connection_scope` FOREIGN KEY (`connection_id`,`organization_id`) REFERENCES `luma_connection`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_purchase_identity` ADD CONSTRAINT `purchase_identity_guest_scope` FOREIGN KEY (`guest_id`,`source_id`,`event_id`,`organization_id`) REFERENCES `luma_guest_projection`(`id`,`source_id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_purchase_order` ADD CONSTRAINT `purchase_order_guest_scope` FOREIGN KEY (`guest_id`,`source_id`,`event_id`,`organization_id`) REFERENCES `luma_guest_projection`(`id`,`source_id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_purchase_refresh` ADD CONSTRAINT `purchase_refresh_connection_scope` FOREIGN KEY (`connection_id`,`organization_id`) REFERENCES `luma_connection`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_purchase_refresh` ADD CONSTRAINT `purchase_refresh_guest_scope` FOREIGN KEY (`guest_id`,`source_id`,`event_id`,`organization_id`) REFERENCES `luma_guest_projection`(`id`,`source_id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_api_event` ADD CONSTRAINT `luma_api_source_scope` FOREIGN KEY (`source_id`,`event_id`,`organization_id`) REFERENCES `event_package_source`(`id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_api_event` ADD CONSTRAINT `luma_api_event_event_scope` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_api_event` ADD CONSTRAINT `luma_api_event_connection_scope` FOREIGN KEY (`connection_id`,`organization_id`) REFERENCES `luma_connection`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_guest_projection` ADD CONSTRAINT `luma_guest_api_source_scope` FOREIGN KEY (`source_id`,`event_id`,`organization_id`) REFERENCES `luma_api_event`(`source_id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_sync_run` ADD CONSTRAINT `luma_sync_api_source_scope` FOREIGN KEY (`source_id`,`event_id`,`organization_id`) REFERENCES `luma_api_event`(`source_id`,`event_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_webhook` ADD CONSTRAINT `luma_webhook_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `luma_webhook_receipt` ADD CONSTRAINT `luma_webhook_receipt_webhook_id_luma_webhook_id_fk` FOREIGN KEY (`webhook_id`) REFERENCES `luma_webhook`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `draw_event` ON `event_draw` (`event_id`,`organization_id`);--> statement-breakpoint
CREATE INDEX `draw_creator` ON `event_draw` (`created_by`);--> statement-breakpoint
CREATE INDEX `draw_result_event` ON `event_draw_result` (`event_id`,`organization_id`);--> statement-breakpoint
CREATE INDEX `draw_result_creator` ON `event_draw_result` (`created_by`);--> statement-breakpoint
CREATE INDEX `draw_review_event` ON `event_draw_review` (`event_id`,`organization_id`);--> statement-breakpoint
CREATE INDEX `draw_review_creator` ON `event_draw_review` (`created_by`);--> statement-breakpoint
CREATE INDEX `draw_slot_event` ON `event_draw_slot` (`event_id`,`organization_id`);--> statement-breakpoint
CREATE INDEX `entry_event` ON `event_entry` (`event_id`,`organization_id`);--> statement-breakpoint
CREATE INDEX `entry_creator` ON `event_entry` (`created_by`);--> statement-breakpoint
CREATE INDEX `entry_review_event` ON `event_entry_review` (`event_id`,`organization_id`);--> statement-breakpoint
CREATE INDEX `entry_review_receipt` ON `event_entry_review` (`receipt_id`);--> statement-breakpoint
CREATE INDEX `entry_review_creator` ON `event_entry_review` (`created_by`);--> statement-breakpoint
CREATE INDEX `package_event` ON `event_package` (`event_id`);--> statement-breakpoint
CREATE INDEX `package_source` ON `event_package` (`source_id`);--> statement-breakpoint
CREATE INDEX `package_revision_history` ON `event_package_revision` (`package_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `package_revision_source` ON `event_package_revision` (`source_id`);--> statement-breakpoint
CREATE INDEX `prize_event` ON `event_prize` (`event_id`);--> statement-breakpoint
CREATE INDEX `prize_revision_history` ON `event_prize_revision` (`prize_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `guest_access_event_history` ON `guest_access` (`event_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `guest_access_recipient` ON `guest_access` (`organization_id`,`recipient_email`);--> statement-breakpoint
CREATE INDEX `guest_access_claimed_by` ON `guest_access` (`claimed_by`);--> statement-breakpoint
CREATE INDEX `guest_access_created_by` ON `guest_access` (`created_by`);--> statement-breakpoint
CREATE INDEX `guest_access_native_history` ON `guest_access` (`registration_id`);--> statement-breakpoint
CREATE INDEX `guest_access_provider_history` ON `guest_access` (`luma_guest_id`);--> statement-breakpoint
CREATE INDEX `luma_job_due` ON `luma_reconciliation_job` (`status`,`available_at`);--> statement-breakpoint
CREATE INDEX `luma_job_history` ON `luma_reconciliation_job` (`source_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `purchase_identity_event` ON `luma_purchase_identity` (`event_id`,`organization_id`);--> statement-breakpoint
CREATE INDEX `purchase_identity_source` ON `luma_purchase_identity` (`source_id`);--> statement-breakpoint
CREATE INDEX `purchase_order_guest` ON `luma_purchase_order` (`guest_id`);--> statement-breakpoint
CREATE INDEX `purchase_order_event` ON `luma_purchase_order` (`event_id`,`organization_id`);--> statement-breakpoint
CREATE INDEX `purchase_refresh_event` ON `luma_purchase_refresh` (`event_id`,`organization_id`);--> statement-breakpoint
CREATE INDEX `purchase_refresh_source` ON `luma_purchase_refresh` (`source_id`);--> statement-breakpoint
CREATE INDEX `purchase_refresh_connection` ON `luma_purchase_refresh` (`connection_id`);--> statement-breakpoint
CREATE INDEX `luma_api_event_index` ON `luma_api_event` (`event_id`);--> statement-breakpoint
CREATE INDEX `luma_sync_history` ON `luma_sync_run` (`source_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `luma_webhook_receipt_recent` ON `luma_webhook_receipt` (`webhook_id`,`received_at`);