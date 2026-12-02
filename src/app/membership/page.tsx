import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MembershipPage } from "@/ui/membership-page";
import { PublishedSiteShell } from "@/ui/published-site-shell";
import { services } from "@/composition/services";

export const metadata: Metadata = {
  title: "Member portal",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function Membership() {
  // The member APIs refuse too; hiding the page alone is not the boundary.
  if (
    (await services.installation.isComplete()) &&
    !(await services.authorization.features.installed()).member_portal
  )
    notFound();
  const club = await services.organization.publicIdentity();
  return (
    <PublishedSiteShell>
      <MembershipPage club={club} />
    </PublishedSiteShell>
  );
}
