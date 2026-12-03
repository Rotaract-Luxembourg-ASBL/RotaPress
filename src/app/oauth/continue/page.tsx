import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { OAuthConsentPage } from "@/integrations/automation/oauth/consent-page";
import {
  decodePendingOAuth,
  pendingOAuthCookie,
} from "@/integrations/automation/oauth/pending";
import { resumeAppRequest } from "@/integrations/automation/oauth/handoff";

export const metadata = {
  title: "Review AI connection",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};
export const dynamic = "force-dynamic";

/** Public handoff; the consent service validates identity, ownership and signed state. */
export default async function Page() {
  const pending = decodePendingOAuth(
    (await cookies()).get(pendingOAuthCookie)?.value,
  );
  // An app that named itself waited for this sign-in: start its request again.
  const resume = resumeAppRequest(pending);
  if (resume) redirect(resume);
  return <OAuthConsentPage signedQuery={pending} />;
}
