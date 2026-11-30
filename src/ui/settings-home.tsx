"use client";

import Link from "next/link";
import type { GoogleAuthSettings } from "@/core/auth/google_auth_schemas";
import type { UpdateWorkspace } from "@/core/installation/UpdateService";
import type { BackupWorkspace } from "@/core/installation/BackupService";
import type { AutomationAvailabilityState } from "@/integrations/automation/availability_schemas";
import type { EmailWorkspace } from "@/integrations/email/email_schemas";
import type { LumaAvailabilityDto } from "@/integrations/luma/luma_schemas";
import { useCurrentUser } from "./admin-shell";
import { useResource } from "./api";
import { StatusBadge } from "./collection";
import { Icon, type IconName } from "./icon";
import { Notice, PageHeading } from "./primitives";
import type { SettingsTone } from "./settings-widgets";

type State = { text: string; tone: SettingsTone } | undefined;

type Row = {
  href: string;
  label: string;
  description: string;
  icon: IconName;
  state?: State;
};

const on: State = { text: "On", tone: "success" };
const off: State = { text: "Off", tone: "neutral" };

/** How email is being sent, in the words the Email sending page uses. */
export function emailState(data: EmailWorkspace | undefined): State {
  if (!data) return undefined;
  const selected = data.connections.find((item) => item.isDefault);
  if (selected)
    return data.remoteEnabled
      ? { text: "Ready", tone: "success" }
      : { text: "Sending is off", tone: "warning" };
  if (!data.server.provider) return { text: "Needs setup", tone: "warning" };
  if (!data.server.ready) return { text: "Sending is off", tone: "warning" };
  return data.server.provider === "development"
    ? { text: "Test mode", tone: "neutral" }
    : { text: "Ready", tone: "success" };
}

export function googleState(data: GoogleAuthSettings | undefined): State {
  if (!data) return undefined;
  if (data.enabled) return on;
  return data.configured
    ? { text: "Saved, off", tone: "neutral" }
    : { text: "Not set up", tone: "neutral" };
}

function SettingsGroup({ title, rows }: { title: string; rows: Row[] }) {
  if (!rows.length) return null;
  return (
    <section className="settings-group" aria-label={title}>
      <h2>{title}</h2>
      <ul>
        {rows.map((row) => (
          <li key={row.href}>
            <Link href={row.href} className="settings-link">
              <span className="settings-link-icon" aria-hidden="true">
                <Icon name={row.icon} />
              </span>
              <span className="settings-link-main">
                <span className="settings-link-copy">
                  <strong>{row.label}</strong>
                  <span>{row.description}</span>
                </span>
                {row.state && (
                  <StatusBadge tone={row.state.tone}>
                    {row.state.text}
                  </StatusBadge>
                )}
              </span>
              <Icon name="next" className="settings-link-arrow" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Settings home: every setting has one page, grouped by what the club wants to do. */
export function SettingsHome() {
  const me = useCurrentUser();
  const settings = me.capabilities.includes("settings.manage");
  const apps = me.capabilities.includes("integrations.manage");
  const email = useResource<EmailWorkspace>(
    apps ? "/api/admin/integrations/email" : null,
  );
  const google = useResource<GoogleAuthSettings>(
    apps ? "/api/admin/integrations/google" : null,
  );
  const luma = useResource<LumaAvailabilityDto>(
    apps ? "/api/admin/integrations/luma" : null,
  );
  const automation = useResource<{ items: AutomationAvailabilityState[] }>(
    apps ? "/api/admin/integrations/automation/availability" : null,
  );
  // Updates and backups exist only for prebuilt releases on shared Node hosting.
  const updates = useResource<UpdateWorkspace>(
    settings ? "/api/admin/settings/updates" : null,
  );
  const backups = useResource<BackupWorkspace>(
    settings ? "/api/admin/settings/backup" : null,
  );
  const transport = (kind: "mcp" | "rest"): State => {
    const item = automation.data?.items.find((entry) => entry.kind === kind);
    return item ? (item.enabled ? on : off) : undefined;
  };
  const features = Object.values(me.features);
  const sender =
    email.data?.connections.find((item) => item.isDefault)?.senderEmail ??
    email.data?.server.senderEmail;
  const update = updates.data?.supported ? updates.data : undefined;
  return (
    <>
      <PageHeading
        title="Settings"
        description="Everything about how your club's website runs, in one place."
      />
      {!settings && !apps && (
        <Notice kind="info">
          Only an owner or administrator can change settings. Ask one of them
          if something here needs to change.
        </Notice>
      )}
      <div className="settings-home">
        <SettingsGroup
          title="Your club"
          rows={[
            ...(settings
              ? [
                  {
                    href: "/admin/settings?tab=general",
                    label: "Club details",
                    description: "Name, description, language and time zone",
                    icon: "members" as const,
                  },
                ]
              : []),
            ...(apps
              ? [
                  {
                    href: "/admin/integrations",
                    label: "Features",
                    description:
                      "Turn Events, Forms, Calendar and Projects on or off",
                    icon: "overview" as const,
                    state: {
                      text: `${features.filter(Boolean).length} of ${features.length} on`,
                      tone: "neutral" as const,
                    },
                  },
                ]
              : []),
          ]}
        />
        <SettingsGroup
          title="Your website"
          rows={
            settings
              ? [
                  {
                    href: "/admin/settings?tab=domains",
                    label: "Web address",
                    description: "Use your own domain name for the website",
                    icon: "globe",
                  },
                  ...(me.capabilities.includes("cms.edit")
                    ? [
                        {
                          href: "/admin/website?tab=appearance",
                          label: "Look, menus and search",
                          description:
                            "Logo, colors, menus and search results live in Website",
                          icon: "website" as const,
                        },
                      ]
                    : []),
                ]
              : []
          }
        />
        <SettingsGroup
          title="Email"
          rows={
            apps
              ? [
                  {
                    href: "/admin/integrations/email",
                    label: "Email sending",
                    description: sender
                      ? `Emails are sent from ${sender}`
                      : "Who your emails come from and how they look",
                    icon: "mail",
                    state: emailState(email.data),
                  },
                ]
              : []
          }
        />
        <SettingsGroup
          title="Sign-in"
          rows={[
            ...(settings
              ? [
                  {
                    href: "/admin/settings?tab=security",
                    label: "Sign-in options",
                    description: "How members and staff sign in",
                    icon: "shield" as const,
                  },
                ]
              : []),
            ...(apps
              ? [
                  {
                    href: "/admin/integrations/google",
                    label: "Google sign-in",
                    description: "Let people sign in with their Google account",
                    icon: "user" as const,
                    state: googleState(google.data),
                  },
                ]
              : []),
          ]}
        />
        <SettingsGroup
          title="Connect other apps"
          rows={
            apps
              ? [
                  {
                    href: "/admin/integrations/luma",
                    label: "Luma",
                    description: "Registration links and guests from Luma",
                    icon: "ticket",
                    state: luma.data
                      ? luma.data.enabled
                        ? on
                        : off
                      : undefined,
                  },
                  {
                    href: "/admin/integrations/mcp",
                    label: "AI assistants",
                    description:
                      "Let ChatGPT, Claude or another assistant help with your content",
                    icon: "spark",
                    state: transport("mcp"),
                  },
                  {
                    href: "/admin/integrations/rest",
                    label: "Other apps (API)",
                    description: "Access keys for scripts and other software",
                    icon: "plug",
                    state: transport("rest"),
                  },
                ]
              : []
          }
        />
        <SettingsGroup
          title="Updates and backups"
          rows={[
            ...(update
              ? [
                  {
                    href: "/admin/settings?tab=updates",
                    label: "Updates",
                    description: `RotaPress ${update.version} is installed`,
                    icon: "refresh" as const,
                    state: update.running
                      ? { text: "Updating", tone: "warning" as const }
                      : update.available
                        ? { text: "Update available", tone: "warning" as const }
                        : undefined,
                  },
                ]
              : []),
            ...(backups.data?.supported
              ? [
                  {
                    href: "/admin/settings?tab=backups",
                    label: "Backups",
                    description: "Back up now and download a copy",
                    icon: "archive" as const,
                  },
                ]
              : []),
          ]}
        />
      </div>
    </>
  );
}
