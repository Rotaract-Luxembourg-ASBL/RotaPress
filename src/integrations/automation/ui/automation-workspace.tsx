"use client";
import { useState, type KeyboardEvent } from "react";
import { useResource } from "@/ui/api";
import { Loading, Notice, PageHeading } from "@/ui/primitives";
import { SettingsBack } from "@/ui/settings-widgets";
import type { operationCatalogue } from "../catalogue";
import type { AutomationAvailabilityState } from "../availability_schemas";
import { TokenSettings } from "./token-settings";
import { AutomationDocs } from "./automation-docs";
import { TransportStatus, transportNames } from "./transport-status";
import { StaffConnectionList } from "./staff-connections";

const tabs = [
  { id: "connections", label: "Access keys" },
  { id: "docs", label: "Reference and tester" },
];

/** Settings for scripts and other software that use the API with an access key. */
export function AutomationWorkspace({
  initialTab,
  operations,
  version,
  origin,
  owner = false,
}: {
  initialTab?: string;
  operations: ReturnType<typeof operationCatalogue>;
  version: string;
  origin: string;
  /** Owners also see, and can end, other people's connections. */
  owner?: boolean;
}) {
  const [tab, setTab] = useState(
    initialTab === "docs" ? "docs" : "connections",
  );
  const [credential, setCredential] = useState("");
  const [copied, setCopied] = useState("");
  const { data, error, refresh } = useResource<{
    items: AutomationAvailabilityState[];
  }>("/api/admin/integrations/automation/availability");
  const state = data?.items.find((item) => item.kind === "rest");
  const endpoint = `${origin}/api/v1`;
  function activate(id: string) {
    setTab(id);
    const query = new URLSearchParams(window.location.search);
    query.set("tab", id);
    window.history.replaceState(null, "", `/admin/integrations/rest?${query}`);
  }
  function keyboard(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next =
      event.key === "ArrowRight"
        ? (index + 1) % tabs.length
        : event.key === "ArrowLeft"
          ? (index + tabs.length - 1) % tabs.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? tabs.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    activate(tabs[next]!.id);
    document.getElementById(`integration-tab-${tabs[next]!.id}`)?.focus();
  }
  return (
    <div className="automation-workspace">
      <SettingsBack />
      <PageHeading
        title={transportNames.rest.page}
        description="Let scripts and other software work with your club's content using an access key."
      />
      {error ? (
        <Notice>
          {error}{" "}
          <button className="inline-button" onClick={refresh}>
            Try again
          </button>
        </Notice>
      ) : !state ? (
        <Loading />
      ) : (
        <TransportStatus state={state} refresh={refresh} />
      )}
      <div className="panel integration-endpoint">
        <div>
          <strong>Address for other apps (API base URL)</strong>
          <code>{endpoint}</code>
        </div>
        <button
          className="button button-outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(endpoint);
              setCopied("Copied.");
            } catch {
              setCopied("Select the address and copy it.");
            }
          }}
        >
          Copy address
        </button>
        {copied && (
          <span role="status" className="small">
            {copied}
          </span>
        )}
      </div>
      <div
        role="tablist"
        aria-label={`${transportNames.rest.page} sections`}
        className="integration-tabs"
      >
        {tabs.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`integration-tab-${item.id}`}
            aria-controls={`integration-panel-${item.id}`}
            aria-selected={tab === item.id}
            tabIndex={tab === item.id ? 0 : -1}
            onKeyDown={(event) => keyboard(event, index)}
            onClick={() => activate(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="integration-panel-connections"
        aria-labelledby="integration-tab-connections"
        hidden={tab !== "connections"}
      >
        <TokenSettings
          transport="rest"
          onTest={(key) => {
            setCredential(key);
            activate("docs");
          }}
        />
      </div>
      {owner && tab !== "docs" && <StaffConnectionList transport="rest" />}
      <div
        role="tabpanel"
        id="integration-panel-docs"
        aria-labelledby="integration-tab-docs"
        hidden={tab !== "docs"}
      >
        <AutomationDocs
          operations={operations}
          version={version}
          origin={origin}
          transport="rest"
          credential={credential}
          onCredentialChange={setCredential}
          enabled={state?.enabled === true}
          onConnect={() => activate("connections")}
        />
      </div>
    </div>
  );
}
