"use client";
import { useState } from "react";
import { request, errorMessage } from "@/ui/api";
import { Notice } from "@/ui/primitives";
import { Dialog } from "@/ui/dialog";
import type { LumaAvailabilityDto } from "../luma_schemas";

/** Shared by the catalogue card and Luma settings; the server owns activation. */
export function LumaAvailabilityControl({
  data,
  onSaved,
}: {
  data: LumaAvailabilityDto;
  onSaved: () => void;
}) {
  const [review, setReview] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  return (
    <>
      <button
        className={`button ${data.enabled ? "button-outline" : "button-accent"}`}
        onClick={() => {
          setReview(true);
          setConfirmed(false);
          setProblem(undefined);
        }}
      >
        {data.enabled ? "Turn off Luma" : "Turn on Luma"}
      </button>
      {review && (
        <Dialog
          title="Turn Luma on or off"
          onClose={() => setReview(false)}
          canClose={() => !busy}
        >
          <div className="form-stack">
            <p>
              {data.enabled
                ? "Luma registration links disappear from your website, and guests and updates from Luma stop arriving. Saved keys, links and guest history are kept."
                : "Published Luma links come back for events that have Registration turned on, and updates from Luma resume if they were set up. Event managers can publish new links."}
            </p>
            <p>
              Nothing changes in Luma itself: no bookings are cancelled and no
              event features are turned on.
            </p>
            {problem && (
              <Notice>
                {problem}{" "}
                <button
                  className="inline-button"
                  disabled={busy}
                  onClick={() => {
                    setReview(false);
                    onSaved();
                  }}
                >
                  Reload settings
                </button>
              </Notice>
            )}
            <label className="forms-check">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                disabled={busy}
              />
              I confirm this availability change for the club.
            </label>
            <button
              className="button button-accent"
              disabled={busy || !confirmed}
              onClick={async () => {
                setBusy(true);
                setProblem(undefined);
                try {
                  await request("/api/admin/integrations/luma", {
                    method: "POST",
                    body: JSON.stringify({
                      expectedVersion: data.version,
                      enabled: !data.enabled,
                      confirmed: true,
                    }),
                  });
                  setReview(false);
                  onSaved();
                  window.dispatchEvent(new Event("luma-availability-updated"));
                } catch (cause) {
                  setProblem(errorMessage(cause));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "Saving…" : data.enabled ? "Turn off Luma" : "Turn on Luma"}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
