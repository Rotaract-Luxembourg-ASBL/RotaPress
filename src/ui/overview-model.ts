import type { IconName } from "./icon";
import type { Member } from "./api";
import type { InboxMessage } from "@/features/forms/inbox_schemas";
import type { PageRow } from "@/features/cms/cms_workspace_schemas";
import type { FormDto } from "@/features/forms/form_types";
import type { RegistrationSettingsDto } from "@/features/events/registration_schemas";

/*
 * Pure wording for the administration Overview. Everything here is derived from
 * records the person's own workspace reads already returned; nothing is counted
 * or invented on the client.
 */

export type TodoItem = {
  key: string;
  icon: IconName;
  title: string;
  detail?: string;
  href: string;
  action: string;
};

export type ActivityItem = {
  key: string;
  icon: IconName;
  title: string;
  detail: string;
  href: string;
  at: string;
};

export type PendingMember = Member & { createdAt: string };

export function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

/** "Anna Schmit, Luc Weber and 3 more" from the first loaded names. */
export function names(list: string[], total: number, shown = 2) {
  const visible = list.filter(Boolean).slice(0, shown);
  if (!visible.length) return undefined;
  const more = Math.max(0, total - visible.length);
  return more ? `${visible.join(", ")} and ${more} more` : visible.join(", ");
}

/** "Just now", "35 minutes ago", "5 hours ago", "3 days ago", then a date. */
export function when(iso: string, now: number) {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return plural(minutes, "minute") + " ago";
  const hours = Math.round(minutes / 60);
  if (hours < 24) return plural(hours, "hour") + " ago";
  const days = Math.round(hours / 24);
  if (days < 7) return days === 1 ? "Yesterday" : `${days} days ago`;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
  }).format(new Date(iso));
}

/** The same inside a sentence: "46 minutes ago", "yesterday", "on 2 Dec". */
export function whenInline(iso: string, now: number) {
  const text = when(iso, now);
  return /^\d{1,2} [A-Z]/u.test(text) ? `on ${text}` : text.toLowerCase();
}

export function hasUnpublishedPage(page: PageRow) {
  return page.publishedRevisionId !== page.draftRevisionId;
}

export function hasUnpublishedForm(form: FormDto) {
  return (
    !form.archived &&
    form.publishedVersionNumber !== form.draftRevision &&
    (!form.event || form.event.canEdit)
  );
}

/**
 * A clean axis maximum at or above the largest count. Its half, the middle
 * gridline, is always a whole number: 4, 6, 8, 10, 20, 30, 40, 60, 80, 100…
 */
export function niceMax(value: number) {
  if (value <= 4) return 4;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 3, 4, 6, 8, 10].find(
    (factor) => factor * power >= value && (factor * power) % 2 === 0,
  )!;
  return step * power;
}

/** One line under an upcoming event; only for native sign-ups the person may manage. */
export function signUps(
  settings:
    | Pick<
        RegistrationSettingsDto,
        "authority" | "capacity" | "open" | "confirmedCount"
      >
    | undefined,
) {
  if (!settings || settings.authority !== "native") return undefined;
  const count = settings.confirmedCount;
  const taken = `${count} signed up`;
  if (settings.capacity === null)
    return settings.open ? taken : `${taken} · Registration closed`;
  if (count >= settings.capacity) return `Full · ${taken}`;
  const left = `${plural(settings.capacity - count, "place")} left`;
  return settings.open
    ? `${taken} · ${left}`
    : `${taken} · Registration closed`;
}

/** The latest things that happened, newest first, from the loaded workspace reads. */
export function recentActivity(
  {
    messages,
    applicants,
    pages,
    forms,
    skipMembershipResponses,
  }: {
    messages: InboxMessage[];
    applicants: PendingMember[];
    pages: PageRow[];
    forms: FormDto[];
    /** Applications already come from Members, so their form responses would repeat them. */
    skipMembershipResponses: boolean;
  },
  limit = 8,
): ActivityItem[] {
  const items: ActivityItem[] = [];
  const signUps = new Map<string, InboxMessage[]>();
  for (const message of messages) {
    if (message.kind === "registration" && message.eventId) {
      const group = signUps.get(message.eventId) ?? [];
      group.push(message);
      signUps.set(message.eventId, group);
      continue;
    }
    if (message.kind === "membership" && skipMembershipResponses) continue;
    items.push({
      key: `response:${message.id}`,
      icon: "mail",
      title: message.name,
      detail: message.eventTitle
        ? `${message.formTitle} · ${message.eventTitle}`
        : message.formTitle,
      href: `/admin/inbox?response=${message.id}`,
      at: message.receivedAt,
    });
  }
  for (const [eventId, group] of signUps) {
    const [latest] = group;
    items.push({
      key: `signups:${eventId}`,
      icon: "ticket",
      title: latest.eventTitle ?? latest.formTitle,
      detail:
        group.length > 1
          ? `${latest.name} and ${plural(group.length - 1, "other")} signed up`
          : `${latest.name} signed up`,
      href: `/admin/events/${eventId}`,
      at: latest.receivedAt,
    });
  }
  for (const person of applicants)
    items.push({
      key: `applicant:${person.id}`,
      icon: "members",
      title: person.name || person.email,
      detail: "Applied for membership",
      href: "/admin/members?status=pending",
      at: person.createdAt,
    });
  for (const group of editBursts(pages)) {
    const [latest] = group;
    const by = latest.updatedBy ? ` by ${latest.updatedBy}` : "";
    items.push(
      group.length < 3
        ? {
            key: `page:${latest.id}:${latest.locale}`,
            icon: "website",
            title: latest.title,
            detail: `Page edited${by}`,
            href: `/admin/website/${latest.id}?locale=${latest.locale}`,
            at: latest.updatedAt,
          }
        : {
            key: `pages:${latest.id}:${latest.locale}`,
            icon: "website",
            title: `${group.length} pages edited${by}`,
            detail: names(
              group.map((page) => page.title),
              group.length,
              3,
            )!,
            href: "/admin/website?tab=pages",
            at: latest.updatedAt,
          },
    );
    if (group.length < 3)
      for (const page of group.slice(1))
        items.push({
          key: `page:${page.id}:${page.locale}`,
          icon: "website",
          title: page.title,
          detail: `Page edited${by}`,
          href: `/admin/website/${page.id}?locale=${page.locale}`,
          at: page.updatedAt,
        });
  }
  for (const form of forms)
    if (!form.archived && (!form.event || form.event.canEdit))
      items.push({
        key: `form:${form.id}`,
        icon: "forms",
        title: form.draft.title,
        detail: "Form edited",
        href: `/admin/forms/${form.id}`,
        at: form.updatedAt,
      });
  return items
    .filter((item) => Number.isFinite(Date.parse(item.at)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, limit);
}

/**
 * Pages one person saved in one sitting (each within an hour of the next), so
 * applying a template or tidying many pages reads as one line, not a list.
 */
function editBursts(pages: PageRow[]) {
  const sorted = [...pages].sort(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  );
  const groups: PageRow[][] = [];
  for (const page of sorted) {
    const group = groups.at(-1);
    const previous = group?.at(-1);
    if (
      group &&
      previous &&
      previous.updatedBy === page.updatedBy &&
      Date.parse(previous.updatedAt) - Date.parse(page.updatedAt) <= 3_600_000
    )
      group.push(page);
    else groups.push([page]);
  }
  return groups;
}

/** "↑ 12 from the 30 days before", "↓ 3 …", "Same as the 30 days before". */
export function change(current: number, previous: number) {
  const difference = current - previous;
  if (!difference)
    return { text: "Same as the 30 days before", tone: "same" as const };
  return difference > 0
    ? { text: `↑ ${difference} from the 30 days before`, tone: "up" as const }
    : {
        text: `↓ ${-difference} from the 30 days before`,
        tone: "down" as const,
      };
}

/** "16 Nov" for a week or month start given as an ISO date. */
export function shortDate(iso: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(iso));
}
