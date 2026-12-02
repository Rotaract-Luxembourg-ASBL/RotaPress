"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { request, errorMessage } from "@/ui/api";
import { useRequestResource } from "@/ui/request-resource";
import { CollectionPagination } from "@/ui/collection-pagination";
import { ConfirmDialog } from "@/ui/dialog";
import { Loading, Notice } from "@/ui/primitives";
import type { LumaSyncDto } from "../sync_schemas";
import { ReconciliationJobs } from "./reconciliation-jobs";
import { LumaGuestPurchasePanel } from "./luma-guest-purchase-panel";

export function EventLumaSyncPanel({ eventId }: { eventId: string }) {
  const params = useSearchParams();
  const sourceId = params.get("sourceId");
  const requestedPage = Number(params.get("lumaPage"));
  const page =
    Number.isInteger(requestedPage) &&
    requestedPage > 0 &&
    requestedPage <= 100000
      ? requestedPage
      : 1;
  function select(id: string) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("sourceId", id);
    else url.searchParams.delete("sourceId");
    url.searchParams.delete("lumaPage");
    window.history.replaceState(null, "", url.pathname + url.search);
  }
  function changePage(next: number) {
    const url = new URL(window.location.href);
    if (next === 1) url.searchParams.delete("lumaPage");
    else url.searchParams.set("lumaPage", String(next));
    window.history.replaceState(null, "", url.pathname + url.search);
  }
  return (
    <SourceLumaSyncPanel
      key={`${eventId}:${sourceId ?? "registration"}`}
      eventId={eventId}
      sourceId={sourceId}
      onSelect={select}
      page={page}
      onPage={changePage}
    />
  );
}

function SourceLumaSyncPanel({
  eventId,
  sourceId,
  onSelect,
  page,
  onPage,
}: {
  eventId: string;
  sourceId: string | null;
  onSelect: (sourceId: string) => void;
  page: number;
  onPage: (page: number) => void;
}) {
  const endpoint = `/api/admin/events/${eventId}/luma-api`;
  const query = new URLSearchParams({ page: String(page) });
  if (sourceId) query.set("sourceId", sourceId);
  const { data, error, refresh } = useRequestResource<LumaSyncDto>(
    `${endpoint}?${query}`,
  );
  const [providerId, setProviderId] = useState("");
  const [review, setReview] = useState<{
    action: "link" | "configure" | "reconcile";
    version: number;
    requestId: string;
    sourceId: string;
    sourceLabel: string;
    sourceUrl: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const activeJob = data?.jobs?.some(
    (job) => job.status === "pending" || job.status === "processing",
  );
  const selectedSource = data?.sources.find(
    (source) => source.id === data.sourceId,
  );
  useEffect(() => {
    window.addEventListener("event-registration-updated", refresh);
    return () =>
      window.removeEventListener("event-registration-updated", refresh);
  }, [refresh]);
  function open(action: "link" | "configure" | "reconcile") {
    if (!data?.sourceId || !selectedSource) return;
    setReview({
      action,
      version: data.version,
      requestId: crypto.randomUUID(),
      sourceId: data.sourceId,
      sourceLabel: selectedSource.label,
      sourceUrl: selectedSource.url,
    });
    setProblem(undefined);
  }
  async function apply(current: NonNullable<typeof review>, enabled: boolean) {
    setBusy(true);
    setProblem(undefined);
    try {
      await request(`${endpoint}/${current.action}`, {
        method: "POST",
        body: JSON.stringify({
          expectedVersion: current.version,
          sourceId: current.sourceId,
          confirmed: true,
          ...(current.action === "link"
            ? { providerEventId: providerId }
            : current.action === "configure"
              ? { enabled: !enabled }
              : { requestId: current.requestId }),
        }),
      });
      setReview(undefined);
      refresh();
    } catch (cause) {
      setProblem(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  const panel = (
    <section
      className="panel form-stack"
      aria-label="Luma guest reconciliation"
    >
      <div
        role="region"
        aria-label="Luma reconciliation controls"
        className="form-stack"
      >
        <div>
          <h2>Luma guest reconciliation</h2>
          <p>
            Keep a private, read-only copy of provider guest records for this
            booking source. Switch sources above to review their own records and
            history.
          </p>
        </div>
        {error && (
          <Notice>
            {error}{" "}
            <button type="button" className="inline-button" onClick={refresh}>
              Try again
            </button>
            {sourceId && (
              <>
                {" "}
                <button
                  type="button"
                  className="inline-button"
                  onClick={() => onSelect("")}
                >
                  Return to registration source
                </button>
              </>
            )}
          </Notice>
        )}
        {!data ? (
          !error && <Loading />
        ) : (
          <>
            {data.mode === "fixture" && (
              <Notice kind="info">
                Synthetic local provider. These records do not verify live Luma
                access.
              </Notice>
            )}
            {data.reason && <Notice kind="info">{data.reason}</Notice>}
            {data.providerEventId ? (
              <>
                <p className="status-badge">
                  {data.enabled
                    ? "Reconciliation enabled"
                    : "Reconciliation disabled"}
                </p>
                <p>
                  Linked API event:{" "}
                  <strong className="break-words">
                    {data.providerEventId}
                  </strong>
                </p>
                <p>
                  {data.lastSuccessAt
                    ? `Last complete reconciliation: ${new Date(data.lastSuccessAt).toLocaleString()}`
                    : "No complete reconciliation yet."}
                </p>
                <div className="forms-actions">
                  <button
                    className="button button-accent"
                    disabled={
                      busy ||
                      activeJob ||
                      !data.enabled ||
                      !data.available ||
                      !data.sourceId
                    }
                    onClick={() => open("reconcile")}
                  >
                    Review guest reconciliation
                  </button>
                  {data.canConfigure && (
                    <button
                      className="button button-outline"
                      disabled={busy || !data.available}
                      onClick={() => open("configure")}
                    >
                      {data.enabled
                        ? "Review disabling reconciliation"
                        : "Review enabling reconciliation"}
                    </button>
                  )}
                  <button
                    className="button button-outline"
                    disabled={busy}
                    onClick={refresh}
                  >
                    Refresh reconciliation status
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>
                  No API event linked. A manager must explicitly select the
                  manageable Luma event that matches the selected booking
                  source's URL.
                </p>
                {data.canConfigure && (
                  <>
                    <label className="field">
                      Luma API event ID
                      <input
                        value={providerId}
                        onChange={(e) => setProviderId(e.target.value)}
                        maxLength={104}
                        placeholder="evt-…"
                        disabled={busy}
                      />
                    </label>
                    <div>
                      <button
                        className="button button-outline"
                        disabled={
                          busy ||
                          !data.available ||
                          !data.sourceId ||
                          !providerId.startsWith("evt-")
                        }
                        onClick={() => open("link")}
                      >
                        Review API event link
                      </button>
                    </div>
                  </>
                )}
              </>
            )}
            <p>
              Reconciliation imports names, email addresses, approval status and
              ticket counts only. It grants no membership, guest access, payment
              or prize eligibility. Missing records are retained and labelled,
              never silently deleted.
            </p>
            {data.sourceId && (
              <ReconciliationJobs
                key={data.sourceId}
                jobs={data.jobs ?? []}
                endpoint={endpoint}
                refresh={refresh}
                sourceId={data.sourceId}
              />
            )}
            {data.runs.length > 0 && (
              <div>
                <h3>Recent import attempts</h3>
                <ul className="content-rows">
                  {data.runs.map((run) => (
                    <li className="content-row" key={run.id}>
                      <div>
                        <strong>
                          {run.status === "succeeded"
                            ? `Complete · ${run.guestCount} provider ${run.guestCount === 1 ? "record" : "records"}`
                            : run.status === "running"
                              ? "In progress"
                              : run.status === "interrupted"
                                ? "Interrupted"
                                : "Failed"}
                        </strong>
                        <p className="small muted">
                          {new Date(run.startedAt).toLocaleString()}
                        </p>
                        {run.message && <p>{run.message}</p>}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
      {data && (
        <div className="form-stack" aria-label="Private imported guests">
          <h3>Private provider records</h3>
          {selectedSource && (
            <p>
              Booking source: <strong>{selectedSource.label}</strong>
            </p>
          )}
          <p>Provider observations are historical, not current eligibility.</p>
          <ul className="content-rows">
            {data.guests.map((guest) => (
              <li className="content-row" key={guest.id}>
                <div>
                  <strong>{guest.name || "Name not supplied"}</strong>
                  <p className="small break-words">{guest.email}</p>
                  <p className="small muted">
                    {guest.approvalStatus.replaceAll("_", " ")} ·{" "}
                    {guest.ticketCount} tickets ·{" "}
                    {guest.present
                      ? "Returned in last complete reconciliation"
                      : "Not returned in last complete reconciliation"}
                  </p>
                  <p className="small muted">
                    Last observed {new Date(guest.observedAt).toLocaleString()}
                  </p>
                </div>
                <LumaGuestPurchasePanel
                  eventId={eventId}
                  guestId={guest.id}
                  name={guest.name ?? ""}
                  sourceLabel={selectedSource?.label ?? "Luma source"}
                />
              </li>
            ))}
          </ul>
          <CollectionPagination
            page={data.page}
            pageSize={data.pageSize}
            total={data.count}
            onPage={onPage}
            noun="retained records"
          />
        </div>
      )}
      {data && review && (
        <ConfirmDialog
          title={
            review.action === "link"
              ? "Link this Luma event?"
              : review.action === "configure"
                ? data.enabled
                  ? "Stop guest updates from Luma?"
                  : "Allow guest updates from Luma?"
                : "Bring in guests from Luma?"
          }
          item={review.sourceLabel}
          detail={review.sourceUrl}
          line={
            review.action === "link"
              ? "RotaPress checks that you manage it in Luma. It cannot be swapped for another event later."
              : review.action === "configure"
                ? data.enabled
                  ? "Guests already brought in and your checkout links are kept."
                  : "Nothing is brought in until you ask for it."
                : "Up to 1,000 guests are read from Luma. Your own registrations are not changed."
          }
          confirmLabel={
            review.action === "link"
              ? "Link event"
              : review.action === "configure"
                ? data.enabled
                  ? "Turn off"
                  : "Turn on"
                : "Bring in guests"
          }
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
                  Reload current state
                </button>
              </>
            )
          }
          onCancel={() => setReview(undefined)}
          onConfirm={() => void apply(review, data.enabled)}
        >
          {review.action === "reconcile" && (
            <details className="dialog-details">
              <summary>Details</summary>
              <p>
                It runs in the background and tries again for a short while if
                Luma is busy. You can cancel it before it finishes. Changing
                the event, registration or Luma settings cancels it.
                {data.mode === "fixture" &&
                  " This installation uses a local test server, not Luma."}
              </p>
            </details>
          )}
        </ConfirmDialog>
      )}
    </section>
  );
  const content =
    data && !data.available ? (
      <details className="event-retained-integration">
        <summary>Luma guest imports (unavailable)</summary>
        {panel}
      </details>
    ) : (
      panel
    );
  return (
    <div className="form-stack">
      {data && (
        <section className="panel form-stack" aria-label="Luma booking source">
          <label>
            Booking source
            <select
              value={data.sourceId ?? ""}
              disabled={busy || Boolean(review)}
              onChange={(event) => onSelect(event.target.value)}
            >
              {!data.sourceId && (
                <option value="" disabled>
                  Select a booking source
                </option>
              )}
              {data.sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.label}
                  {source.enabled ? "" : " (disabled)"}
                </option>
              ))}
            </select>
          </label>
          {selectedSource && (
            <p className="break-words">{selectedSource.url}</p>
          )}
          <p className="field-help">
            Each source has its own API link, guest records and import history.
            Additional sources are configured in Packages.
          </p>
        </section>
      )}
      {content}
    </div>
  );
}
