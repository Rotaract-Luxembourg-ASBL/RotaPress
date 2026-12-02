"use client";
import { confirmDialog } from "@/ui/confirm";
import { ChoiceCards, Disclosure, StatusHeader } from "./settings-widgets";
import { useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import type { DomainWorkspace } from "@/core/organization/domain_schemas";
import { errorMessage, request, useResource } from "./api";
import { Loading, Notice } from "./primitives";

export function DomainSettings() {
  const params = useSearchParams();
  const [eventId, setEventId] = useState(params.get("event") ?? "");
  const {
    data,
    error: loadError,
    refresh,
  } = useResource<DomainWorkspace>("/api/admin/settings/domains");
  const events = useResource<{
    events: { id: string; title: string; archived: boolean }[];
  }>(data?.canManage ? "/api/admin/events" : null);
  const [hostname, setHostname] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function mutate(input: unknown, method: "POST" | "PATCH") {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await request("/api/admin/settings/domains", {
        method,
        body: JSON.stringify(input),
      });
      setMessage(
        method === "POST"
          ? "Domain added. Follow the steps below to show it is yours."
          : "Domain updated.",
      );
      if (method === "POST") setHostname("");
      refresh();
    } catch (cause) {
      setError(errorMessage(cause));
      refresh();
    } finally {
      setBusy(false);
    }
  }
  function add(event: FormEvent) {
    event.preventDefault();
    void mutate({ hostname, eventId: eventId || null }, "POST");
  }
  return (
    <section className="form-stack">
      {loadError && <Notice>{loadError}</Notice>}
      {!data && !loadError && <Loading />}
      {data && (
        <>
          <StatusHeader
            tone="success"
            icon="globe"
            title={`Your website is at ${data.origin.replace(/^https?:\/\//, "")}`}
            detail="Visitors, sign-in and links in emails all use this address."
            badge="In use"
          />
          <Disclosure summary="Technical details">
            <dl className="settings-facts">
              <div>
                <dt>Active application address</dt>
                <dd>{data.origin}</dd>
              </div>
              <div>
                <dt>Google callback</dt>
                <dd>{data.callbackUrl}</dd>
              </div>
            </dl>
            <p>
              The active address comes from the server’s APP_URL setting.
              Checking a domain here does not change sign-in, canonical links or
              CORS.
            </p>
          </Disclosure>
        </>
      )}
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}
      {data?.canManage && (
        <form className="panel form-stack" onSubmit={add}>
          <h2>Use your own web address</h2>
          <ChoiceCards
            legend="What should this domain open?"
            name="domain-destination"
            disabled={busy}
            value={eventId ? "event" : "club"}
            onChange={(value) =>
              setEventId(
                value === "club"
                  ? ""
                  : (events.data?.events.find((event) => !event.archived)?.id ??
                      "select"),
              )
            }
            options={[
              {
                value: "club",
                label: "Club website",
                description: "For example www.yourclub.org.",
              },
              {
                value: "event",
                label: "One event",
                description: "A short address for a single event's page.",
              },
            ]}
          />
          {eventId && (
            <label>
              Event
              <select
                value={eventId}
                required
                disabled={busy}
                onChange={(e) => setEventId(e.target.value)}
              >
                <option value="select">Choose an event</option>
                {events.data?.events
                  .filter((event) => !event.archived)
                  .map((event) => (
                    <option key={event.id} value={event.id}>
                      {event.title}
                    </option>
                  ))}
              </select>
              <span className="field-help">
                The event keeps its normal address too.
              </span>
            </label>
          )}
          {events.error && <Notice>{events.error}</Notice>}
          <label>
            Domain name
            <input
              value={hostname}
              onChange={(e) => setHostname(e.target.value)}
              placeholder="www.yourclub.org"
              maxLength={253}
              required
              disabled={busy}
            />
          </label>
          <button
            className="button button-accent"
            disabled={busy || !hostname.trim() || eventId === "select"}
          >
            {busy ? "Working…" : "Add domain"}
          </button>
        </form>
      )}
      {data && data.items.length > 0 && (
        <h2 className="settings-list-heading">Your domain names</h2>
      )}
      {data?.items.map((domain) => (
        <article className="panel form-stack" key={domain.id}>
          <div className="settings-row">
            <h3>{domain.hostname}</h3>
            <span className="status-badge">
              {domain.active
                ? "In use"
                : domain.verifiedAt
                  ? "Checked, not switched yet"
                  : "Waiting for check"}
            </span>
          </div>
          <p>
            Opens: <strong>{domain.eventTitle ?? "Club website"}</strong>
          </p>
          {domain.eventId && (
            <label>
              Address of the event page
              <input
                readOnly
                value={domain.destinationUrl}
                onFocus={(e) => e.target.select()}
              />
              <span className="field-help">
                After the check, your hosting forwards this domain to the
                address above.
              </span>
            </label>
          )}
          {domain.active ? (
            <p>
              Keep this TXT record at your domain provider: RotaPress checks it
              again later.
            </p>
          ) : (
            <ol className="settings-steps">
              <li>
                Where you bought the domain, open its DNS settings and add a TXT
                record with the name and value below.
              </li>
              <li>
                Come back and choose Check the record. It can take an hour to be
                visible.
              </li>
              <li>Keep the record: RotaPress checks it again later.</li>
            </ol>
          )}
          <label>
            TXT record name
            <input
              readOnly
              value={domain.recordName}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <label>
            TXT record value
            <input
              readOnly
              value={domain.recordValue}
              onFocus={(e) => e.target.select()}
            />
          </label>
          {domain.verifiedAt && (
            <p className="field-help">
              Last checked {new Date(domain.verifiedAt).toLocaleString()}.
            </p>
          )}
          {data.canManage && (
            <div className="form-actions">
              <button
                className="button button-outline"
                disabled={busy}
                onClick={() =>
                  void mutate({ id: domain.id, operation: "verify" }, "PATCH")
                }
              >
                Check the record
              </button>
              {!domain.active && (
                <details>
                  <summary>More actions</summary>
                  <button
                    className="inline-button"
                    disabled={busy}
                    onClick={async () => {
                      if (
                        await confirmDialog({
                          title: "Remove this web address?",
                          item: domain.hostname,
                          line: "Nothing changes at your domain provider.",
                          confirmLabel: "Remove",
                          tone: "danger",
                        })
                      )
                        void mutate(
                          { id: domain.id, operation: "remove" },
                          "PATCH",
                        );
                    }}
                  >
                    Remove this domain
                  </button>
                </details>
              )}
            </div>
          )}
        </article>
      ))}
      <Disclosure summary="Switching the website to a new domain">
        <p>
          The last part is done at your hosting, usually by whoever installed
          RotaPress:
        </p>
        <ol className="settings-steps">
          <li>Point the domain to your hosting and turn on HTTPS.</li>
          <li>
            Set the website address (APP_URL) to the new HTTPS address and
            restart the application.
          </li>
          <li>
            If you use Google sign-in, add the new address in Google and check
            sign-in again.
          </li>
          <li>Forward the old domain to the new one at your hosting.</li>
        </ol>
      </Disclosure>
    </section>
  );
}
