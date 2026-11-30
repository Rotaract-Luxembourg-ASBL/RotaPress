import { z } from "zod";
export const automationTransport = z.enum(["rest", "mcp"]);
export type AutomationTransport = z.infer<typeof automationTransport>;
export type AutomationAvailabilityState = {
  kind: AutomationTransport;
  enabled: boolean;
  version: number;
};
export const availabilityChange = z.strictObject({
  kind: automationTransport,
  enabled: z.boolean(),
  expectedVersion: z.int().nonnegative(),
  confirmed: z.literal(true),
});
