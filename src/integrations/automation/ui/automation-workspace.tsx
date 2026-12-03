"use client";
import { useState, type KeyboardEvent } from "react";
import { useResource } from "@/ui/api";
import { Loading, Notice, PageHeading } from "@/ui/primitives";
import { CheckList, Disclosure, SettingsBack } from "@/ui/settings-widgets";
import type { operationCatalogue } from "../catalogue";
import type {
  AutomationAvailabilityState,
  AutomationTransport,
} from "../availability_schemas";
import { OAuthSettings } from "../oauth/oauth-settings";
import { ExistingConnections } from "../oauth/existing-connections";
import { TokenSettings } from "./token-settings";
import { AutomationDocs } from "./automation-docs";
import { ClientInstructions } from "./client-instructions";
import { TransportStatus, transportNames } from "./transport-status";
import { StaffConnectionList } from "./staff-connections";

export function AutomationWorkspace({
  transport,
  initialTab,
  operations,
  version,
  origin,
  owner = false,
}: {
  transport: AutomationTransport;
  initialTab?: string;
  operations: ReturnType<typeof operationCatalogue>;
  version: string;
  origin: string;
  /** Owners also see, and can end, other people's connections. */
  owner?: boolean;
}) {
  const rest = transport === "rest";
  const [tab, setTab] = useState(
    initialTab === "docs" ||
      (!rest && (initialTab === "guide" || initialTab === "existing"))
      ? initialTab
      : "connections",
  );
  const [method, setMethod] = useState<"oauth" | "key">("oauth");
  const [credential, setCredential] = useState("");
  const [copied, setCopied] = useState("");
  const { data, error, refresh } = useResource<{
    items: AutomationAvailabilityState[];
  }>("/api/admin/integrations/automation/availability");
  const state = data?.items.find((item) => item.kind === transport);
  const tabs = [
    { id: "connections", label: rest ? "Access keys" : "Connections" },
    ...(!rest ? [{ id: "existing", label: "Existing connections" }] : []),
    ...(!rest ? [{ id: "guide", label: "Setup guide" }] : []),
    {
      id: "docs",
      label: rest ? "Reference and tester" : "Tools and test",
    },
  ];
  const endpoint = `${origin}${rest ? "/api/v1" : "/api/mcp"}`;
  function activate(id: string) {
    setTab(id);
    const query = new URLSearchParams(window.location.search);
    query.set("tab", id);
    window.history.replaceState(
      null,
      "",
      `/admin/integrations/${transport}?${query}`,
    );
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
    activate(tabs[next].id);
    document.getElementById(`integration-tab-${tabs[next].id}`)?.focus();
  }
  return (
    <div className="automation-workspace">
      <SettingsBack />
      <PageHeading
        title={transportNames[transport].page}
        description={
          rest
            ? "Let scripts and other software work with your club's content using an access key."
            : "Connect ChatGPT, Claude or another AI assistant and choose what it may do. MCP (Model Context Protocol) is the standard AI apps use to connect."
        }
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
      {!rest && (
        <section
          className="panel form-stack"
          aria-label="How to connect an assistant"
        >
          <h2>How to connect an assistant</h2>
          <ol className="settings-steps">
            <li>
              Create a connection below and choose what the assistant may do.
            </li>
            <li>
              In your AI app, add RotaPress with the address below, then sign in
              and approve.
            </li>
            <li>
              Ask the assistant what it can do in RotaPress and compare that
              with what you chose.
            </li>
          </ol>
          <Disclosure summary="Good to know">
            <CheckList
              items={[
                "The assistant acts straight away, within the permissions you chose.",
                "Private data, files and club operations stay off unless you tick them.",
                "Connections you made earlier keep the permissions they had.",
                "Saving a connection here does not prove the app connected. Step 3 does.",
              ]}
            />
          </Disclosure>
        </section>
      )}
      <div className="panel integration-endpoint">
        <div>
          <strong>
            {rest
              ? "Address for other apps (API base URL)"
              : "Address to give your assistant (MCP server URL)"}
          </strong>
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
        aria-label={`${transportNames[transport].page} sections`}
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
        {!rest && (
          <fieldset className="mcp-methods">
            <legend>How will your assistant connect?</legend>
            <label>
              <input
                type="radio"
                name="mcp-method"
                value="oauth"
                checked={method === "oauth"}
                onChange={() => setMethod("oauth")}
              />
              <span>
                <strong>Sign in and approve · recommended</strong>
                <span>
                  You approve the assistant in RotaPress. Works with ChatGPT and
                  Claude (OAuth).
                </span>
              </span>
            </label>
            <label>
              <input
                type="radio"
                name="mcp-method"
                value="key"
                checked={method === "key"}
                onChange={() => setMethod("key")}
              />
              <span>
                <strong>Access key</strong>
                <span>
                  For assistants that ask for a key instead of a sign-in.
                </span>
              </span>
            </label>
          </fieldset>
        )}
        {!rest && (
          <div hidden={method !== "oauth"}>
            <OAuthSettings onManage={() => activate("existing")} />
          </div>
        )}
        <div hidden={!rest && method !== "key"}>
          <TokenSettings
            transport={transport}
            onTest={(key) => {
              setCredential(key);
              activate("docs");
            }}
          />
        </div>
      </div>
      {!rest && (
        <div
          role="tabpanel"
          id="integration-panel-existing"
          aria-labelledby="integration-tab-existing"
          hidden={tab !== "existing"}
        >
          {tab === "existing" && (
            <ExistingConnections
              onCreate={() => {
                setMethod("oauth");
                activate("connections");
              }}
            />
          )}
        </div>
      )}
      {!rest && (
        <div
          role="tabpanel"
          id="integration-panel-guide"
          aria-labelledby="integration-tab-guide"
          hidden={tab !== "guide"}
        >
          <ClientInstructions origin={origin} />
        </div>
      )}
      {owner && tab !== "docs" && tab !== "guide" && (
        <StaffConnectionList transport={transport} />
      )}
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
          transport={transport}
          credential={credential}
          onCredentialChange={setCredential}
          enabled={state?.enabled === true}
          onConnect={() => activate("connections")}
        />
      </div>
    </div>
  );
}
