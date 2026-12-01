import type { GoogleAuthSettings } from "@/core/auth/google_auth_schemas";
import type { FeatureFlags } from "@/core/features/feature_catalogue";
import type { AutomationAvailabilityState } from "@/integrations/automation/availability_schemas";
import type { EmailWorkspace } from "@/integrations/email/email_schemas";
import type { LumaAvailabilityDto } from "@/integrations/luma/luma_schemas";
import type { IconName } from "@/ui/icon";

/*
 * The apps RotaPress ships with. This is a catalogue of built-in connections,
 * not a plugin store: nothing here installs or runs third-party code. Adding an
 * app means one entry below plus the app's own page.
 */

export const appCategories = {
  email: "Email",
  "sign-in": "Sign-in",
  events: "Events",
  ai: "AI assistants",
  notifications: "Notifications",
  developers: "For developers",
} as const;
export type AppCategory = keyof typeof appCategories;

/**
 * What a club can see about an app, in the words the catalogue uses.
 * "connected" means a working connection (a verified sender, Google set up);
 * "on" means only that a switch is on.
 */
export type AppStatus =
  | { kind: "connected"; text?: string }
  | { kind: "on"; text?: string }
  | { kind: "off"; text?: string }
  | { kind: "not-set-up"; text?: string }
  | { kind: "ready"; text?: string };

export const appStatusWords: Record<AppStatus["kind"], string> = {
  connected: "Connected",
  on: "Turned on",
  off: "Turned off",
  "not-set-up": "Not set up",
  ready: "Ready to use",
};

/** Badge colours: only a working connection is green; nothing here is an alarm. */
export const appStatusTones = {
  connected: "success",
  on: "neutral",
  off: "neutral",
  "not-set-up": "neutral",
  ready: "neutral",
} as const satisfies Record<AppStatus["kind"], string>;

/** The main action that follows from an app's status. */
export const appActions: Record<AppStatus["kind"], string> = {
  connected: "Open",
  on: "Open",
  off: "Turn on",
  "not-set-up": "Set up",
  ready: "Open",
};

/** Live facts the catalogue reads; each is undefined until loaded or when not allowed. */
export type AppSignals = {
  features: FeatureFlags;
  email?: EmailWorkspace;
  google?: GoogleAuthSettings;
  luma?: LumaAvailabilityDto;
  automation?: AutomationAvailabilityState[];
};

export type AppEntry = {
  id: string;
  name: string;
  /** One plain sentence on what the app does for the club. */
  summary: string;
  category: AppCategory;
  icon: IconName;
  href: string;
  /** Where "Turn on" leads when the app is off, if not its own page. */
  turnOnHref?: string;
  /** Extra words people may search for. */
  keywords: string;
  status: (signals: AppSignals) => AppStatus | undefined;
};

/** How email is being sent, in the words the Email sending page uses. */
export function emailStatus(data: EmailWorkspace | undefined) {
  if (!data) return undefined;
  const selected = data.connections.find((item) => item.isDefault);
  if (selected)
    return data.remoteEnabled
      ? ({ kind: "connected", text: "Ready" } as const)
      : ({ kind: "off", text: "Sending is off" } as const);
  if (!data.server.provider)
    return { kind: "not-set-up", text: "Needs setup" } as const;
  if (!data.server.ready)
    return { kind: "off", text: "Sending is off" } as const;
  return data.server.provider === "development"
    ? ({ kind: "not-set-up", text: "Test mode" } as const)
    : ({ kind: "connected", text: "Ready" } as const);
}

export function googleStatus(data: GoogleAuthSettings | undefined) {
  if (!data) return undefined;
  if (data.enabled) return { kind: "connected", text: "On" } as const;
  return data.configured
    ? ({ kind: "off", text: "Saved, off" } as const)
    : ({ kind: "not-set-up" } as const);
}

function transport(kind: "mcp" | "rest") {
  return ({ automation }: AppSignals): AppStatus | undefined => {
    const item = automation?.find((entry) => entry.kind === kind);
    if (!item) return undefined;
    return item.enabled ? { kind: "on" } : { kind: "off" };
  };
}

/** A built-in tool that lives inside a feature: usable whenever the feature is on. */
function insideFeature(feature: keyof FeatureFlags) {
  return ({ features }: AppSignals): AppStatus =>
    features[feature] ? { kind: "ready" } : { kind: "off" };
}

export const featureSettingsHref = "/admin/settings/features";

export const apps: readonly AppEntry[] = [
  {
    id: "email",
    name: "Email sending",
    summary:
      "Send sign-in codes, form alerts and event emails from your club's own address.",
    category: "email",
    icon: "mail",
    href: "/admin/integrations/email",
    keywords: "smtp resend sender templates mail",
    status: ({ email }) => emailStatus(email),
  },
  {
    id: "google",
    name: "Google sign-in",
    summary: "Let members and volunteers sign in with their Google account.",
    category: "sign-in",
    icon: "user",
    href: "/admin/integrations/google",
    keywords: "google workspace oauth login",
    status: ({ google }) => googleStatus(google),
  },
  {
    id: "luma",
    name: "Luma",
    summary: "Add Luma registration links to your events and bring guests in.",
    category: "events",
    icon: "ticket",
    href: "/admin/integrations/luma",
    keywords: "lu.ma registration tickets guests",
    status: ({ luma }) =>
      luma ? (luma.enabled ? { kind: "on" } : { kind: "off" }) : undefined,
  },
  {
    id: "calendar-sync",
    name: "Calendar sync",
    summary:
      "Show events from Google Calendar, Outlook or Apple Calendar on your club calendar.",
    category: "events",
    icon: "calendar",
    href: "/admin/calendar",
    turnOnHref: featureSettingsHref,
    keywords: "ics ical feed import subscription google outlook apple",
    status: insideFeature("calendar"),
  },
  {
    id: "mcp",
    name: "AI assistants (MCP)",
    summary:
      "Let ChatGPT, Claude or another assistant help with your content, within the limits you choose.",
    category: "ai",
    icon: "spark",
    href: "/admin/integrations/mcp",
    keywords: "mcp chatgpt claude ai model context protocol",
    status: transport("mcp"),
  },
  {
    id: "form-notifications",
    name: "Form notifications",
    summary:
      "Tell a spreadsheet or chat tool when a form gets a new response. Set up on each form.",
    category: "notifications",
    icon: "forms",
    href: "/admin/forms",
    turnOnHref: featureSettingsHref,
    keywords: "webhook responses zapier make spreadsheet slack",
    status: insideFeature("forms"),
  },
  {
    id: "rest",
    name: "Other apps (API)",
    summary:
      "Give scripts and other software an access key to work with your club's content.",
    category: "developers",
    icon: "plug",
    href: "/admin/integrations/rest",
    keywords: "rest api access key token developer automation",
    status: transport("rest"),
  },
];

/** Apps whose state is loaded and that are connected or switched on. */
export function appsInUse(signals: AppSignals) {
  return apps.filter((app) => {
    const kind = app.status(signals)?.kind;
    return kind === "connected" || kind === "on";
  }).length;
}
