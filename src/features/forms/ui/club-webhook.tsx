"use client";

import Link from "next/link";
import { useCurrentUser } from "@/ui/admin-shell";
import { Icon } from "@/ui/icon";
import { Notice, PageHeading } from "@/ui/primitives";
import { WebhookSettingsPanel } from "./webhook-settings";

/** The club's one webhook for responses to every form. */
export function ClubWebhook() {
  const user = useCurrentUser();
  const allowed =
    user.capabilities.includes("integrations.manage") &&
    user.capabilities.includes("forms.settings");
  return (
    <div className="form-editor">
      <Link className="form-back-link" href="/admin/forms">
        <Icon name="back" />
        All forms
      </Link>
      <PageHeading title="Connect another app" />
      {allowed ? (
        <WebhookSettingsPanel />
      ) : (
        <Notice>
          Only owners and administrators can connect another app to every form.
        </Notice>
      )}
    </div>
  );
}
