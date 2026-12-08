import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { services } from "@/composition/services";
import { getActor } from "@/core/auth/actor";
import { DomainError } from "@/core/DomainError";
import { checkInCodeSchema } from "@/features/events/check_in_schemas";

export const metadata: Metadata = {
  title: "Check-in",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

/**
 * A booking's QR code opens here. Event staff who may manage the event's
 * responses go on to that person in the event's check-in list; everyone else,
 * and every unknown code, gets the ordinary "page unavailable".
 */
export default async function CheckInScan({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const code = checkInCodeSchema.safeParse((await params).code);
  if (!code.success) notFound();
  const actor = await getActor(await headers());
  if (!actor) redirect(`/sign-in?next=/check-in/${code.data}`);
  let target: { eventId: string; registrationId: string } | null = null;
  try {
    await services.limiter.consume("check-in-scan", actor.userId, 60);
    target = await services.checkIn.resolve(actor, code.data);
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
  }
  if (!target) notFound();
  redirect(
    `/admin/events/${target.eventId}?tab=check-in&attendee=${target.registrationId}`,
  );
}
