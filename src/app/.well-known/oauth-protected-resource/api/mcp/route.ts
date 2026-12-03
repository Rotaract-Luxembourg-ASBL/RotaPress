import {
  automationIssuer,
  automationResource,
} from "@/core/auth/automation_oauth";
export function GET() {
  return Response.json(
    {
      resource: automationResource,
      resource_name: "RotaPress AI & API",
      authorization_servers: [automationIssuer],
      // No scope list on purpose: what a connection may do is decided by the
      // person who owns it, so an app that sends no scope gets that selection.
      // The authorization server lists every action; a request for more than
      // the connection allows is narrowed to it.
      bearer_methods_supported: ["header"],
    },
    {
      headers: {
        "Cache-Control": "public, max-age=300",
        "Access-Control-Allow-Origin": "*",
      },
    },
  );
}
