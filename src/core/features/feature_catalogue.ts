import { z } from "zod";

export const featureKeySchema = z.enum([
  "forms",
  "events",
  "calendar",
  "projects",
  "member_portal",
]);
export type FeatureKey = z.infer<typeof featureKeySchema>;
export type FeatureFlags = Record<FeatureKey, boolean>;
export type FeatureState = {
  key: FeatureKey;
  enabled: boolean;
  version: number;
};

export const featureCatalogue = {
  projects: {
    name: "Projects",
    description:
      "Showcase volunteering, community initiatives and the difference your club makes.",
    href: "/admin/projects",
  },
  calendar: {
    name: "Calendar",
    description:
      "Manage calendars, recurring schedules, event feeds and opt-in reminders.",
    href: "/admin/calendar",
  },
  forms: {
    name: "Forms",
    description:
      "Build contact and membership forms, collect private responses and manage notifications.",
    href: "/admin/forms",
  },
  events: {
    name: "Events",
    description:
      "Manage event pages, registration, event forms and guest access in dedicated workspaces.",
    href: "/admin/events",
  },
  member_portal: {
    name: "Member portal",
    description:
      "Give members a club account page for their bookings, forms, details and membership.",
    href: "/membership",
  },
} satisfies Record<
  FeatureKey,
  {
    name: string;
    description: string;
    href: string;
  }
>;

export const featureChangeSchema = z.strictObject({
  key: featureKeySchema,
  enabled: z.boolean(),
  expectedVersion: z.number().int().min(0),
  confirmed: z.literal(true),
});

/** Presentation only. Services enforce the same current state on the server. */
export function featureForCapability(capability: string): FeatureKey | null {
  if (capability.startsWith("forms.") || capability.startsWith("submissions."))
    return "forms";
  if (capability.startsWith("events.")) return "events";
  if (capability.startsWith("calendar.")) return "calendar";
  return null;
}
