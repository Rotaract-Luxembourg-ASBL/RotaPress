"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { DomainSettings } from "./domain-settings";
import { UpdateSettings } from "./update-settings";
import { BackupSettings } from "./backup-settings";
import type { UpdateWorkspace } from "@/core/installation/UpdateService";
import type { BackupWorkspace } from "@/core/installation/BackupService";
import { useEffect, useState, type FormEvent } from "react";
import {
  type AdminSettings,
  errorMessage,
  recentSignInConfirmedEvent,
  request,
  useResource,
} from "./api";
import {
  recentSignInHourChoices,
  recentSignInLabels,
  recentSignInPeriod,
  type RecentSignInHours,
} from "@/core/auth/recent_authentication";
import { useCurrentUser } from "./admin-shell";
import { ClubFields } from "./club-fields";
import { Icon } from "./icon";
import { StaffLoginFields } from "./staff-login-fields";
import { Loading, Notice, PageHeading } from "./primitives";
import { SettingsHome } from "./settings-home";
import {
  CheckList,
  ChoiceCards,
  Disclosure,
  SettingsBack,
} from "./settings-widgets";

function SettingsForm({
  initial,
  panel,
  onDirty,
  onSaved,
}: {
  initial: AdminSettings;
  panel: string;
  onDirty: (dirty: boolean) => void;
  onSaved: () => void;
}) {
  const me = useCurrentUser();
  const [settings, setSettings] = useState(initial);
  const [baseline, setBaseline] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const dirty = JSON.stringify(settings) !== JSON.stringify(baseline);
  useEffect(() => {
    const clear = () => {
      setError(undefined);
      setConfirmed(true);
    };
    window.addEventListener(recentSignInConfirmedEvent, clear);
    return () => window.removeEventListener(recentSignInConfirmedEvent, clear);
  }, []);
  useEffect(() => {
    onDirty(dirty || busy);
    // A form that has closed has nothing left to save.
    return () => onDirty(false);
  }, [dirty, busy, onDirty]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    setConfirmed(false);
    setSaved(false);
    try {
      await request("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify(settings),
      });
      setBaseline(settings);
      setSaved(true);
      onSaved();
      window.dispatchEvent(new Event("club-settings-updated"));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="panel form-stack settings-form"
      onSubmit={submit}
      aria-busy={busy}
    >
      {error && <Notice>{error} Your entered settings are preserved.</Notice>}
      {confirmed && dirty && (
        <Notice kind="info">Confirmed. Choose Save changes again.</Notice>
      )}
      {saved && (
        <Notice kind="success">
          {panel === "security"
            ? "Saved. The new sign-in options apply right away."
            : "Saved. Your website and emails use the new details; the text on published pages is not changed."}
        </Notice>
      )}
      <fieldset className="form-stack" disabled={busy}>
        {panel === "general" && (
          <ClubFields
            grouped
            showBranding={false}
            value={settings}
            onChange={(value) => {
              setSettings({ ...settings, ...value });
              setSaved(false);
            }}
          />
        )}
        {panel === "security" && (
          <>
            <h2>How people sign in</h2>
            <ChoiceCards
              legend="Sign-in method"
              name="staffAuthPolicy"
              value={settings.staffAuthPolicy}
              onChange={(staffAuthPolicy) => {
                setSettings({ ...settings, staffAuthPolicy });
                setSaved(false);
              }}
              options={[
                {
                  value: "email-or-google",
                  label: "Email code or Google",
                  description:
                    "People sign in with a code sent to their email, or with Google when it is turned on.",
                },
                {
                  value: "google",
                  label: "Google only",
                  description: me.googleConfigured
                    ? "Everyone signs in with Google: staff, members and guests. Email codes stop working."
                    : "Available after Google sign-in is set up.",
                  disabled: !me.googleConfigured,
                },
              ]}
            />
            <div className="settings-callout">
              <Icon name="user" />
              <p>
                {me.googleConfigured
                  ? "Google sign-in is set up. Before choosing Google only, sign in with Google yourself so you are not locked out."
                  : "Google sign-in is not set up yet. People sign in with an email code."}
              </p>
              <Link
                className="button button-outline"
                href="/admin/integrations/google"
              >
                {me.googleConfigured
                  ? "Open Google sign-in"
                  : "Set up Google sign-in"}
              </Link>
            </div>
            {me.googleConfigured && (
              <StaffLoginFields
                value={settings.staffLogin}
                onChange={(staffLogin) => {
                  setSettings({ ...settings, staffLogin });
                  setSaved(false);
                }}
              />
            )}
            <RecentSignInChoice
              value={settings.recentSignInHours}
              owner={me.membership?.role === "owner"}
              onChange={(recentSignInHours) => {
                setSettings({ ...settings, recentSignInHours });
                setSaved(false);
              }}
            />
          </>
        )}
      </fieldset>
      <div className="form-actions settings-save">
        <button
          type="submit"
          className="button button-accent"
          disabled={busy || !dirty}
        >
          {busy ? "Saving…" : "Save changes"}
        </button>
        <span className="small muted" role="status">
          {busy
            ? "Saving…"
            : dirty
              ? "Unsaved changes"
              : saved
                ? "All changes saved"
                : "No changes"}
        </span>
      </div>
    </form>
  );
}

const sections = {
  general: {
    title: "Club details",
    description: "Your club's name, description, language and time zone.",
  },
  security: {
    title: "Sign-in options",
    description: "Choose how members and staff sign in.",
  },
  domains: {
    title: "Web address",
    description: "Use your own domain name for the website.",
  },
  updates: {
    title: "Updates",
    description: "Keep RotaPress up to date.",
  },
  backups: {
    title: "Backups",
    description: "Keep a copy of your club's website.",
  },
} as const;
type Section = keyof typeof sections;

const recentSignInNotes: Record<RecentSignInHours, string> = {
  1: "Strictest. Good for shared computers.",
  12: "Recommended. About once a working day.",
  24: "Fewer interruptions on your own devices.",
  168: "Only when you sign in. Sign-ins last a week.",
};

function RecentSignInChoice({
  value,
  owner,
  onChange,
}: {
  value: RecentSignInHours;
  owner: boolean;
  onChange: (value: RecentSignInHours) => void;
}) {
  return (
    <div className="form-stack settings-subsection">
      <h2>Sign in again before sensitive changes</h2>
      <p className="field-help">
        {owner
          ? "Changing roles, backups, connected apps or security settings asks people to confirm it's them this often."
          : "Only the club owner can change how often people confirm it's them."}
      </p>
      <ChoiceCards
        legend="How often to ask"
        name="recentSignInHours"
        value={String(value)}
        disabled={!owner}
        compact
        onChange={(choice) => onChange(Number(choice) as RecentSignInHours)}
        options={recentSignInHourChoices.map((hours) => ({
          value: String(hours),
          label: recentSignInLabels[hours],
          description: recentSignInNotes[hours],
        }))}
      />
    </div>
  );
}

function AccountProtection({ hours }: { hours: RecentSignInHours }) {
  return (
    <section className="panel form-stack">
      <h2>Account protection</h2>
      <CheckList
        items={[
          "Every private action is checked against your current sign-in, role and permissions.",
          `Sensitive changes, such as passwords for connected apps or people's roles, need a sign-in from the last ${recentSignInPeriod(hours)}.`,
          "Other websites cannot use your signed-in session to read or change club data.",
        ]}
      />
      <div className="form-actions">
        <Link
          className="button button-outline"
          href="/sign-in?next=/admin/settings&reauth=1"
        >
          Confirm your identity now
        </Link>
        <span className="small muted">
          Useful before a sensitive change if you signed in a while ago.
        </span>
      </div>
      <Disclosure summary="Technical details">
        <p>
          Requests from other origins are refused (same-origin CORS). Switching
          to a different browser or device, or a different network behind a
          trusted proxy, asks again sooner; browser updates do not. Routine
          edits use your current session.
        </p>
      </Disclosure>
    </section>
  );
}

export function SettingsPanel() {
  const params = useSearchParams();
  const router = useRouter();
  const requested = params.get("tab") ?? "";
  const panel = requested in sections ? (requested as Section) : null;
  const [dirty, setDirty] = useState(false);
  // Updates and backups exist only for prebuilt releases on shared Node hosting.
  const updates = useResource<UpdateWorkspace>(
    panel === "updates" ? "/api/admin/settings/updates" : null,
  );
  const updatesSupported = updates.data?.supported === true;
  const backups = useResource<BackupWorkspace>(
    panel === "backups" ? "/api/admin/settings/backup" : null,
  );
  const backupsSupported = backups.data?.supported === true;
  const {
    data: settings,
    error,
    refresh,
  } = useResource<AdminSettings>(
    panel === "general" || panel === "security" ? "/api/admin/settings" : null,
  );
  if (!panel) return <SettingsHome />;
  return (
    <div className="settings-section">
      <SettingsBack
        confirmLeave={() =>
          !dirty || window.confirm("Leave without saving your settings?")
        }
      />
      <PageHeading {...sections[panel]} />
      {panel === "domains" && <DomainSettings />}
      {panel === "updates" &&
        (updates.data && !updatesSupported ? (
          <Notice kind="info">
            This installation is updated by its hosting (for example a new
            Docker image), not from Settings.
          </Notice>
        ) : (
          <UpdateSettings
            data={updates.data?.supported ? updates.data : undefined}
            error={updates.error}
            refresh={updates.refresh}
          />
        ))}
      {panel === "backups" &&
        (backups.data && !backupsSupported ? (
          <Notice kind="info">
            This installation is backed up by its hosting, not from Settings.
            Docker installations use the backup and restore commands in the
            hosting guide.
          </Notice>
        ) : (
          <BackupSettings
            data={backups.data?.supported ? backups.data : undefined}
            error={backups.error}
            refresh={backups.refresh}
            openUpdates={() => router.push("/admin/settings?tab=updates")}
          />
        ))}
      {(panel === "general" || panel === "security") &&
        (error ? (
          <Notice>
            {error}{" "}
            <button className="inline-button" onClick={refresh}>
              Try again
            </button>
          </Notice>
        ) : settings ? (
          <SettingsForm
            key={panel}
            initial={settings}
            panel={panel}
            onDirty={setDirty}
            onSaved={refresh}
          />
        ) : (
          <Loading />
        ))}
      {panel === "security" && (
        <AccountProtection hours={settings?.recentSignInHours ?? 12} />
      )}
    </div>
  );
}
