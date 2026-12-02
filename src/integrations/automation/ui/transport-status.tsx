"use client";
import { useState } from "react";
import { request, errorMessage } from "@/ui/api";
import { ConfirmDialog } from "@/ui/dialog";
import { StatusHeader } from "@/ui/settings-widgets";
import type { AutomationAvailabilityState } from "../availability_schemas";

const endpoint = "/api/admin/integrations/automation/availability";

/** Plain names for the two ways other software reaches RotaPress. */
export const transportNames = {
  mcp: { page: "AI assistants (MCP)", thing: "AI assistants", are: "are" },
  rest: { page: "Other apps (API)", thing: "API access", are: "is" },
} as const;

/** Whether this kind of access is on, with the switch that owns it. */
export function TransportStatus({
  state,
  refresh,
}: {
  state: AutomationAvailabilityState;
  refresh: () => void;
}) {
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { thing, are } = transportNames[state.kind];
  const action = `Turn ${state.enabled ? "off" : "on"} ${thing}`;
  async function apply() {
    setBusy(true);
    setError(undefined);
    try {
      await request(endpoint, {
        method: "POST",
        body: JSON.stringify({
          kind: state.kind,
          enabled: !state.enabled,
          expectedVersion: state.version,
          confirmed: true,
        }),
      });
      setReview(false);
      refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <StatusHeader
        tone={state.enabled ? "success" : "neutral"}
        icon={state.enabled ? "check" : "plug"}
        title={`${thing} ${are} ${state.enabled ? "on" : "off"}`}
        detail={
          state.enabled
            ? "Connections you approved can work within the permissions you chose."
            : "Nothing can connect until you turn this on. You can prepare connections below."
        }
        badge={state.enabled ? "On" : "Off"}
      >
        <button
          className={`button ${state.enabled ? "button-outline" : "button-accent"}`}
          onClick={() => {
            setError(undefined);
            setReview(true);
          }}
        >
          {action}
        </button>
      </StatusHeader>
      {review && (
        <ConfirmDialog
          title={`${action}?`}
          line={
            state.enabled
              ? "New requests are refused straight away. Saved connections are kept."
              : "Connections you approved earlier start working again."
          }
          confirmLabel={state.enabled ? "Turn off" : "Turn on"}
          busyLabel="Saving…"
          busy={busy}
          problem={
            error && (
              <>
                {error}{" "}
                <button
                  className="inline-button"
                  onClick={() => {
                    setReview(false);
                    refresh();
                  }}
                >
                  Reload this page
                </button>
              </>
            )
          }
          onCancel={() => setReview(false)}
          onConfirm={() => void apply()}
        />
      )}
    </>
  );
}
