"use client";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { errorMessage, request } from "@/ui/api";
import { useRequestResource } from "@/ui/request-resource";
import { useCollectionLocation } from "@/ui/collection-location";
import {
  Collection,
  CollectionRow,
  CollectionToolbar,
  StatusBadge,
} from "@/ui/collection";
import { CollectionPagination } from "@/ui/collection-pagination";
import type {
  AutomationConnection,
  TokenCollection,
} from "../token_collection";
import { Loading, Notice } from "@/ui/primitives";
import {
  connectionInput,
  scopeDefinitions,
  type AutomationScope,
} from "../scopes";
import type { AutomationTransport } from "../availability_schemas";
import { ScopePicker } from "./scope-picker";
import {
  ReferenceCoverage,
  ReferenceOrigins,
  referenceEntries,
} from "./reference-origins";

const endpoint = "/api/admin/integrations/automation";
type IssuedConnection = { id: string; key: string; expiresAt: string };
const credential = "access key";

/**
 * One person's access keys for one kind of access: the list, the key that was
 * just created, and the two actions. The form and the list share this, so they
 * can sit in different places on a page.
 */
export function useAccessKeys(transport: AutomationTransport) {
  const { params, change } = useCollectionLocation();
  const query = (params.get("tokenSearch") ?? "").slice(0, 160);
  const rawPage = Number(params.get("tokenPage"));
  const page =
    Number.isInteger(rawPage) && rawPage > 0 && rawPage <= 100000 ? rawPage : 1;
  const { data, error, refresh } = useRequestResource<TokenCollection>(
    `${endpoint}?${new URLSearchParams({ transport, search: query, page: String(page) })}`,
  );
  const [issued, setIssued] = useState<IssuedConnection>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  // A notice is shown where its action was taken: by the form or by the list.
  const [notice, setNotice] = useState<{
    by: "form" | "list";
    kind: "problem" | "success";
    text: string;
  }>();
  /** Creates a key from the form's values. True when one was issued. */
  async function create(input: unknown) {
    if (pending.current || issued) return false;
    const parsed = connectionInput.safeParse(input);
    if (!parsed.success) {
      setNotice({
        by: "form",
        kind: "problem",
        text: parsed.error.issues.map((issue) => issue.message).join(" "),
      });
      return false;
    }
    pending.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      setIssued(
        await request<IssuedConnection>(endpoint, {
          method: "POST",
          body: JSON.stringify(parsed.data),
        }),
      );
      refresh();
      change({ tokenSearch: "", tokenPage: "" }, false);
      return true;
    } catch (cause) {
      setNotice({ by: "form", kind: "problem", text: errorMessage(cause) });
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function revoke(connection: AutomationConnection) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      await request(endpoint, {
        method: "DELETE",
        body: JSON.stringify({ id: connection.id }),
      });
      if (issued?.id === connection.id) setIssued(undefined);
      setNotice({
        by: "list",
        kind: "success",
        text: `Revoked ${connection.name || credential}.`,
      });
      refresh();
    } catch (cause) {
      setNotice({ by: "list", kind: "problem", text: errorMessage(cause) });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function copy() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.key);
      setNotice({
        by: "form",
        kind: "success",
        text: `${transport === "rest" ? "Token" : "Key"} copied. Store it in your client's protected credentials.`,
      });
    } catch {
      setNotice({
        by: "form",
        kind: "problem",
        text: "Copying is unavailable. Select the credential and copy it manually.",
      });
    }
  }
  return {
    transport,
    query,
    setQuery: (search: string) =>
      change({ tokenSearch: search, tokenPage: "" }, false),
    setPage: (next: number) => change({ tokenPage: next }, false),
    data,
    error,
    refresh,
    issued,
    saved: () => setIssued(undefined),
    busy,
    notice,
    create,
    revoke,
    copy,
  };
}
export type AccessKeys = ReturnType<typeof useAccessKeys>;

function KeyNotice({ keys, by }: { keys: AccessKeys; by: "form" | "list" }) {
  if (keys.notice?.by !== by) return null;
  return (
    <Notice kind={keys.notice.kind === "success" ? "success" : undefined}>
      {keys.notice.text}
    </Notice>
  );
}

/** The API page: create a key, then the keys this person holds. */
export function TokenSettings({
  transport,
  onTest,
}: {
  transport: AutomationTransport;
  onTest: (key: string) => void;
}) {
  const keys = useAccessKeys(transport);
  return (
    <div className="automation-settings">
      <AccessKeyForm keys={keys} onTest={onTest} />
      <AccessKeyList keys={keys} />
    </div>
  );
}

export function AccessKeyForm({
  keys,
  onTest,
}: {
  keys: AccessKeys;
  onTest: (key: string) => void;
}) {
  const { transport, issued, busy } = keys;
  const rest = transport === "rest";
  const [name, setName] = useState("");
  const [origins, setOrigins] = useState("");
  const [expiresIn, setExpiresIn] = useState(3600);
  const [scopes, setScopes] = useState<AutomationScope[]>(["website:read"]);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const created = await keys.create({
      transport,
      name,
      scopes,
      expiresIn,
      sourceOrigins: scopes.includes("sources:read")
        ? referenceEntries(origins)
        : [],
    });
    if (created) setName("");
  }
  return (
    <section className="panel" aria-labelledby="create-access-key-title">
      <h2 id="create-access-key-title">Create an access key</h2>
      <p>
        {rest
          ? "Give a script or another app access to the parts of RotaPress you choose."
          : "For an app or script that asks for a key instead of a sign-in."}
      </p>
      <p className="small muted">
        A key works for at most eight hours and stops when you sign out.
        Creating one needs a recent sign-in.{" "}
        <Link href={`/sign-in?reauth=1&next=/admin/integrations/${transport}`}>
          Sign in again
        </Link>
      </p>
      <KeyNotice keys={keys} by="form" />
      {issued ? (
        <div
          className="credential-issued form-stack"
          aria-labelledby="credential-issued-title"
        >
          <h3 id="credential-issued-title">Save your access key</h3>
          <p>
            Shown once. Store it in protected client settings, outside prompts
            and shared documents.
          </p>
          <label>
            New access key
            <input
              type="password"
              value={issued.key}
              readOnly
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <p>Expires {new Date(issued.expiresAt).toLocaleString()}.</p>
          <div className="actions">
            <button className="button button-accent" onClick={keys.copy}>
              Copy key
            </button>
            <button
              className="button button-outline"
              onClick={() => onTest(issued.key)}
            >
              Use in {rest ? "live tester" : "connection test"}
            </button>
            <button className="button button-outline" onClick={keys.saved}>
              I saved the key
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={create} className="automation-form">
          <div className="credential-fields">
            <label>
              Name for this key
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                minLength={2}
                maxLength={80}
                placeholder={
                  rest ? "Website import script" : "Local content assistant"
                }
                disabled={busy}
              />
            </label>
            <label>
              Expires after
              <select
                value={expiresIn}
                onChange={(event) => setExpiresIn(Number(event.target.value))}
                disabled={busy}
              >
                <option value={1800}>30 minutes</option>
                <option value={3600}>1 hour</option>
                <option value={14400}>4 hours</option>
                <option value={28800}>8 hours</option>
              </select>
            </label>
          </div>
          <ScopePicker value={scopes} onChange={setScopes} disabled={busy} />
          {scopes.includes("sources:read") && (
            <ReferenceOrigins
              value={origins}
              onChange={setOrigins}
              disabled={busy}
            />
          )}
          <div className="actions">
            <button
              className="button button-accent"
              disabled={busy || scopes.length === 0}
            >
              {busy ? "Creating…" : "Create access key"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/** The keys this person holds, each with a way to end it. */
export function AccessKeyList({
  keys,
  onCreate,
}: {
  keys: AccessKeys;
  /** Where the form is elsewhere on the page: a button that leads to it. */
  onCreate?: () => void;
}) {
  const { transport, query, setQuery, data, error, refresh, busy } = keys;
  const rest = transport === "rest";
  return (
    <section className="panel" aria-labelledby="your-access-keys-title">
      <header className="automation-list-heading">
        <h2 id="your-access-keys-title">
          {rest ? "Your access keys" : "Access keys"}
        </h2>
        {onCreate && (
          <button className="button button-outline" onClick={onCreate}>
            New access key
          </button>
        )}
      </header>
      {rest && (
        <p className="small muted">
          Created by your account. Revoking a key stops it at once; create a new
          one to reconnect.
        </p>
      )}
      <KeyNotice keys={keys} by="list" />
      {data && !error && !query && data.total === 0 ? (
        // Nothing to search or page through yet: one line says so.
        <p className="muted automation-list-empty">
          {rest
            ? "No access keys yet. Create one above to connect another app."
            : "No access keys yet."}
        </p>
      ) : (
        <Collection
          label="Access key results"
          noun="Access key"
          detailLabel="Expires"
          toolbar={
            <CollectionToolbar
              searchLabel="Search access keys"
              query={query}
              onQuery={setQuery}
            >
              <button
                className="button button-outline"
                onClick={refresh}
                disabled={busy}
              >
                Refresh keys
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
                noun="access keys"
                onPage={keys.setPage}
              />
            )
          }
        >
          {error ? (
            <Notice>
              {error}{" "}
              <button className="inline-button" onClick={refresh}>
                Try again
              </button>
            </Notice>
          ) : !data ? (
            <Loading />
          ) : !data.connections.length ? (
            <div>
              <p>
                {query
                  ? "No access keys match your search."
                  : rest
                    ? "No access keys yet. Create one above to connect another app."
                    : "No access keys yet."}
              </p>
              {query && (
                <button
                  className="button button-outline"
                  onClick={() => setQuery("")}
                >
                  Clear credential search
                </button>
              )}
            </div>
          ) : (
            <ul className="admin-collection-rows">
              {data.connections.map((connection) => (
                <CollectionRow
                  key={connection.id}
                  title={connection.name || credential}
                  status={
                    <StatusBadge
                      tone={
                        connection.enabled && !connection.expired
                          ? "success"
                          : "neutral"
                      }
                    >
                      {connection.expired
                        ? "Expired"
                        : connection.enabled
                          ? "Issued · session required"
                          : "Disabled"}
                    </StatusBadge>
                  }
                  detail={{
                    label: "Expires",
                    value: connection.expiresAt ? (
                      <time dateTime={connection.expiresAt}>
                        {new Date(connection.expiresAt).toLocaleString()}
                      </time>
                    ) : (
                      "No recorded expiry"
                    ),
                  }}
                  description={
                    <details>
                      <summary>
                        {connection.scopes.length} allowed actions
                      </summary>
                      <ul>
                        {connection.scopes.map((scope) => (
                          <li key={scope}>{scopeDefinitions[scope].label}</li>
                        ))}
                      </ul>
                      {connection.sourceOrigins.length > 0 && (
                        <ReferenceCoverage rules={connection.sourceOrigins} />
                      )}
                    </details>
                  }
                  actions={
                    <button
                      className="button button-outline"
                      disabled={busy}
                      onClick={() => void keys.revoke(connection)}
                      aria-label={`Revoke ${connection.name || credential}`}
                    >
                      Revoke
                    </button>
                  }
                />
              ))}
            </ul>
          )}
        </Collection>
      )}
    </section>
  );
}
