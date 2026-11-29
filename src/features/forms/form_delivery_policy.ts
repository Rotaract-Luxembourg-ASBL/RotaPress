import { sql, type SQL } from "drizzle-orm";
import { clubEvent, eventModule } from "@schema/events";
import { clubFeature } from "@schema/features";

// These fragments use the configured form alias in each eligibility query. They are
// written in SQL that PostgreSQL and MariaDB share; `key` is reserved in MariaDB.
const key = sql.identifier("key");

export const eventDeliveryAllowed = (
  reviewedAt: SQL,
) => sql`(configured.event_id is null or exists (
  select 1 from ${clubEvent} e where e.id = configured.event_id and e.organization_id = configured.organization_id
    and e.archived_at is null and e.cancelled_at is null and e.published is not null
    and not exists (select 1 from (select 'website' as module_key union all select 'forms'
      union all select 'registration') required
      where (required.module_key <> 'registration' or configured.kind = 'registration')
      and not exists (select 1 from ${eventModule} m where m.event_id = e.id
        and m.organization_id = e.organization_id and m.${key} = required.module_key and m.state = 'enabled'
        and (m.last_disabled_at is null or m.last_disabled_at < ${reviewedAt})))
))`;

export const featureDeliveryAllowed = (reviewedAt: SQL) => sql`not exists (
  select 1 from ${clubFeature} f where f.organization_id = configured.organization_id
  and (f.${key} = 'forms' or (f.${key} = 'events' and configured.event_id is not null))
  and (not f.enabled or f.last_disabled_at >= ${reviewedAt})
)`;
