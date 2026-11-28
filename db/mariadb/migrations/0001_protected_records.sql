CREATE TRIGGER `audit_entry_update_guard` BEFORE UPDATE ON `audit_entry` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `audit_entry_delete_guard` BEFORE DELETE ON `audit_entry` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `installation_insert_guard` BEFORE INSERT ON `installation` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `installation_delete_guard` BEFORE DELETE ON `installation` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `owner_recovery_insert_guard` BEFORE INSERT ON `owner_recovery` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `owner_recovery_delete_guard` BEFORE DELETE ON `owner_recovery` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `content_generation_update_guard` BEFORE UPDATE ON `content_generation` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `content_generation_delete_guard` BEFORE DELETE ON `content_generation` FOR EACH ROW
BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER `organization_content_generation` AFTER INSERT ON `organization` FOR EACH ROW
INSERT INTO `content_generation` (`organization_id`, `generation`) VALUES (
  NEW.`id`,
  LOWER(CONCAT_WS('-',
    HEX(RANDOM_BYTES(4)),
    HEX(RANDOM_BYTES(2)),
    CONCAT('4', SUBSTRING(HEX(RANDOM_BYTES(2)), 2)),
    CONCAT(HEX(8 + (ASCII(RANDOM_BYTES(1)) >> 6)), SUBSTRING(HEX(RANDOM_BYTES(2)), 2)),
    HEX(RANDOM_BYTES(6))))
);
