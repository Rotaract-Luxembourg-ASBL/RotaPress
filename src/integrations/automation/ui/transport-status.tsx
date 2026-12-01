"use client";
import { useState } from "react";
import { request, errorMessage } from "@/ui/api";
import { Dialog } from "@/ui/dialog";
import { Notice } from "@/ui/primitives";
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
        <Dialog
          title={`${action}?`}
          onClose={() => setReview(false)}
          canClose={() => !busy}
        >
          <div className="form-stack">
            <p>
              {state.enabled
                ? "New requests are refused straight away, including from connections that already exist. A request that is finishing may complete."
                : "Connections you approved earlier start working again. Remove any you no longer trust before turning this on."}
            </p>
            <p>
              Your content, permissions and saved connections are kept.{" "}
              {state.kind === "mcp"
                ? "API access for other apps has its own switch."
                : "AI assistants have their own switch."}
            </p>
            {error && (
              <Notice>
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
              </Notice>
            )}
            <button
              className="button button-accent"
              disabled={busy}
              onClick={async () => {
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
              }}
            >
              {busy ? "Saving…" : action}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
