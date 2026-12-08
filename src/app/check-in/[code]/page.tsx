import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { services } from "@/composition/services";
import { getActor } from "@/core/auth/actor";
import { DomainError } from "@/core/DomainError";
import { cmsLocaleSchema, emptyCmsData } from "@/features/cms/cms_schemas";
import { checkInCodeSchema } from "@/features/events/check_in_schemas";
import { CmsPublicPage } from "@/ui/cms-public-page";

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
  let target: { destination: string } | null = null;
  try {
    await services.limiter.consume("check-in-scan", actor.userId, 60);
    target = await services.checkIn.resolve(actor, code.data);
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    if (error.code === "RATE_LIMITED") return <TooManyScans />;
  }
  if (!target) notFound();
  redirect(target.destination);
}

async function TooManyScans() {
  const club = await services.organization.publicIdentity();
  const locale = cmsLocaleSchema.parse(club?.locale ?? "en");
  return (
    <CmsPublicPage
      club={club}
      site={await services.cms.publicSite(locale)}
      showTitle={false}
      page={{
        id: "check-in-busy",
        kind: "page",
        locale,
        title: "Too many scans",
        slug: "",
        description: "",
        socialImageId: null,
        data: emptyCmsData,
        sections: {},
      }}
      beforeContent={
        <section className="cms-block cms-page-intro">
          <h1>Too many scans</h1>
          <p>Wait a minute, then scan the code again.</p>
        </section>
      }
    />
  );
}
