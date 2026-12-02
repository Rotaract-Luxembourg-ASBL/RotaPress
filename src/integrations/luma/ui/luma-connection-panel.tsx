"use client";
import { CheckList, Disclosure } from "@/ui/settings-widgets";
import { useEffect, useState } from "react";
import { request, useResource, errorMessage } from "@/ui/api";
import { ConfirmDialog } from "@/ui/dialog";
import { Notice, Loading } from "@/ui/primitives";
import {
  connectionStateLabels,
  type LumaConnectionDto,
} from "../connection_schemas";

const endpoint = "/api/admin/integrations/luma/connection";
export function LumaConnectionPanel() {
  const { data, error, refresh } = useResource<LumaConnectionDto>(endpoint);
  const [apiKey, setApiKey] = useState("");
  const [review, setReview] = useState<"save" | "check" | "disconnect">();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [receipt, setReceipt] = useState<string>();
  useEffect(() => {
    window.addEventListener("luma-availability-updated", refresh);
    return () =>
      window.removeEventListener("luma-availability-updated", refresh);
  }, [refresh]);
  function open(operation: NonNullable<typeof review>) {
    setReview(operation);
    setProblem(undefined);
    setReceipt(undefined);
  }
  async function apply(
    current: LumaConnectionDto,
    operation: NonNullable<typeof review>,
  ) {
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await request<LumaConnectionDto>(endpoint, {
        method: "POST",
        body: JSON.stringify({
          operation,
          values: {
            expectedVersion: current.version,
            confirmed: true,
            ...(operation === "save" ? { apiKey } : {}),
          },
        }),
      });
      if (operation === "save" || operation === "disconnect") setApiKey("");
      setReceipt(
        operation === "save"
          ? "API key saved securely. No provider request was made."
          : operation === "disconnect"
            ? "API key removed. Published registration links are unchanged."
            : result.state === "verified"
              ? result.mode === "fixture"
                ? "Synthetic connection check passed."
                : "Calendar access checked."
              : undefined,
      );
      setReview(undefined);
      refresh();
    } catch (cause) {
      setProblem(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="panel form-stack"
      aria-labelledby="luma-guests-title"
    >
      <div>
        <h2 id="luma-guests-title">Guests from Luma (optional)</h2>
        <p>
          Save your Luma calendar&apos;s API key so event managers can bring
          guests from Luma into an event. Registration links work without it.
        </p>
      </div>
      {error && <Notice>{error}</Notice>}
      {!data ? (
        !error && <Loading />
      ) : (
        <>
          <p className="status-badge">{connectionStateLabels[data.state]}</p>
          {data.mode === "fixture" && (
            <Notice kind="info">
              Synthetic local provider fixture. This is not live Luma
              verification.
            </Notice>
          )}
          {data.mode === "blocked" && (
            <Notice kind="info">
              Checking the key with Luma is switched off on this installation.
            </Notice>
          )}
          {!data.encryptionReady && (
            <Notice kind="info">
              The key cannot be saved yet. Whoever installed RotaPress needs
              to finish its setup first.
            </Notice>
          )}
          {data.message && <Notice>{data.message}</Notice>}
          {receipt && <Notice kind="success">{receipt}</Notice>}
          <dl className="forms-two-fields">
            <div>
              <dt>API key</dt>
              <dd>
                {data.hasCredential
                  ? "Saved, never shown"
                  : "Not saved"}
              </dd>
            </div>
            {data.calendarId && (
              <div>
                <dt>Selected calendar</dt>
                <dd className="break-words">{data.calendarId}</dd>
              </div>
            )}
            {data.checkedAt && (
              <div>
                <dt>Latest check completed</dt>
                <dd>{new Date(data.checkedAt).toLocaleString()}</dd>
              </div>
            )}
            {data.lastSuccessAt && (
              <div>
                <dt>Last successful check</dt>
                <dd>
                  {new Date(data.lastSuccessAt).toLocaleString()} · historical
                  result
                </dd>
              </div>
            )}
          </dl>
          <Disclosure summary="How the key is used">
            <CheckList
              items={[
                "Saving a key contacts nobody and turns nothing on.",
                "The first successful check chooses your Luma calendar. A later key must belong to the same calendar.",
                "Guests arrive only when an event manager links an event and asks for them.",
              ]}
            />
          </Disclosure>
          <label className="field">
            <span>
              {data.hasCredential ? "Replacement API key" : "Calendar API key"}
            </span>
            <input
              type="password"
              autoComplete="new-password"
              value={apiKey}
              maxLength={512}
              onChange={(e) => setApiKey(e.target.value)}
              disabled={busy || !data.encryptionReady}
            />
          </label>
          <div className="forms-actions">
            <button
              className="button button-accent"
              disabled={
                busy || !data.encryptionReady || apiKey.trim().length < 16
              }
              onClick={() => open("save")}
            >
              {data.hasCredential ? "Replace key" : "Save key"}
            </button>
            <button
              className="button button-outline"
              disabled={
                busy ||
                !data.hasCredential ||
                !data.allowed ||
                data.mode === "blocked"
              }
              onClick={() => open("check")}
            >
              Check connection
            </button>
            {data.hasCredential && (
              <button
                className="button button-outline"
                disabled={busy}
                onClick={() => open("disconnect")}
              >
                Remove key
              </button>
            )}
          </div>
          {!data.allowed && (
            <p className="muted">
              Turn on Luma at the top of this page before checking the key.
            </p>
          )}
          {review && (
            <ConfirmDialog
              title={
                review === "save"
                  ? data.hasCredential
                    ? "Replace the Luma key?"
                    : "Save this Luma key?"
                  : review === "check"
                    ? "Check the connection to Luma?"
                    : "Remove the Luma key?"
              }
              line={
                review === "save"
                  ? "It is stored encrypted and checked later. Your Luma links are kept."
                  : review === "disconnect"
                    ? "Your Luma links stay on the website. The key itself is not cancelled at Luma."
                    : data.mode === "fixture"
                      ? "The key goes to the local test server only. Nothing is sent to Luma."
                      : "RotaPress asks Luma for your calendar. No guests are imported and nothing changes there."
              }
              confirmLabel={
                review === "save"
                  ? "Save key"
                  : review === "check"
                    ? "Check now"
                    : "Remove key"
              }
              tone={review === "disconnect" ? "danger" : "default"}
              busy={busy}
              problem={
                problem && (
                  <>
                    {problem}{" "}
                    <button
                      className="inline-button"
                      onClick={() => {
                        setReview(undefined);
                        refresh();
                      }}
                    >
                      Reload connection
                    </button>
                  </>
                )
              }
              onCancel={() => setReview(undefined)}
              onConfirm={() => void apply(data, review)}
            />
          )}
        </>
      )}
    </section>
  );
}
