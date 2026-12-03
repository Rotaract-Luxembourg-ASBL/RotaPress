"use client";
import { useState } from "react";
import Link from "next/link";
import { ApiError, errorMessage, request } from "@/ui/api";
import { useRequestResource } from "@/ui/request-resource";
import { useCollectionLocation } from "@/ui/collection-location";
import { CollectionPagination } from "@/ui/collection-pagination";
import type { OAuthConnectionCollection } from "./connection_collection";
import { Loading, Notice } from "@/ui/primitives";
import {
  Collection,
  CollectionRow,
  CollectionEmpty,
  CollectionToolbar,
  StatusBadge,
} from "@/ui/collection";
import { ActionsMenu } from "@/ui/actions-menu";
import { ConfirmDialog } from "@/ui/dialog";
import { ConnectionEditor } from "./connection-editor";
import {
  oauthEndpoint,
  connectionStatus,
  ConnectionTime,
  type OAuthClient,
} from "./connection-types";

/** The AI apps this person connected, with what each may do and a way to end it. */
export function ExistingConnections() {
  const { params, change: changeLocation, page } = useCollectionLocation();
  const query = (params.get("search") ?? "").slice(0, 160);
  const setQuery = (search: string) => changeLocation({ search });
  const { data, error, refresh } =
    useRequestResource<OAuthConnectionCollection>(
      `${oauthEndpoint}?${new URLSearchParams({ search: query, page: String(page) })}`,
    );
  const [selected, setSelected] = useState<{
    client: OAuthClient;
    tab: "Permissions" | "Activity";
  }>();
  const [change, setChange] = useState<{
    client: OAuthClient;
    action: "revoke" | "remove";
  }>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [problemStatus, setProblemStatus] = useState<number>();
  const [receipt, setReceipt] = useState<string>();
  const clients = data?.clients ?? [];
  async function applyChange() {
    if (!change || busy) return;
    setBusy(true);
    setProblem(undefined);
    setProblemStatus(undefined);
    try {
      await request(oauthEndpoint, {
        method: "DELETE",
        body: JSON.stringify({
          clientId: change.client.clientId,
          action: change.action,
          expectedRevision: change.client.permissionsRevision,
          confirmed: true,
        }),
      });
      const name = change.client.name ?? "AI app";
      setReceipt(
        change.action === "revoke"
          ? `Access revoked for ${name}. Reconnect from your AI app to review access again.`
          : `Removed ${name}. Connect the app again to use it.`,
      );
      setChange(undefined);
      refresh();
    } catch (cause) {
      setProblem(errorMessage(cause));
      setProblemStatus(cause instanceof ApiError ? cause.status : undefined);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="panel oauth-existing"
      aria-labelledby="oauth-existing-title"
    >
      <h2 id="oauth-existing-title">Connected apps</h2>
      {receipt && <Notice kind="success">{receipt}</Notice>}
      {data && !error && !query && data.total === 0 ? (
        // Nothing to search or page through yet: one line says so.
        <p className="muted automation-list-empty">No apps connected yet.</p>
      ) : (
        <Collection
          label="Connected apps"
          noun="App"
          detailLabel="Last tool activity"
          toolbar={
            <CollectionToolbar
              searchLabel="Search connections"
              query={query}
              onQuery={setQuery}
            >
              <button className="button button-outline" onClick={refresh}>
                Refresh connections
              </button>
            </CollectionToolbar>
          }
          footer={
            data &&
            !error && (
              <CollectionPagination
                page={data.page}
                pageSize={data.pageSize}
                total={data.total}
                noun="apps connected by you"
                onPage={(next) => changeLocation({ page: next }, false)}
              />
            )
          }
        >
          {error ? (
            <Notice>
              {error}{" "}
              <button className="inline-button" onClick={refresh}>
                Reload connections
              </button>
            </Notice>
          ) : !data ? (
            <Loading />
          ) : !clients.length ? (
            <CollectionEmpty
              icon="controls"
              title={query ? "No matching apps" : "No apps connected yet"}
              description={
                query
                  ? "Try another name."
                  : "Add the address above in your AI app, then sign in and approve."
              }
            >
              {query && (
                <button
                  className="button button-outline"
                  onClick={() => setQuery("")}
                >
                  Clear search
                </button>
              )}
            </CollectionEmpty>
          ) : (
            <ul className="admin-collection-rows">
              {clients.map((client) => (
                <CollectionRow
                  key={client.clientId}
                  title={client.name ?? "AI app"}
                  description={
                    <>
                      {client.scopes.length} allowed actions ·{" "}
                      {client.approvedScopes.length} approved
                      <br />
                      <span>
                        Created <ConnectionTime value={client.createdAt} />
                      </span>
                    </>
                  }
                  status={
                    <StatusBadge
                      tone={client.consentedAt ? "success" : "warning"}
                    >
                      {connectionStatus(client)}
                    </StatusBadge>
                  }
                  detail={{
                    label: "Last tool activity",
                    value: (
                      <ConnectionTime
                        value={client.lastUsedAt}
                        empty="No activity recorded"
                      />
                    ),
                  }}
                  actions={
                    <>
                      <button
                        className="button button-outline button-small"
                        disabled={client.disabled}
                        aria-label={`Permissions for ${client.name ?? "AI app"}`}
                        onClick={() =>
                          setSelected({ client, tab: "Permissions" })
                        }
                      >
                        Permissions
                      </button>
                      <button
                        className="button button-outline button-small"
                        disabled={client.disabled}
                        aria-label={`Activity for ${client.name ?? "AI app"}`}
                        onClick={() => setSelected({ client, tab: "Activity" })}
                      >
                        Activity
                      </button>
                      {!client.disabled && (
                        <ActionsMenu
                          label={`More options for ${client.name ?? "AI app"}`}
                        >
                          <button
                            aria-label={`Revoke access for ${client.name ?? "AI app"}`}
                            onClick={() => {
                              setProblem(undefined);
                              setProblemStatus(undefined);
                              setChange({ client, action: "revoke" });
                            }}
                          >
                            Revoke access
                          </button>
                          <button
                            aria-label={`Remove ${client.name ?? "AI app"}`}
                            onClick={() => {
                              setProblem(undefined);
                              setProblemStatus(undefined);
                              setChange({ client, action: "remove" });
                            }}
                          >
                            Remove connection
                          </button>
                        </ActionsMenu>
                      )}
                    </>
                  }
                />
              ))}
            </ul>
          )}
        </Collection>
      )}
      {selected && (
        <ConnectionEditor
          key={selected.client.clientId}
          client={selected.client}
          initialTab={selected.tab}
          onClose={() => setSelected(undefined)}
          onSaved={refresh}
        />
      )}
      {change && (
        <ConfirmDialog
          title={
            change.action === "revoke"
              ? "Stop this assistant’s access?"
              : "Remove this connection?"
          }
          item={change.client.name ?? "Connection"}
          line={
            change.action === "revoke"
              ? "It has to connect and be approved again. Your club content is kept."
              : "Its connection details stop working for good. Your club content is kept."
          }
          confirmLabel={
            change.action === "revoke" ? "Revoke access" : "Remove connection"
          }
          cancelLabel="Keep connection"
          busyLabel={change.action === "revoke" ? "Revoking…" : "Removing…"}
          tone="danger"
          busy={busy}
          problem={
            problem && (
              <>
                {problem}{" "}
                {problemStatus === 401 && (
                  <Link
                    href="/sign-in?reauth=1&next=%2Fadmin%2Fintegrations%2Fmcp"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Sign in again in a new tab, then retry
                  </Link>
                )}
                {problemStatus === 409 && (
                  <button
                    className="inline-button"
                    disabled={busy}
                    onClick={() => {
                      setChange(undefined);
                      refresh();
                    }}
                  >
                    Reload connections
                  </button>
                )}
              </>
            )
          }
          onCancel={() => setChange(undefined)}
          onConfirm={() => void applyChange()}
        />
      )}
    </section>
  );
}
