"use client";
import { confirmDiscard } from "@/ui/confirm";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { errorMessage, request, useResource } from "@/ui/api";
import { Loading, Notice } from "@/ui/primitives";
import type { PackageWorkspace } from "../package_schemas";
import { EventPackageForm } from "./event-package-form";
import { EventPackageSources } from "./event-package-sources";
import { EventCheckoutNotice } from "./event-checkout-notice";

export type PackageMutation = (
  path: string,
  body: unknown,
  message: string,
) => Promise<PackageWorkspace | undefined>;
type Unsaved = { package: boolean; sources: Record<string, boolean> };

const hasUnsaved = (unsaved: Unsaved) =>
  unsaved.package || Object.values(unsaved.sources).some(Boolean);

function PackageManager({
  eventId,
  initial,
  disabled,
  active,
  onDirtyChange,
  onOpen,
}: {
  eventId: string;
  initial: PackageWorkspace;
  disabled: boolean;
  active: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onOpen?: (section: string) => void;
}) {
  const [workspace, setWorkspace] = useState(initial);
  const [selectedId, setSelectedId] = useState(initial.packages[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [packageDirty, setPackageDirty] = useState(false);
  const [sourceDirty, setSourceDirty] = useState<Record<string, boolean>>({});
  const [refreshVersion, setRefreshVersion] = useState(0);
  const dirty = packageDirty || Object.values(sourceDirty).some(Boolean);
  // Updated as soon as a form reports, before this panel renders again, so a
  // refresh that answers in between still sees the unsaved input.
  const unsaved = useRef<Unsaved>({ package: false, sources: {} });
  const operating = useRef(false);
  // Every refresh and save takes a ticket; only the newest may replace the
  // workspace, so a slow background response never overwrites newer data.
  const ticket = useRef(0);
  const endpoint = `/api/admin/events/${eventId}/packages`;
  const reportPackageDirty = useCallback((value: boolean) => {
    unsaved.current.package = value;
    setPackageDirty(value);
  }, []);
  const reportSourceDirty = useCallback((id: string, value: boolean) => {
    unsaved.current.sources[id] = value;
    setSourceDirty((current) =>
      current[id] === value ? current : { ...current, [id]: value },
    );
  }, []);
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  // A background refresh (opening the tab, returning to the window) never
  // disables or remounts the forms, and it leaves them alone while anything is
  // unsaved. Saved rows still remount when their saved version changes.
  const refresh = useCallback(async () => {
    if (operating.current || hasUnsaved(unsaved.current)) return;
    const current = ++ticket.current;
    try {
      const updated = await request<PackageWorkspace>(endpoint);
      if (current !== ticket.current || hasUnsaved(unsaved.current)) return;
      // Render at once: a keystroke between this check and a later render
      // would be lost when a newer saved version remounts its form.
      flushSync(() => {
        setWorkspace(updated);
        setError("");
      });
    } catch (cause) {
      if (current === ticket.current) setError(errorMessage(cause));
    }
  }, [endpoint]);
  useEffect(() => {
    if (!active) return;
    const update = () => {
      void refresh();
    };
    update();
    window.addEventListener("focus", update);
    return () => window.removeEventListener("focus", update);
  }, [active, refresh]);
  async function discardAndReload() {
    ticket.current += 1;
    operating.current = true;
    setBusy(true);
    setError("");
    try {
      setWorkspace(await request<PackageWorkspace>(endpoint));
      // Reset the forms only after the person agreed to discard their input.
      setRefreshVersion((version) => version + 1);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      operating.current = false;
      setBusy(false);
    }
  }
  const selected = workspace.packages.find((item) => item.id === selectedId);
  async function select(id: string) {
    if (id === selectedId) return;
    if (packageDirty && !(await confirmDiscard("Switch without saving?")))
      return;
    setSelectedId(id);
  }
  const mutate: PackageMutation = async (path, body, success) => {
    ticket.current += 1;
    operating.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const updated = await request<PackageWorkspace>(`${endpoint}${path}`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      setWorkspace(updated);
      setMessage(success);
      return updated;
    } catch (cause) {
      setError(errorMessage(cause));
      return undefined;
    } finally {
      operating.current = false;
      setBusy(false);
    }
  };
  return (
    <section
      className="event-packages-workspace"
      aria-label="Event packages"
      aria-busy={busy}
    >
      <p>
        Publish local offers with optional prices and links to Luma checkout.
        Add <strong>Published packages</strong> in the{" "}
        {onOpen ? (
          <button
            type="button"
            className="inline-button"
            onClick={() => onOpen("website")}
          >
            event page editor
          </button>
        ) : (
          <Link
            className="text-link"
            href={`/admin/events/${eventId}?tab=website`}
          >
            event page editor
          </Link>
        )}{" "}
        to display them.
      </p>
      {!workspace.checkoutAvailable && (
        <EventCheckoutNotice
          eventId={eventId}
          active={active}
          onOpen={onOpen}
        />
      )}
      <button
        type="button"
        className="inline-button"
        disabled={busy}
        onClick={async () => {
          if (
            dirty &&
            !(await confirmDiscard(
              "Reload and lose your changes?",
              "What you entered is replaced by the saved version.",
              "Reload",
            ))
          )
            return;
          void discardAndReload();
        }}
      >
        Reload packages
      </button>
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}
      <div className="event-packages-editing">
        <aside className="panel event-package-list" aria-label="Saved packages">
          <h3>Packages</h3>
          {workspace.packages.length ? (
            workspace.packages.map((item) => (
              <button
                type="button"
                className="event-package-choice"
                key={item.id}
                aria-current={item.id === selectedId ? "true" : undefined}
                disabled={busy}
                onClick={() => select(item.id)}
                aria-label={`Edit package ${item.draft.title}`}
              >
                <strong>{item.draft.title}</strong>
                <span>
                  {item.published
                    ? "Published offer + saved draft"
                    : "Private draft"}
                </span>
              </button>
            ))
          ) : (
            <p>No packages yet.</p>
          )}
          {workspace.canEdit && (
            <button
              type="button"
              className="button button-outline"
              disabled={busy || disabled}
              onClick={() => select("")}
            >
              New package
            </button>
          )}
        </aside>
        <EventPackageForm
          key={`${selected?.id ?? "new"}:${selected?.version ?? 0}:${refreshVersion}`}
          record={selected}
          workspace={workspace}
          disabled={disabled || busy}
          mutate={mutate}
          onSelected={setSelectedId}
          onDirty={reportPackageDirty}
        />
      </div>
      <EventPackageSources
        key={refreshVersion}
        sources={workspace.sources}
        disabled={disabled || busy || !workspace.canEdit}
        canPublish={workspace.canPublish}
        mutate={mutate}
        onDirty={reportSourceDirty}
      />
    </section>
  );
}

export function EventPackagesPanel({
  eventId,
  disabled,
  active,
  onDirtyChange,
  onOpen,
}: {
  eventId: string;
  disabled: boolean;
  active: boolean;
  onDirtyChange: (dirty: boolean) => void;
  /** Opens another section of the event workspace. */
  onOpen?: (section: string) => void;
}) {
  const { data, error, refresh } = useResource<PackageWorkspace>(
    `/api/admin/events/${eventId}/packages`,
  );
  if (error)
    return (
      <Notice>
        {error}{" "}
        <button type="button" className="inline-button" onClick={refresh}>
          Try again
        </button>
      </Notice>
    );
  return data ? (
    <PackageManager
      eventId={eventId}
      initial={data}
      disabled={disabled}
      active={active}
      onDirtyChange={onDirtyChange}
      onOpen={onOpen}
    />
  ) : (
    <Loading />
  );
}
