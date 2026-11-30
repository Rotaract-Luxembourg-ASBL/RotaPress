-- Protected history for the website, event, purchase, form and automation slices.
-- Guard triggers reject changes from every account except the migrator that defined
-- them, matching the PostgreSQL runtime REVOKEs. Append-only entry and draw history
-- rejects updates from every account; deletes are allowed only to the migrator inside
-- an explicit content-reset session (PostgreSQL resets with TRUNCATE, which bypasses
-- row triggers; MariaDB TRUNCATE commits implicitly, so its reset deletes in a transaction).
CREATE TRIGGER `cms_revision_update_guard` BEFORE UPDATE ON `cms_revision` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `cms_revision_delete_guard` BEFORE DELETE ON `cms_revision` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `media_album_revision_update_guard` BEFORE UPDATE ON `media_album_revision` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `media_album_revision_delete_guard` BEFORE DELETE ON `media_album_revision` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `event_revision_update_guard` BEFORE UPDATE ON `event_revision` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `event_revision_delete_guard` BEFORE DELETE ON `event_revision` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `event_package_revision_update_guard` BEFORE UPDATE ON `event_package_revision` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `event_package_revision_delete_guard` BEFORE DELETE ON `event_package_revision` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `event_prize_revision_update_guard` BEFORE UPDATE ON `event_prize_revision` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `event_prize_revision_delete_guard` BEFORE DELETE ON `event_prize_revision` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `event_draw_slot_update_guard` BEFORE UPDATE ON `event_draw_slot` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `luma_purchase_identity_update_guard` BEFORE UPDATE ON `luma_purchase_identity` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `luma_purchase_identity_delete_guard` BEFORE DELETE ON `luma_purchase_identity` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `luma_purchase_order_update_guard` BEFORE UPDATE ON `luma_purchase_order` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `luma_purchase_order_delete_guard` BEFORE DELETE ON `luma_purchase_order` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `luma_purchase_refresh_delete_guard` BEFORE DELETE ON `luma_purchase_refresh` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `form_version_update_guard` BEFORE UPDATE ON `form_version` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `form_version_delete_guard` BEFORE DELETE ON `form_version` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `automation_import_update_guard` BEFORE UPDATE ON `automation_import` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `automation_import_delete_guard` BEFORE DELETE ON `automation_import` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `event_entry_update_history` BEFORE UPDATE ON `event_entry` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Entry history is append-only';
END;
--> statement-breakpoint
CREATE TRIGGER `event_entry_delete_history` BEFORE DELETE ON `event_entry` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) OR COALESCE(@rotapress_content_reset, '') <> 'confirmed' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Entry history is append-only';
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `event_entry_review_update_history` BEFORE UPDATE ON `event_entry_review` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Entry history is append-only';
END;
--> statement-breakpoint
CREATE TRIGGER `event_entry_review_delete_history` BEFORE DELETE ON `event_entry_review` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) OR COALESCE(@rotapress_content_reset, '') <> 'confirmed' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Entry history is append-only';
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `event_draw_update_history` BEFORE UPDATE ON `event_draw` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Draw history is append-only';
END;
--> statement-breakpoint
CREATE TRIGGER `event_draw_delete_history` BEFORE DELETE ON `event_draw` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) OR COALESCE(@rotapress_content_reset, '') <> 'confirmed' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Draw history is append-only';
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `event_draw_result_update_history` BEFORE UPDATE ON `event_draw_result` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Draw history is append-only';
END;
--> statement-breakpoint
CREATE TRIGGER `event_draw_result_delete_history` BEFORE DELETE ON `event_draw_result` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) OR COALESCE(@rotapress_content_reset, '') <> 'confirmed' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Draw history is append-only';
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `event_draw_review_update_history` BEFORE UPDATE ON `event_draw_review` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Draw history is append-only';
END;
--> statement-breakpoint
CREATE TRIGGER `event_draw_review_delete_history` BEFORE DELETE ON `event_draw_review` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) OR COALESCE(@rotapress_content_reset, '') <> 'confirmed' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Draw history is append-only';
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `event_draw_slot_release` BEFORE DELETE ON `event_draw_slot` FOR EACH ROW
BEGIN
  IF (SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) OR COALESCE(@rotapress_content_reset, '') <> 'confirmed') AND NOT EXISTS (
    SELECT 1 FROM `event_draw_review` r WHERE r.`draw_id` = OLD.`draw_id`
      AND r.`event_id` = OLD.`event_id` AND r.`organization_id` = OLD.`organization_id`
      AND r.`operation` = 'cancel'
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Void the draw before releasing a prize reservation';
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `event_package_source_identity` BEFORE UPDATE ON `event_package_source` FOR EACH ROW
BEGIN
  IF NOT (NEW.`id` <=> OLD.`id` AND NEW.`event_id` <=> OLD.`event_id`
      AND NEW.`organization_id` <=> OLD.`organization_id` AND NEW.`url` <=> OLD.`url`) THEN
    SIGNAL SQLSTATE '23000' SET MESSAGE_TEXT = 'Package booking source identity is immutable', MYSQL_ERRNO = 4025;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `luma_purchase_refresh_observation` BEFORE UPDATE ON `luma_purchase_refresh` FOR EACH ROW
BEGIN
  IF OLD.`status` <> 'running' OR NEW.`status` NOT IN ('succeeded', 'failed') OR NOT (
    NEW.`id` <=> OLD.`id` AND
    NEW.`guest_id` <=> OLD.`guest_id` AND
    NEW.`source_id` <=> OLD.`source_id` AND
    NEW.`event_id` <=> OLD.`event_id` AND
    NEW.`organization_id` <=> OLD.`organization_id` AND
    NEW.`request_id` <=> OLD.`request_id` AND
    NEW.`version` <=> OLD.`version` AND
    NEW.`mode` <=> OLD.`mode` AND
    NEW.`recipient_email` <=> OLD.`recipient_email` AND
    NEW.`source_version` <=> OLD.`source_version` AND
    NEW.`api_version` <=> OLD.`api_version` AND
    NEW.`connection_id` <=> OLD.`connection_id` AND
    NEW.`connection_version` <=> OLD.`connection_version` AND
    NEW.`guest_observed_at` <=> OLD.`guest_observed_at` AND
    NEW.`started_at` <=> OLD.`started_at`
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Completed purchase observations and their scope are immutable';
  END IF;
END;
