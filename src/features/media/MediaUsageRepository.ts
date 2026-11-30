import "server-only";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  anyTrue,
  asUuid,
  jsonText,
  matchesPattern,
  rawRows,
  splitPart,
  typedNull,
} from "@engine";
import { cmsContent, cmsRevision, cmsVariant } from "@schema/cms";
import { eventManager } from "@schema/events";
import { mediaUsage } from "@schema/media";
import { mediaAlbum, mediaAlbumRevision } from "@schema/media-albums";
import { partner } from "@schema/partners";
import { project } from "@schema/projects";
import type { DatabaseExecutor } from "@/core/authorization/AuthorizationService";
import { collectionPage } from "@/core/collections";
import type { MediaUsageDestination, MediaUsageQuery } from "./media_usage";

type Access = {
  albums: boolean;
  website: boolean;
  events: boolean;
  projects: boolean;
  directory: boolean;
  managesEvents: boolean;
};
// Raw MariaDB rows report booleans as 0 or 1.
const flag = z.union([
  z.boolean(),
  z.literal(0).transform(() => false),
  z.literal(1).transform(() => true),
]);
const candidate = z.object({
  kind: z.enum([
    "album",
    "page",
    "appearance",
    "event-directory",
    "project",
    "profile",
  ]),
  source_id: z.string().nullable(),
  event_id: z.uuid().nullable(),
  locale: z.enum(["en", "fr", "lb"]).nullable(),
  title: z.string(),
  published: flag,
  retained: flag,
});
const uuidPattern =
  "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";
// `key` is reserved in MariaDB.
const key = sql.identifier("key");

/** Resolve and group all retained references in the database before paging destinations. */
export class MediaUsageRepository {
  async page(
    tx: DatabaseExecutor,
    organizationId: string,
    actorId: string,
    assetId: string,
    input: MediaUsageQuery,
    access: Access,
  ) {
    const checkpointPrefix = `cms-checkpoint:${actorId}:`;
    const ownerKey = sql`owner_key`;
    const source = sql`
      with raw_refs as (
        select owner_key, published, ${splitPart(ownerKey, ":", 1)} as family,
          case when ${splitPart(ownerKey, ":", 1)} = 'cms-checkpoint'
            then case when left(owner_key, char_length(${checkpointPrefix})) = ${checkpointPrefix}
              then substr(owner_key, char_length(${checkpointPrefix}) + 1) end
            else ${splitPart(ownerKey, ":", 2)} end as reference
        from ${mediaUsage}
        where organization_id = ${organizationId} and asset_id = ${assetId}
      ), refs as (
        select raw_refs.*, case when ${matchesPattern(sql`reference`, uuidPattern)}
          then ${asUuid(sql`reference`)} end as reference_id from raw_refs
      ), resolved as (
        select concat('album:', a.id) as ${key}, 'album' as kind,
          a.id as source_id, ${typedNull("uuid")} as event_id, ${typedNull("text")} as locale,
          left(coalesce(${jsonText(sql`ar.data`, "title")}, 'Photo album'), 160) as title, r.published
        from refs r join ${mediaAlbum} a on a.id = r.reference_id
          and a.organization_id = ${organizationId}
        join ${mediaAlbumRevision} ar on ar.id = a.draft_revision_id
        where r.family = 'album'
        union all
        select concat('page:', v.id), 'page', c.id, c.event_id, v.locale,
          draft.title, r.published
        from refs r join ${cmsRevision} retained on retained.id = r.reference_id
        join ${cmsVariant} v on v.id = retained.variant_id and v.organization_id = ${organizationId}
        join ${cmsContent} c on c.id = v.content_id and c.organization_id = ${organizationId}
        join ${cmsRevision} draft on draft.id = v.draft_revision_id
        where r.family = 'cms-revision'
        union all
        select concat('page:', v.id), 'page', c.id, c.event_id, v.locale,
          draft.title, r.published
        from refs r join ${cmsVariant} v on v.id = r.reference_id and v.organization_id = ${organizationId}
        join ${cmsContent} c on c.id = v.content_id and c.organization_id = ${organizationId}
        join ${cmsRevision} draft on draft.id = v.draft_revision_id
        where r.family in ('cms', 'cms-checkpoint')
        union all
        select concat('appearance:', reference), 'appearance', null, null, reference,
          concat('Website appearance (', reference, ')'), published
        from refs where family = 'cms-site' and reference in ('en', 'fr', 'lb')
        union all
        select concat('event-directory:', reference), 'event-directory', null, null, reference,
          concat('Events directory (', reference, ')'), published
        from refs where family = 'event-directory' and reference in ('en', 'fr', 'lb')
        union all
        select concat('project:', p.id), 'project', p.id, null, null,
          left(coalesce(${jsonText(sql`p.draft`, "title")}, 'Project'), 160), r.published
        from refs r join ${project} p on p.id = r.reference_id and p.organization_id = ${organizationId}
        where r.family = 'project'
        union all
        select 'profile', 'profile', null, null, null, 'Community directory profiles', r.published
        from refs r join ${partner} p on p.id = r.reference_id and p.organization_id = ${organizationId}
        where r.family = 'partner'
      ), destinations as (
        select ${key}, kind, source_id, event_id, locale, title,
          ${anyTrue(sql`published`)} as published, ${anyTrue(sql`not published`)} as retained
        from resolved r where
          (kind = 'album' and ${access.albums}) or
          (kind = 'appearance' and ${access.website}) or
          (kind = 'event-directory' and ${access.events} and ${access.website}) or
          (kind = 'project' and ${access.projects}) or
          (kind = 'profile' and ${access.directory}) or
          (kind = 'page' and ((event_id is null and ${access.website}) or
            (event_id is not null and ${access.events} and (${access.managesEvents} or exists (
              select 1 from ${eventManager} assignment
              where assignment.organization_id = ${organizationId}
                and assignment.event_id = r.event_id and assignment.user_id = ${actorId}
            )))))
        group by ${key}, kind, source_id, event_id, locale, title
      )`;
    const [count] = await rawRows<unknown>(
      tx,
      sql`${source} select count(*) as total from destinations`,
    );
    const total = z
      .object({ total: z.coerce.number().int().nonnegative() })
      .parse(count).total;
    const page = collectionPage(total, input.page, input.pageSize);
    const rows = await rawRows<unknown>(
      tx,
      sql`${source}
      select kind, source_id, event_id, locale, title, published, retained
      from destinations order by ${key} limit ${input.pageSize} offset ${(page - 1) * input.pageSize}`,
    );
    const destinations: MediaUsageDestination[] = z
      .array(candidate)
      .parse(rows)
      .map((row) => ({
        href:
          row.kind === "album"
            ? `/admin/media/albums?album=${row.source_id}`
            : row.kind === "page"
              ? row.event_id
                ? `/admin/events/${row.event_id}/page/${row.source_id}?locale=${row.locale}`
                : `/admin/website/${row.source_id}?locale=${row.locale}`
              : row.kind === "project"
                ? `/admin/projects/${row.source_id}`
                : row.kind === "appearance"
                  ? `/admin/website?locale=${row.locale}&tab=appearance`
                  : row.kind === "event-directory"
                    ? `/admin/events?tab=directory&locale=${row.locale}`
                    : "/admin/partners",
        title: row.title,
        kind:
          row.kind === "appearance" || row.kind === "event-directory"
            ? "website"
            : row.kind,
        published: row.published,
        retained: row.retained,
      }));
    return { destinations, total, page, pageSize: input.pageSize };
  }
}
