"use client";
import Link from "next/link";
import { useState } from "react";
import { ApiError, errorMessage, request, useResource } from "@/ui/api";
import { CollectionRow, StatusBadge } from "@/ui/collection";
import { ConfirmDialog } from "@/ui/dialog";
import { Notice } from "@/ui/primitives";
import type { AutomationTransport } from "../availability_schemas";
import type { StaffConnection } from "../StaffConnections";

const endpoint = "/api/admin/integrations/automation/staff";

/**
 * For owners: the keys and AI-app connections other people hold, each with a
 * way to end it. Nothing is shown while nobody else has one.
 */
export function StaffConnectionList({
  transport,
}: {
  transport: AutomationTransport;
}) {
  const { data, error, refresh } = useResource<{
    connections: StaffConnection[];
  }>(`${endpoint}?${new URLSearchParams({ transport })}`);
  const [chosen, setChosen] = useState<StaffConnection>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [signInNeeded, setSignInNeeded] = useState(false);
  const [receipt, setReceipt] = useState<string>();
  async function revoke() {
    if (!chosen || busy) return;
    setBusy(true);
    setProblem(undefined);
    setSignInNeeded(false);
    try {
      await request(endpoint, {
        method: "DELETE",
        body: JSON.stringify({
          kind: chosen.kind,
          id: chosen.id,
          confirmed: true,
        }),
      });
      setReceipt(`Revoked ${chosen.name} for ${chosen.holder.name}.`);
      setChosen(undefined);
      refresh();
    } catch (cause) {
      setProblem(errorMessage(cause));
      setSignInNeeded(cause instanceof ApiError && cause.status === 401);
      // Someone else may have ended it first: show the current list.
      if (cause instanceof ApiError && cause.status === 404) refresh();
    } finally {
      setBusy(false);
    }
  }
  if (error)
    return (
      <Notice>
        {error}{" "}
        <button className="inline-button" onClick={refresh}>
          Try again
        </button>
      </Notice>
    );
  const connections = data?.connections ?? [];
  if (!connections.length && !receipt) return null;
  return (
    <section
      className="panel form-stack"
      aria-labelledby="staff-connections-title"
    >
      <h2 id="staff-connections-title">Other people’s connections</h2>
      {receipt && <Notice kind="success">{receipt}</Notice>}
      {/* The shared collection box: its rows stack by its own width on phones. */}
      <div className="admin-collection" hidden={!connections.length}>
        <ul className="admin-collection-rows">
          {connections.map((connection) => (
            <CollectionRow
              key={`${connection.kind}:${connection.id}`}
              title={connection.name}
              description={`${connection.holder.name} · ${connection.holder.email}`}
              status={
                <StatusBadge
                  tone={connection.connected ? "success" : "neutral"}
                >
                  {connection.kind === "key"
                    ? "Access key"
                    : connection.connected
                      ? "AI app · connected"
                      : "AI app · not connected"}
                </StatusBadge>
              }
              detail={{
                label: "Last used",
                value: connection.lastUsedAt ? (
                  <time dateTime={connection.lastUsedAt}>
                    {new Date(connection.lastUsedAt).toLocaleString()}
                  </time>
                ) : (
                  "Not yet"
                ),
              }}
              actions={
                connection.connected && (
                  <button
                    className="button button-outline"
                    onClick={() => {
                      setProblem(undefined);
                      setSignInNeeded(false);
                      setReceipt(undefined);
                      setChosen(connection);
                    }}
                    aria-label={`Revoke ${connection.name} for ${connection.holder.name}`}
                  >
                    Revoke
                  </button>
                )
              }
            />
          ))}
        </ul>
      </div>
      {chosen && (
        <ConfirmDialog
          title="Stop this connection?"
          item={chosen.name}
          detail={chosen.holder.name}
          line={
            chosen.kind === "key"
              ? "The key stops working at once."
              : "The app has to be approved again before it can do anything."
          }
          confirmLabel="Revoke"
          cancelLabel="Keep connection"
          busyLabel="Revoking…"
          tone="danger"
          busy={busy}
          problem={
            problem && (
              <>
                {problem}{" "}
                {signInNeeded && (
                  <Link
                    href={`/sign-in?reauth=1&next=%2Fadmin%2Fintegrations%2F${transport}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Sign in again in a new tab, then retry
                  </Link>
                )}
              </>
            )
          }
          onConfirm={() => void revoke()}
          onCancel={() => setChosen(undefined)}
        />
      )}
    </section>
  );
}
