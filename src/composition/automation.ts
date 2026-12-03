import "server-only";
import { db } from "@/infrastructure/database/client";
import { AutomationAccess } from "@/integrations/automation/AutomationAccess";
import { ContentImportService } from "@/integrations/automation/ContentImportService";
import { ReferenceWebsiteClient } from "@/integrations/automation/ReferenceWebsiteClient";
import { services } from "./services";
import { OAuthConnections } from "@/integrations/automation/oauth/OAuthConnections";
import { OAuthAccess } from "@/integrations/automation/oauth/OAuthAccess";
import { AutomationAvailability } from "@/integrations/automation/AutomationAvailability";
import type { AutomationTransport } from "@/integrations/automation/availability_schemas";
import { AuditRepository } from "@/core/audit/AuditRepository";
import { StaffConnections } from "@/integrations/automation/StaffConnections";
import { AppConnections } from "@/integrations/automation/oauth/app_connections";
import { AppDocuments } from "@/integrations/automation/oauth/app_identity";
import { ReferenceHttpTransport } from "@/integrations/automation/ReferenceWebsiteClient";

export const automationAvailability = new AutomationAvailability(
  db,
  services.authorization,
);

export const appConnections = new AppConnections(
  db,
  services.authorization,
  services.limiter,
);
/** Client documents of apps that use an https address as their client ID. */
export const appDocuments = new AppDocuments(
  new ReferenceHttpTransport(undefined, "application/json"),
);
export const oauthConnections = new OAuthConnections(
  db,
  services.authorization,
  services.limiter,
  automationAvailability,
  appConnections,
);
export const oauthAccess = new OAuthAccess(
  oauthConnections,
  services.authorization,
  services.limiter,
);

export const automationAccess = new AutomationAccess(
  db,
  services.authorization,
  services.limiter,
  oauthAccess,
);
export const staffConnections = new StaffConnections(
  db,
  services.authorization,
);
export const contentImports = new ContentImportService(
  db,
  services.authorization,
  services.cms,
);
const sources = new ReferenceWebsiteClient();

/** Only private export bytes accept the originating connection's transport.
 * General REST operations still reject MCP credentials. Authentication verifies
 * the token's stored transport, current grant, session and availability as usual.
 */
export function automationExportContext(request: Request) {
  const bearer = request.headers.get("authorization") ?? "";
  return automationContext(
    request,
    /^Bearer (?:rpo_|rp_mcp_)/u.test(bearer) ? "mcp" : "rest",
  );
}

export async function automationContext(
  request: Request,
  transport: AutomationTransport,
) {
  await automationAvailability.requireEnabled(transport);
  const authenticate = async (consumeQuota: boolean) => {
    const principal = await automationAccess.authenticate(request, {
      transport,
      consumeQuota,
    });
    await automationAvailability.requireEnabled(
      transport,
      principal.organizationId,
    );
    return principal;
  };
  const principal = await authenticate(true);
  return {
    services,
    principal,
    recordActivity: principal.keyId.startsWith("oauth:")
      ? (operation: string, outcome: "succeeded" | "failed") =>
          new AuditRepository().record(db, {
            organizationId: principal.organizationId,
            actorUserId: principal.actor.userId,
            targetId: principal.keyId,
            action: `automation.tool.${outcome}.${operation}`,
          })
      : undefined,
    reauthorize: () => authenticate(false),
    imports: contentImports,
    sources,
  };
}
