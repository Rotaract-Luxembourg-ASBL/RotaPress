"use client";

import Link from "next/link";
import type { UpdateWorkspace } from "@/core/installation/UpdateService";
import type { BackupWorkspace } from "@/core/installation/BackupService";
import {
  appStatusTones,
  appStatusWords,
  appsInUse,
  emailStatus,
  googleStatus,
  type AppStatus,
} from "@/integrations/ui/app-registry";
import { useAppSignals } from "@/integrations/ui/use-app-signals";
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

/** An app's state in the words and colour the Settings home uses. */
function appState(status: AppStatus | undefined): State {
  return status
    ? {
        text: status.text ?? appStatusWords[status.kind],
        tone: appStatusTones[status.kind],
      }
    : undefined;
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
  const signals = useAppSignals();
  // Updates and backups exist only for prebuilt releases on shared Node hosting.
  const updates = useResource<UpdateWorkspace>(
    settings ? "/api/admin/settings/updates" : null,
  );
  const backups = useResource<BackupWorkspace>(
    settings ? "/api/admin/settings/backup" : null,
  );
  const features = Object.values(me.features);
  const sender =
    signals.email?.connections.find((item) => item.isDefault)?.senderEmail ??
    signals.email?.server.senderEmail;
  const update = updates.data?.supported ? updates.data : undefined;
  return (
    <>
      <PageHeading
        title="Settings"
        description="Everything about how your club's website runs, in one place."
      />
      {!settings && !apps && (
        <Notice kind="info">
          Only an owner or administrator can change settings. Ask one of them if
          something here needs to change.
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
                    href: "/admin/settings/features",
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
                    state: appState(emailStatus(signals.email)),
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
                    state: appState(googleStatus(signals.google)),
                  },
                ]
              : []),
          ]}
        />
        <SettingsGroup
          title="Apps"
          rows={
            apps
              ? [
                  {
                    href: "/admin/integrations",
                    label: "Apps",
                    description:
                      "Luma, AI assistants (MCP), calendar sync and more",
                    icon: "plug",
                    // Counted once every app's state has loaded, so it never jumps.
                    state: signals.loaded
                      ? {
                          text: `${appsInUse(signals)} in use`,
                          tone: "neutral",
                        }
                      : undefined,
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
