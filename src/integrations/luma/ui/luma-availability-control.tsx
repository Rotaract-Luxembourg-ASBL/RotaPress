"use client";
import { useState } from "react";
import { request, errorMessage } from "@/ui/api";
import { ConfirmDialog } from "@/ui/dialog";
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
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  async function apply() {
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
  }
  return (
    <>
      <button
        className={`button ${data.enabled ? "button-outline" : "button-accent"}`}
        onClick={() => {
          setReview(true);
          setProblem(undefined);
        }}
      >
        {data.enabled ? "Turn off Luma" : "Turn on Luma"}
      </button>
      {review && (
        <ConfirmDialog
          title={data.enabled ? "Turn off Luma?" : "Turn on Luma?"}
          line={
            data.enabled
              ? "Luma links leave your website and updates stop. Nothing changes in Luma itself."
              : "Published Luma links come back. Nothing changes in Luma itself."
          }
          confirmLabel={data.enabled ? "Turn off" : "Turn on"}
          busyLabel="Saving…"
          busy={busy}
          problem={
            problem && (
              <>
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
