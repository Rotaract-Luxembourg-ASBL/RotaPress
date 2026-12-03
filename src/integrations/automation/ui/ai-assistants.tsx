"use client";
import { useState, type KeyboardEvent } from "react";
import { useResource } from "@/ui/api";
import { Loading, Notice, PageHeading } from "@/ui/primitives";
import { SettingsBack } from "@/ui/settings-widgets";
import type { operationCatalogue } from "../catalogue";
import type { AutomationAvailabilityState } from "../availability_schemas";
import { OAuthSettings } from "../oauth/oauth-settings";
import { ExistingConnections } from "../oauth/existing-connections";
import { AccessKeyForm, AccessKeyList, useAccessKeys } from "./token-settings";
import { AutomationDocs } from "./automation-docs";
import { AppGuides } from "./app-guides";
import { DeveloperDetails } from "./developer-details";
import { TransportStatus, transportNames } from "./transport-status";
import { StaffConnectionList } from "./staff-connections";

const tabs = [
  { id: "connections", label: "Connections" },
  { id: "developer", label: "Developer" },
] as const;
const sections = [
  { id: "key", label: "Access key" },
  { id: "client", label: "Client ID" },
  { id: "test", label: "Tools and test" },
  { id: "details", label: "Technical details" },
] as const;
type Tab = (typeof tabs)[number]["id"];
type Section = (typeof sections)[number]["id"];

/** Where an address from before this page was rebuilt leads now. */
function placeFor(tab?: string, section?: string): [Tab, Section] {
  if (tab === "docs") return ["developer", "test"];
  if (tab === "guide") return ["developer", "details"];
  if (tab !== "developer") return ["connections", "key"];
  return [
    "developer",
    sections.find((item) => item.id === section)?.id ?? "key",
  ];
}

/** A row of tabs: arrow keys move, the chosen one shows its panel. */
function TabRow<T extends string>({
  label,
  prefix,
  items,
  current,
  onChoose,
  className,
}: {
  label: string;
  prefix: string;
  items: readonly { id: T; label: string }[];
  current: T;
  onChoose: (id: T) => void;
  className: string;
}) {
  function keyboard(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next =
      event.key === "ArrowRight"
        ? (index + 1) % items.length
        : event.key === "ArrowLeft"
          ? (index + items.length - 1) % items.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? items.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    onChoose(items[next]!.id);
    document.getElementById(`${prefix}-tab-${items[next]!.id}`)?.focus();
  }
  return (
    <div role="tablist" aria-label={label} className={className}>
      {items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          id={`${prefix}-tab-${item.id}`}
          aria-controls={`${prefix}-panel-${item.id}`}
          aria-selected={current === item.id}
          tabIndex={current === item.id ? 0 : -1}
          onKeyDown={(event) => keyboard(event, index)}
          onClick={() => onChoose(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Settings for AI apps: the address to give an app, the apps and keys that
 * hold access, and a Developer tab for everything set up by hand.
 */
export function AiAssistants({
  initialTab,
  initialSection,
  operations,
  version,
  origin,
  owner = false,
}: {
  initialTab?: string;
  initialSection?: string;
  operations: ReturnType<typeof operationCatalogue>;
  version: string;
  origin: string;
  /** Owners also see, and can end, other people's connections. */
  owner?: boolean;
}) {
  const [[tab, section], setPlace] = useState(() =>
    placeFor(initialTab, initialSection),
  );
  const [credential, setCredential] = useState("");
  const [copied, setCopied] = useState("");
  const { data, error, refresh } = useResource<{
    items: AutomationAvailabilityState[];
  }>("/api/admin/integrations/automation/availability");
  const state = data?.items.find((item) => item.kind === "mcp");
  const keys = useAccessKeys("mcp");
  const address = `${origin}/api/mcp`;
  function open(nextTab: Tab, nextSection: Section = section) {
    setPlace([nextTab, nextSection]);
    const query = new URLSearchParams(window.location.search);
    query.set("tab", nextTab);
    if (nextTab === "developer") query.set("section", nextSection);
    else query.delete("section");
    window.history.replaceState(null, "", `/admin/integrations/mcp?${query}`);
  }
  return (
    <div className="automation-workspace ai-assistants">
      <SettingsBack />
      <PageHeading
        title={transportNames.mcp.page}
        description="Connect Claude, ChatGPT or another AI app to your club and choose what it may do."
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
      <TabRow
        label={`${transportNames.mcp.page} sections`}
        prefix="integration"
        className="integration-tabs"
        items={tabs}
        current={tab}
        onChoose={(id) => open(id)}
      />
      <div
        role="tabpanel"
        id="integration-panel-connections"
        aria-labelledby="integration-tab-connections"
        className="ai-assistants-panel"
        hidden={tab !== "connections"}
      >
        <section className="panel" aria-labelledby="connect-app-title">
          <h2 id="connect-app-title">Connect an app</h2>
          <div className="integration-endpoint">
            <div>
              <strong>Address to give the app (MCP server URL)</strong>
              <code>{address}</code>
            </div>
            <button
              className="button button-accent"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(address);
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
          <AppGuides
            address={address}
            onDeveloper={() => open("developer", "client")}
          />
        </section>
        {/* Read again whenever this tab is shown: a connection may be new. */}
        {tab === "connections" && <ExistingConnections />}
        <AccessKeyList keys={keys} onCreate={() => open("developer", "key")} />
        {owner && tab === "connections" && (
          <StaffConnectionList transport="mcp" />
        )}
      </div>
      <div
        role="tabpanel"
        id="integration-panel-developer"
        aria-labelledby="integration-tab-developer"
        className="ai-assistants-panel"
        hidden={tab !== "developer"}
      >
        <TabRow
          label="Developer sections"
          prefix="developer"
          className="developer-sections"
          items={sections}
          current={section}
          onChoose={(id) => open("developer", id)}
        />
        <div
          role="tabpanel"
          id="developer-panel-key"
          aria-labelledby="developer-tab-key"
          hidden={section !== "key"}
        >
          <AccessKeyForm
            keys={keys}
            onTest={(key) => {
              setCredential(key);
              open("developer", "test");
            }}
          />
        </div>
        <div
          role="tabpanel"
          id="developer-panel-client"
          aria-labelledby="developer-tab-client"
          hidden={section !== "client"}
        >
          <OAuthSettings onManage={() => open("connections")} />
        </div>
        <div
          role="tabpanel"
          id="developer-panel-test"
          aria-labelledby="developer-tab-test"
          hidden={section !== "test"}
        >
          <AutomationDocs
            operations={operations}
            version={version}
            origin={origin}
            transport="mcp"
            credential={credential}
            onCredentialChange={setCredential}
            enabled={state?.enabled === true}
            onConnect={() => open("developer", "key")}
          />
        </div>
        <div
          role="tabpanel"
          id="developer-panel-details"
          aria-labelledby="developer-tab-details"
          hidden={section !== "details"}
        >
          <DeveloperDetails
            origin={origin}
            version={version}
            toolCount={operations.length}
          />
        </div>
      </div>
    </div>
  );
}
