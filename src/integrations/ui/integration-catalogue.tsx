"use client";
import { PageHeading, Notice } from "@/ui/primitives";
import { useCurrentUser } from "@/ui/admin-shell";
import { CheckList, Disclosure, SettingsBack } from "@/ui/settings-widgets";
import { BuiltinFeatureCards } from "./builtin-feature-cards";

/** Settings → Features: the tools a club chooses to use. Connected apps have their own pages. */
export function IntegrationCatalogue() {
  const { capabilities } = useCurrentUser();
  return (
    <div className="settings-section">
      <SettingsBack />
      <PageHeading
        title="Features"
        description="Choose the tools your club uses. Turn one off to hide it; nothing is deleted."
      />
      {capabilities.includes("integrations.manage") ? (
        <>
          <BuiltinFeatureCards />
          <Disclosure summary="What turning a feature off does">
            <CheckList
              items={[
                "The feature disappears from the administration menu and its public pages pause.",
                "Your website, media, members and club settings stay available.",
                "Saved content and settings are kept and come back when you turn it on again.",
                "Event managers still choose the parts they need for each event.",
              ]}
            />
          </Disclosure>
        </>
      ) : (
        <Notice>
          Only an owner or administrator can turn features on or off.
        </Notice>
      )}
    </div>
  );
}
