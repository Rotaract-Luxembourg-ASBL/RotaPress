import { IntegrationPage } from "@/integrations/automation/ui/integration-page";
export const metadata = { title: "AI assistants (MCP)" };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; section?: string }>;
}) {
  const { tab, section } = await searchParams;
  return (
    <IntegrationPage
      transport="mcp"
      initialTab={tab}
      initialSection={section}
    />
  );
}
