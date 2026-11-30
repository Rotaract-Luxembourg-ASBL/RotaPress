import { IntegrationPage } from "@/integrations/automation/ui/integration-page";
export const metadata = { title: "Other apps (API)" };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  return (
    <IntegrationPage transport="rest" initialTab={(await searchParams).tab} />
  );
}
