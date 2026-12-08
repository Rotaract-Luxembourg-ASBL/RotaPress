import { EventWorkspace } from "@/features/events/ui/event-workspace";
import { z } from "zod";
import { cmsLocaleSchema } from "@/features/cms/cms_schemas";
export default async function EventPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    tab?: string;
    page?: string;
    locale?: string;
    attendee?: string;
  }>;
}) {
  const attendee = z.uuid().safeParse((await searchParams).attendee);
  return (
    <EventWorkspace
      id={(await params).id}
      initialTab={(await searchParams).tab ?? "overview"}
      initialPageId={(await searchParams).page}
      initialLocale={cmsLocaleSchema.parse((await searchParams).locale ?? "en")}
      initialAttendee={attendee.success ? attendee.data : undefined}
    />
  );
}
