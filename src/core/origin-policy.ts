const appProtocolPaths = new Set([
  "/api/mcp",
  "/api/auth/oauth2/token",
  "/api/auth/oauth2/revoke",
  "/api/auth/oauth2/register",
]);

/**
 * Endpoints AI apps call from their own servers or pages: the MCP endpoint and
 * the OAuth token, revocation and registration endpoints. None of them reads a
 * cookie, so they are open to other origins; everything else under /api is not.
 */
export function appProtocolPath(pathname: string): boolean {
  return appProtocolPaths.has(pathname);
}

/** What a response from such an endpoint tells a browser-based app. */
export const appProtocolCors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers":
    "WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version",
} as const;

export const appProtocolPreflight = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, mcp-method, mcp-name, last-event-id",
  "Access-Control-Max-Age": "600",
  "Cache-Control": "no-store",
} as const;

/** CORS does not replace authorization; this is a browser transport boundary. */
export function permittedBrowserOrigin(
  origin: string | null,
  configuredUrl: string,
): boolean {
  if (!origin || origin === "null") return false;
  try {
    return origin === new URL(configuredUrl).origin;
  } catch {
    return false;
  }
}
