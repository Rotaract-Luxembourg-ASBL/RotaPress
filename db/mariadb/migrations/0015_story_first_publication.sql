ALTER TABLE `cms_variant` ADD `first_published_at` datetime(3);--> statement-breakpoint
-- Pages published before this column existed take their earliest recorded
-- publication, or the live version's save time when no record remains.
UPDATE `cms_variant` AS `variant`
SET `first_published_at` = LEAST(
  COALESCE(
    (SELECT min(`entry`.`created_at`) FROM `audit_entry` AS `entry`
      WHERE `entry`.`organization_id` = `variant`.`organization_id`
        AND `entry`.`action` = 'cms.published'
        AND `entry`.`target_id` = `variant`.`content_id`),
    (SELECT `revision`.`created_at` FROM `cms_revision` AS `revision`
      WHERE `revision`.`id` = `variant`.`published_revision_id`)
  ),
  COALESCE(
    (SELECT `revision`.`created_at` FROM `cms_revision` AS `revision`
      WHERE `revision`.`id` = `variant`.`published_revision_id`),
    (SELECT min(`entry`.`created_at`) FROM `audit_entry` AS `entry`
      WHERE `entry`.`organization_id` = `variant`.`organization_id`
        AND `entry`.`action` = 'cms.published'
        AND `entry`.`target_id` = `variant`.`content_id`)
  )
);
