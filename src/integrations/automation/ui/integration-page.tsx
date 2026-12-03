import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getActor } from "@/core/auth/actor";
import { services } from "@/composition/services";
import { config } from "@/core/config";
import { operationCatalogue, contractVersion } from "../catalogue";
import type { AutomationTransport } from "../availability_schemas";
import { AutomationWorkspace } from "./automation-workspace";
import { AiAssistants } from "./ai-assistants";
import { transportNames } from "./transport-status";
import "./workspace.css";
import "../oauth/connections.css";
import "@/app/admin/integrations/automation/docs/docs.css";

type Catalogue = ReturnType<typeof operationCatalogue>;

export async function IntegrationPage({
  transport,
  initialTab,
  initialSection,
}: {
  transport: AutomationTransport;
  initialTab?: string;
  initialSection?: string;
}) {
  const actor = await getActor(await headers());
  if (!actor) redirect(`/sign-in?next=/admin/integrations/${transport}`);
  const access = await services.authorization.optional(actor);
  if (!access?.capabilities.includes("integrations.manage"))
    return (
      <section className="panel">
        <h1>{transportNames[transport].page}</h1>
        <p>Only an owner or administrator can manage connected apps.</p>
      </section>
    );
  const shared = {
    // The generated schemas are not plain objects; a page receives plain data.
    operations: JSON.parse(JSON.stringify(operationCatalogue())) as Catalogue,
    version: contractVersion,
    origin: new URL(config.APP_URL).origin,
    owner: access.capabilities.includes("ownership.manage"),
  };
  return transport === "mcp" ? (
    <AiAssistants
      {...shared}
      initialTab={initialTab}
      initialSection={initialSection}
    />
  ) : (
    <AutomationWorkspace {...shared} initialTab={initialTab} />
  );
}
