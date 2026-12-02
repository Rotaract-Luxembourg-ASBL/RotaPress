"use client";
import { PageHeading, Notice } from "@/ui/primitives";
import { useCurrentUser } from "@/ui/admin-shell";
import { SettingsBack } from "@/ui/settings-widgets";
import { BuiltinFeatureCards } from "./builtin-feature-cards";

/** Settings → Features: the tools a club chooses to use. Connected apps have their own pages. */
export function FeatureSettings() {
  const { capabilities } = useCurrentUser();
  return (
    <div className="settings-section">
      <SettingsBack />
      <PageHeading
        title="Features"
        description="Turn one off to hide it; nothing is deleted."
      />
      {capabilities.includes("integrations.manage") ? (
        <BuiltinFeatureCards />
      ) : (
        <Notice>
          Only an owner or administrator can turn features on or off.
        </Notice>
      )}
    </div>
  );
}
