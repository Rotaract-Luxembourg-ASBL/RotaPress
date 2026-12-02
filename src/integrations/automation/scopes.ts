import { z } from "zod";
import { automationTransport } from "./availability_schemas";
import { sourceRuleSchema, storedSourceRulesSchema } from "./source_rules";
import type { Capability } from "@/core/authorization/AuthorizationService";
import {
  scopeDefinitions,
  type AutomationScope,
} from "@/core/authorization/automation_scopes";
export {
  scopeDefinitions,
  type AutomationScope,
} from "@/core/authorization/automation_scopes";

/**
 * The granted actions the holder's current role still backs. A connection never
 * outlives a demotion: an action whose capability its holder lost is no longer
 * part of the credential, in discovery and on every call.
 */
export function currentlyHeldScopes(
  scopes: readonly AutomationScope[],
  capabilities: readonly Capability[],
): AutomationScope[] {
  return scopes.filter((scope) =>
    capabilities.includes(scopeDefinitions[scope].capability),
  );
}

export const automationScopeSchema = z.enum(
  Object.keys(scopeDefinitions) as [AutomationScope, ...AutomationScope[]],
);
export const connectionInput = z.strictObject({
  transport: automationTransport.default("rest"),
  name: z.string().trim().min(2).max(80),
  scopes: z
    .array(automationScopeSchema)
    .min(1)
    .max(Object.keys(scopeDefinitions).length),
  expiresIn: z.int().min(300).max(28800).default(3600),
  sourceOrigins: z.array(sourceRuleSchema).max(5).default([]),
});
export const connectionMetadata = z.strictObject({
  purpose: z.literal("rotapress-automation-v1"),
  // Previously shared keys retain REST access only. MCP requires its own grant.
  transport: automationTransport.default("rest"),
  sessionId: z.string().min(1),
  organizationId: z.uuid(),
  sourceOrigins: storedSourceRulesSchema,
});
