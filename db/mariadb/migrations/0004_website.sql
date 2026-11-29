CREATE TABLE `cms_editor_checkpoint` (
	`actor_id` varchar(255) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`content_id` varchar(36) NOT NULL,
	`variant_id` varchar(36) NOT NULL,
	`base_revision_id` varchar(36) NOT NULL,
	`document` json NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `cms_editor_checkpoint_actor_id_variant_id_pk` PRIMARY KEY(`actor_id`,`variant_id`),
	CONSTRAINT `cms_editor_checkpoint_version` CHECK(`cms_editor_checkpoint`.`version` > 0)
);
--> statement-breakpoint
CREATE TABLE `cms_page_placement` (
	`content_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`parent_id` varchar(36),
	`position` int NOT NULL DEFAULT 0,
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `cms_page_placement_content_id` PRIMARY KEY(`content_id`),
	CONSTRAINT `cms_page_not_own_parent` CHECK(`cms_page_placement`.`parent_id` is null or `cms_page_placement`.`parent_id` <> `cms_page_placement`.`content_id`),
	CONSTRAINT `cms_page_placement_version` CHECK(`cms_page_placement`.`version` > 0 and `cms_page_placement`.`position` >= 0)
);
--> statement-breakpoint
CREATE TABLE `cms_content` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`kind` varchar(32) NOT NULL,
	`event_id` varchar(36),
	`module_key` varchar(32),
	`archived_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`active_event_id` varchar(36) GENERATED ALWAYS AS (case when `archived_at` is null then `event_id` end) STORED,
	CONSTRAINT `cms_content_id` PRIMARY KEY(`id`),
	CONSTRAINT `cms_content_id_org` UNIQUE(`id`,`organization_id`),
	CONSTRAINT `cms_event_module_page` UNIQUE(`active_event_id`,`module_key`),
	CONSTRAINT `cms_event_scope` CHECK(`cms_content`.`event_id` is null and `cms_content`.`module_key` is null or `cms_content`.`event_id` is not null and `cms_content`.`module_key` is not null and `cms_content`.`kind` = 'page'),
	CONSTRAINT `cms_content_kind` CHECK(`cms_content`.`kind` in ('page','section','header','footer'))
);
--> statement-breakpoint
CREATE TABLE `cms_revision` (
	`id` varchar(36) NOT NULL,
	`variant_id` varchar(36) NOT NULL,
	`title` longtext NOT NULL,
	`slug` longtext NOT NULL,
	`description` longtext NOT NULL DEFAULT '',
	`social_image_id` varchar(36),
	`data` json NOT NULL,
	`created_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `cms_revision_id` PRIMARY KEY(`id`),
	CONSTRAINT `cms_revision_id_variant` UNIQUE(`id`,`variant_id`)
);
--> statement-breakpoint
CREATE TABLE `cms_site` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`locale` varchar(8) NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`draft` json NOT NULL,
	`published` json,
	`previous_appearance` json,
	`events_directory_draft` json,
	`events_directory_published` json,
	`events_directory_version` int NOT NULL DEFAULT 0,
	CONSTRAINT `cms_site_id` PRIMARY KEY(`id`),
	CONSTRAINT `cms_site_organization_locale` UNIQUE(`organization_id`,`locale`),
	CONSTRAINT `cms_site_locale` CHECK(`cms_site`.`locale` in ('en','fr','lb')),
	CONSTRAINT `cms_site_version` CHECK(`cms_site`.`version` > 0),
	CONSTRAINT `cms_site_events_directory_version` CHECK(`cms_site`.`events_directory_version` >= 0)
);
--> statement-breakpoint
CREATE TABLE `cms_variant` (
	`id` varchar(36) NOT NULL,
	`content_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`locale` varchar(8) NOT NULL,
	`draft_revision_id` varchar(36),
	`published_revision_id` varchar(36),
	`publication_version` int NOT NULL DEFAULT 0,
	`published_slug` varchar(255),
	`home_ever_published` boolean NOT NULL DEFAULT false,
	CONSTRAINT `cms_variant_id` PRIMARY KEY(`id`),
	CONSTRAINT `cms_variant_content_locale` UNIQUE(`content_id`,`locale`),
	CONSTRAINT `cms_variant_schedule_scope` UNIQUE(`id`,`content_id`,`organization_id`),
	CONSTRAINT `cms_variant_published_slug` UNIQUE(`organization_id`,`locale`,`published_slug`),
	CONSTRAINT `cms_variant_locale` CHECK(`cms_variant`.`locale` in ('en','fr','lb')),
	CONSTRAINT `cms_variant_slug_publication` CHECK(`cms_variant`.`published_slug` is null or `cms_variant`.`published_revision_id` is not null)
);
--> statement-breakpoint
CREATE TABLE `site_domain` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`hostname` varchar(255) NOT NULL,
	`event_id` varchar(36),
	`challenge` longtext NOT NULL,
	`verified_at` datetime(3),
	`last_checked_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `site_domain_id` PRIMARY KEY(`id`),
	CONSTRAINT `site_domain_host` UNIQUE(`hostname`)
);
--> statement-breakpoint
CREATE TABLE `cms_preview` (
	`id` varchar(36) NOT NULL,
	`content_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`session_id` varchar(255) NOT NULL,
	`payload` json NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	CONSTRAINT `cms_preview_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `event_revision` (
	`id` varchar(36) NOT NULL,
	`event_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`event_version` int NOT NULL,
	`action` varchar(32) NOT NULL,
	`fields` json NOT NULL,
	`pages` json NOT NULL,
	`created_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `event_revision_id` PRIMARY KEY(`id`),
	CONSTRAINT `event_revision_action` CHECK(`event_revision`.`action` in ('created','saved','published','restored','baseline'))
);
--> statement-breakpoint
CREATE TABLE `media_album` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`draft_revision_id` varchar(36),
	`published_revision_id` varchar(36),
	`version` int NOT NULL DEFAULT 1,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `media_album_id` PRIMARY KEY(`id`),
	CONSTRAINT `media_album_scope` UNIQUE(`id`,`organization_id`),
	CONSTRAINT `media_album_version_positive` CHECK(`media_album`.`version` > 0)
);
--> statement-breakpoint
CREATE TABLE `media_album_revision` (
	`id` varchar(36) NOT NULL,
	`album_id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`data` json NOT NULL,
	`created_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `media_album_revision_id` PRIMARY KEY(`id`),
	CONSTRAINT `media_album_revision_scope` UNIQUE(`id`,`album_id`,`organization_id`)
);
--> statement-breakpoint
CREATE TABLE `media_album_usage` (
	`organization_id` varchar(36) NOT NULL,
	`owner_key` varchar(255) NOT NULL,
	`album_id` varchar(36) NOT NULL,
	`published` boolean NOT NULL DEFAULT false,
	CONSTRAINT `media_album_usage_organization_id_owner_key_album_id_pk` PRIMARY KEY(`organization_id`,`owner_key`,`album_id`)
);
--> statement-breakpoint
CREATE TABLE `media_upload_session` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`actor_user_id` varchar(255) NOT NULL,
	`request_id` varchar(36) NOT NULL,
	`input_hash` longtext NOT NULL,
	`input` json NOT NULL,
	`size` int NOT NULL,
	`chunk_size` int NOT NULL DEFAULT 4194304,
	`chunks` json NOT NULL DEFAULT ('{}'),
	`status` varchar(32) NOT NULL DEFAULT 'uploading',
	`asset_id` varchar(36),
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `media_upload_session_id` PRIMARY KEY(`id`),
	CONSTRAINT `media_upload_request` UNIQUE(`organization_id`,`request_id`),
	CONSTRAINT `media_upload_size` CHECK(`media_upload_session`.`size` > 0 and `media_upload_session`.`size` <= 524288000),
	CONSTRAINT `media_upload_chunk_size` CHECK(`media_upload_session`.`chunk_size` in (65536,4194304)),
	CONSTRAINT `media_upload_hash` CHECK(`media_upload_session`.`input_hash` regexp '^[a-f0-9]{64}$'),
	CONSTRAINT `media_upload_status` CHECK(`media_upload_session`.`status` in ('uploading','complete','cancelled'))
);
--> statement-breakpoint
CREATE TABLE `automation_media_upload` (
	`organization_id` varchar(36) NOT NULL,
	`request_id` varchar(36) NOT NULL,
	`actor_user_id` varchar(255) NOT NULL,
	`input_hash` longtext NOT NULL,
	`asset_id` varchar(36) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `automation_media_upload_organization_id_request_id_pk` PRIMARY KEY(`organization_id`,`request_id`),
	CONSTRAINT `automation_media_upload_hash` CHECK(`automation_media_upload`.`input_hash` regexp '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE `media_asset` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`storage_key` varchar(255) NOT NULL,
	`storage_driver` varchar(32) NOT NULL DEFAULT 'local',
	`visibility` varchar(32) NOT NULL DEFAULT 'private',
	`uploader_id` varchar(255) NOT NULL,
	`kind` varchar(32) NOT NULL DEFAULT 'image',
	`mime_type` varchar(64) NOT NULL DEFAULT 'image/webp',
	`original_name` longtext NOT NULL,
	`size` int NOT NULL,
	`width` int,
	`height` int,
	`title` longtext NOT NULL DEFAULT '',
	`alt` longtext NOT NULL DEFAULT '',
	`caption` longtext NOT NULL DEFAULT '',
	`tags` json NOT NULL DEFAULT ('[]'),
	`collection` longtext NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `media_asset_id` PRIMARY KEY(`id`),
	CONSTRAINT `media_asset_storage_key_unique` UNIQUE(`storage_key`),
	CONSTRAINT `media_asset_scope` UNIQUE(`id`,`organization_id`),
	CONSTRAINT `media_asset_visibility` CHECK(`media_asset`.`visibility` in ('private','public')),
	CONSTRAINT `media_asset_driver` CHECK(`media_asset`.`storage_driver` = 'local'),
	CONSTRAINT `media_asset_mime` CHECK(`media_asset`.`kind` = 'image' and `media_asset`.`mime_type` = 'image/webp' or `media_asset`.`kind` = 'document' and `media_asset`.`mime_type` = 'application/pdf' or `media_asset`.`kind` = 'audio' and `media_asset`.`mime_type` in ('audio/mpeg','audio/mp4') or `media_asset`.`kind` = 'video' and `media_asset`.`mime_type` in ('video/mp4','video/webm')),
	CONSTRAINT `media_asset_size` CHECK(`media_asset`.`size` > 0 and `media_asset`.`size` <= case `media_asset`.`kind` when 'image' then 5242880 when 'document' then 26214400 when 'audio' then 104857600 when 'video' then 524288000 else 0 end),
	CONSTRAINT `media_asset_pixels` CHECK(`media_asset`.`kind` in ('image','video') and `media_asset`.`width` is not null and `media_asset`.`height` is not null and `media_asset`.`width` > 0 and `media_asset`.`height` > 0 and `media_asset`.`width` * `media_asset`.`height` <= 20000000 or `media_asset`.`kind` in ('document','audio') and `media_asset`.`width` is null and `media_asset`.`height` is null)
);
--> statement-breakpoint
CREATE TABLE `media_usage` (
	`organization_id` varchar(36) NOT NULL,
	`owner_key` varchar(255) NOT NULL,
	`asset_id` varchar(36) NOT NULL,
	`published` boolean NOT NULL DEFAULT false,
	CONSTRAINT `media_usage_organization_id_owner_key_asset_id_pk` PRIMARY KEY(`organization_id`,`owner_key`,`asset_id`)
);
--> statement-breakpoint
CREATE TABLE `partner` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`draft` json NOT NULL,
	`published` json,
	`previous` json,
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `partner_id` PRIMARY KEY(`id`),
	CONSTRAINT `partner_version_positive` CHECK(`partner`.`version` > 0)
);
--> statement-breakpoint
CREATE TABLE `project` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`slug` varchar(180) NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`draft` json NOT NULL,
	`published` json,
	`archived` boolean NOT NULL DEFAULT false,
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `project_id` PRIMARY KEY(`id`),
	CONSTRAINT `project_organization_slug` UNIQUE(`organization_id`,`slug`),
	CONSTRAINT `project_version_positive` CHECK(`project`.`version` > 0),
	CONSTRAINT `project_slug` CHECK(`project`.`slug` regexp '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(`project`.`slug`) <= 180),
	CONSTRAINT `project_archived_private` CHECK(`project`.`archived` = 0 or `project`.`published` is null)
);
--> statement-breakpoint
CREATE TABLE `cms_publication_job` (
	`id` varchar(36) NOT NULL,
	`organization_id` varchar(36) NOT NULL,
	`content_id` varchar(36) NOT NULL,
	`variant_id` varchar(36) NOT NULL,
	`revision_id` varchar(36) NOT NULL,
	`publication_version` int NOT NULL,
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
	`active_variant_id` varchar(36) GENERATED ALWAYS AS (case when `status` in ('pending','processing') then `variant_id` end) STORED,
	CONSTRAINT `cms_publication_job_id` PRIMARY KEY(`id`),
	CONSTRAINT `cms_publication_request` UNIQUE(`organization_id`,`request_id`),
	CONSTRAINT `cms_publication_active` UNIQUE(`active_variant_id`),
	CONSTRAINT `cms_publication_status` CHECK(`cms_publication_job`.`status` in ('pending','processing','succeeded','cancelled','failed')),
	CONSTRAINT `cms_publication_attempts` CHECK(`cms_publication_job`.`attempts` between 0 and 3),
	CONSTRAINT `cms_publication_version` CHECK(`cms_publication_job`.`publication_version` >= 0),
	CONSTRAINT `cms_publication_lease` CHECK(`cms_publication_job`.`status` = 'processing' and `cms_publication_job`.`lease_token` is not null and `cms_publication_job`.`lease_expires_at` is not null or `cms_publication_job`.`status` <> 'processing' and `cms_publication_job`.`lease_token` is null and `cms_publication_job`.`lease_expires_at` is null),
	CONSTRAINT `cms_publication_completion` CHECK(`cms_publication_job`.`status` in ('pending','processing') = (`cms_publication_job`.`finished_at` is null))
);
--> statement-breakpoint
ALTER TABLE `cms_editor_checkpoint` ADD CONSTRAINT `cms_editor_checkpoint_actor_id_user_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_editor_checkpoint` ADD CONSTRAINT `cms_editor_checkpoint_variant_scope` FOREIGN KEY (`variant_id`,`content_id`,`organization_id`) REFERENCES `cms_variant`(`id`,`content_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_editor_checkpoint` ADD CONSTRAINT `cms_editor_checkpoint_revision_scope` FOREIGN KEY (`base_revision_id`,`variant_id`) REFERENCES `cms_revision`(`id`,`variant_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_page_placement` ADD CONSTRAINT `cms_page_placement_content_scope` FOREIGN KEY (`content_id`,`organization_id`) REFERENCES `cms_content`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_page_placement` ADD CONSTRAINT `cms_page_placement_parent_scope` FOREIGN KEY (`parent_id`,`organization_id`) REFERENCES `cms_content`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_content` ADD CONSTRAINT `cms_content_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_content` ADD CONSTRAINT `cms_content_event_module_scope` FOREIGN KEY (`event_id`,`module_key`,`organization_id`) REFERENCES `event_module`(`event_id`,`key`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_revision` ADD CONSTRAINT `cms_revision_variant_id_cms_variant_id_fk` FOREIGN KEY (`variant_id`) REFERENCES `cms_variant`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_revision` ADD CONSTRAINT `cms_revision_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_site` ADD CONSTRAINT `cms_site_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_variant` ADD CONSTRAINT `cms_variant_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_variant` ADD CONSTRAINT `cms_variant_content_org` FOREIGN KEY (`content_id`,`organization_id`) REFERENCES `cms_content`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_variant` ADD CONSTRAINT `cms_variant_draft_revision_scope` FOREIGN KEY (`draft_revision_id`,`id`) REFERENCES `cms_revision`(`id`,`variant_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_variant` ADD CONSTRAINT `cms_variant_published_revision_scope` FOREIGN KEY (`published_revision_id`,`id`) REFERENCES `cms_revision`(`id`,`variant_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_domain` ADD CONSTRAINT `site_domain_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `site_domain` ADD CONSTRAINT `site_domain_event_scope` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_preview` ADD CONSTRAINT `cms_preview_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_preview` ADD CONSTRAINT `cms_preview_content_scope` FOREIGN KEY (`content_id`,`organization_id`) REFERENCES `cms_content`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_revision` ADD CONSTRAINT `event_revision_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `event_revision` ADD CONSTRAINT `event_revision_event_scope` FOREIGN KEY (`event_id`,`organization_id`) REFERENCES `event`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_album` ADD CONSTRAINT `media_album_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_album` ADD CONSTRAINT `media_album_draft_revision_scope` FOREIGN KEY (`draft_revision_id`,`id`,`organization_id`) REFERENCES `media_album_revision`(`id`,`album_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_album` ADD CONSTRAINT `media_album_published_revision_scope` FOREIGN KEY (`published_revision_id`,`id`,`organization_id`) REFERENCES `media_album_revision`(`id`,`album_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_album_revision` ADD CONSTRAINT `media_album_revision_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_album_revision` ADD CONSTRAINT `media_album_revision_album_scope` FOREIGN KEY (`album_id`,`organization_id`) REFERENCES `media_album`(`id`,`organization_id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_album_usage` ADD CONSTRAINT `media_album_usage_album_scope` FOREIGN KEY (`album_id`,`organization_id`) REFERENCES `media_album`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_upload_session` ADD CONSTRAINT `media_upload_session_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_upload_session` ADD CONSTRAINT `media_upload_session_actor_user_id_user_id_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `automation_media_upload` ADD CONSTRAINT `automation_media_upload_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `automation_media_upload` ADD CONSTRAINT `automation_media_upload_actor_user_id_user_id_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_asset` ADD CONSTRAINT `media_asset_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_asset` ADD CONSTRAINT `media_asset_uploader_id_user_id_fk` FOREIGN KEY (`uploader_id`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_usage` ADD CONSTRAINT `media_usage_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_usage` ADD CONSTRAINT `media_usage_asset_scope` FOREIGN KEY (`asset_id`,`organization_id`) REFERENCES `media_asset`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `partner` ADD CONSTRAINT `partner_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `project` ADD CONSTRAINT `project_organization_id_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_publication_job` ADD CONSTRAINT `cms_publication_job_requested_by_user_id_fk` FOREIGN KEY (`requested_by`) REFERENCES `user`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_publication_job` ADD CONSTRAINT `cms_publication_job_content_scope` FOREIGN KEY (`content_id`,`organization_id`) REFERENCES `cms_content`(`id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_publication_job` ADD CONSTRAINT `cms_publication_job_variant_scope` FOREIGN KEY (`variant_id`,`content_id`,`organization_id`) REFERENCES `cms_variant`(`id`,`content_id`,`organization_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cms_publication_job` ADD CONSTRAINT `cms_publication_job_revision_scope` FOREIGN KEY (`revision_id`,`variant_id`) REFERENCES `cms_revision`(`id`,`variant_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `cms_editor_checkpoint_content` ON `cms_editor_checkpoint` (`organization_id`,`content_id`);--> statement-breakpoint
CREATE INDEX `cms_page_placement_parent` ON `cms_page_placement` (`organization_id`,`parent_id`,`position`);--> statement-breakpoint
CREATE INDEX `cms_event_scope_index` ON `cms_content` (`event_id`,`module_key`);--> statement-breakpoint
CREATE INDEX `cms_revision_variant_created` ON `cms_revision` (`variant_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `site_domain_organization` ON `site_domain` (`organization_id`);--> statement-breakpoint
CREATE INDEX `cms_preview_expiry` ON `cms_preview` (`expires_at`);--> statement-breakpoint
CREATE INDEX `cms_preview_session` ON `cms_preview` (`user_id`,`session_id`);--> statement-breakpoint
CREATE INDEX `event_revision_history` ON `event_revision` (`event_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `media_album_updated` ON `media_album` (`organization_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `media_album_revision_created` ON `media_album_revision` (`album_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `media_album_usage_album` ON `media_album_usage` (`organization_id`,`album_id`);--> statement-breakpoint
CREATE INDEX `media_upload_expiry` ON `media_upload_session` (`expires_at`);--> statement-breakpoint
CREATE INDEX `media_asset_organization_created` ON `media_asset` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `media_usage_asset` ON `media_usage` (`organization_id`,`asset_id`);--> statement-breakpoint
CREATE INDEX `partner_organization` ON `partner` (`organization_id`);--> statement-breakpoint
CREATE INDEX `project_organization_updated` ON `project` (`organization_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `cms_publication_due` ON `cms_publication_job` (`status`,`available_at`);--> statement-breakpoint
CREATE INDEX `cms_publication_history` ON `cms_publication_job` (`variant_id`,`created_at`);