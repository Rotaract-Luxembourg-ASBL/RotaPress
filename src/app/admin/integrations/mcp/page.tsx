import { IntegrationPage } from "@/integrations/automation/ui/integration-page";
export const metadata = { title: "AI assistants (MCP)" };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  return (
    <IntegrationPage transport="mcp" initialTab={(await searchParams).tab} />
  );
}
