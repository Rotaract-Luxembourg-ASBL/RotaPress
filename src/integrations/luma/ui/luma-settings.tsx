"use client";
import { useResource } from "@/ui/api";
import { PageHeading, Notice, Loading } from "@/ui/primitives";
import { SettingsBack, StatusHeader } from "@/ui/settings-widgets";
import type { LumaAvailabilityDto } from "../luma_schemas";
import { LumaConnectionPanel } from "./luma-connection-panel";
import { LumaAvailabilityControl } from "./luma-availability-control";
import { LumaWebhookPanel } from "./luma-webhook-panel";

export function LumaSettings() {
  const { data, error, refresh } = useResource<LumaAvailabilityDto>(
    "/api/admin/integrations/luma",
  );
  return (
    <div className="settings-section">
      <SettingsBack />
      <PageHeading
        title="Luma"
        description="Send people to Luma to register, and bring guests from Luma into your events."
      />
      <div className="form-stack integration-settings">
        {error && (
          <Notice>
            {error}{" "}
            <button className="inline-button" onClick={refresh}>
              Reload settings
            </button>
          </Notice>
        )}
        {!data && !error && <Loading />}
        {data && !error && (
          <section aria-label="Luma on or off">
            <StatusHeader
              tone={data.enabled ? "success" : "neutral"}
              icon={data.enabled ? "check" : "ticket"}
              title={data.enabled ? "Luma is on" : "Luma is off"}
              detail={
                data.enabled
                  ? `${data.publishedLinkCount} published registration ${data.publishedLinkCount === 1 ? "link" : "links"}`
                  : "Event managers can send people to Luma to register."
              }
              badge={data.enabled ? "On" : "Off"}
            >
              <LumaAvailabilityControl data={data} onSaved={refresh} />
            </StatusHeader>
          </section>
        )}
        <LumaConnectionPanel />
        <LumaWebhookPanel />
      </div>
    </div>
  );
}
