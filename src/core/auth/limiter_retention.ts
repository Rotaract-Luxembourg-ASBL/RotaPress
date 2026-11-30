import type { BetterAuthPlugin } from "better-auth";
import { longestLimiterWindow } from "@/core/RequestLimiter";

/**
 * Better Auth's database rate-limit storage deletes every row of the shared
 * rate-limit table that is older than its longest rule window, each time one of
 * its windows resets. Application limits keep their rows in that table, so a
 * one-minute cleanup would silently cut an hourly or daily application window to
 * a minute. This rule matches no request; it only declares the longest
 * application window to that cleanup.
 */
export const limiterRetention = {
  id: "rotapress-limiter-retention",
  rateLimit: [
    { window: longestLimiterWindow, max: 1, pathMatcher: () => false },
  ],
} satisfies BetterAuthPlugin;
