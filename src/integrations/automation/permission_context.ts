import { scopeDefinitions, type AutomationScope } from "./scopes";

export function readOnlyScopes(scopes: readonly string[]) {
  return scopes.every(
    (scope) =>
      scope.endsWith(":read") ||
      [
        "media:inspect",
        "files:download",
        "website:preview",
        "offline_access",
      ].includes(scope),
  );
}

const privateReads = new Set([
  "members:read",
  "responses:read",
  "registrations:read",
  "guests:read",
  "files:download",
  "integrations:read",
]);

/**
 * What is ticked when a person first reviews an app that asked for everything:
 * reading the club's own content. Changes, publishing and private records of
 * people are theirs to add.
 */
export function starterScopes(scopes: readonly string[]) {
  return scopes.filter(
    (scope) => readOnlyScopes([scope]) && !privateReads.has(scope),
  );
}

/** Describe the issued grant, never the registration's larger permission limit. */
export function permissionContext(scopes: readonly AutomationScope[]) {
  const grantedScopes = [...new Set(scopes)];
  return {
    grantedScopes,
    accessMode: readOnlyScopes(grantedScopes)
      ? ("read-only" as const)
      : ("read-write" as const),
    permissions: grantedScopes.map((scope) => ({
      scope,
      label: scopeDefinitions[scope].label,
    })),
  };
}

/** Many grants read better by area: `website: read, write, publish`. */
function byArea(scopes: readonly string[]) {
  const areas = new Map<string, string[]>();
  for (const scope of scopes) {
    const [area, action] = scope.split(":");
    areas.set(area!, [...(areas.get(area!) ?? []), action ?? ""]);
  }
  return [...areas]
    .map(([area, actions]) => `${area}: ${actions.join(", ")}`)
    .join("; ");
}

export function permissionInstructions(scopes: readonly AutomationScope[]) {
  const { accessMode, permissions } = permissionContext(scopes);
  const granted =
    permissions.length > 12
      ? `${byArea(permissions.map(({ scope }) => scope))} (written area:action)`
      : permissions
          .map(({ scope, label }) => `${scope} (${label})`)
          .join("; ") || "none";
  return `This connection has ${accessMode} access. Granted permissions: ${granted}. Only these grants apply; actions allowed in connection settings are not grants until approved. Call automation_capabilities to check enabled features before acting. Current staff and record permissions are checked on every call.`;
}
