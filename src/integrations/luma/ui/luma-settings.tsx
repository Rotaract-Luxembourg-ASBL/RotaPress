"use client";
import { useResource } from "@/ui/api";
import { PageHeading, Notice, Loading } from "@/ui/primitives";
import {
  CheckList,
  Disclosure,
  SettingsBack,
  StatusHeader,
} from "@/ui/settings-widgets";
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
          <section aria-label="Luma link mode">
            <StatusHeader
              tone={data.enabled ? "success" : "neutral"}
              icon={data.enabled ? "check" : "ticket"}
              title={data.enabled ? "Luma is on" : "Luma is off"}
              detail={
                data.enabled
                  ? `${data.publishedLinkCount} published registration ${data.publishedLinkCount === 1 ? "link" : "links"}. Event managers add a Luma link inside each event.`
                  : "Turn it on so event managers can send people to Luma to register."
              }
              badge={data.enabled ? "On" : "Off"}
            >
              <LumaAvailabilityControl data={data} onSaved={refresh} />
            </StatusHeader>
          </section>
        )}
        <Disclosure summary="What a registration link does">
          <CheckList
            items={[
              "A registration link sends visitors from your event page to Luma. No Luma key or paid plan is needed.",
              "Each event needs its own link, published by its event manager, with Registration turned on for that event.",
              "A link alone does not bring guests into RotaPress or check tickets and payments. Manage bookings in Luma.",
            ]}
          />
        </Disclosure>
        <LumaConnectionPanel />
        <LumaWebhookPanel />
      </div>
    </div>
  );
}
