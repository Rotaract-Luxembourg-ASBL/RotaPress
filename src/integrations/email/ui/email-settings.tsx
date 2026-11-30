"use client";
import { useRef, useState, type MouseEvent } from "react";
import { PageHeading, Notice, Loading } from "@/ui/primitives";
import { useCurrentUser } from "@/ui/admin-shell";
import { request, useResource, errorMessage } from "@/ui/api";
import { ActionsMenu } from "@/ui/actions-menu";
import { Dialog } from "@/ui/dialog";
import { Icon } from "@/ui/icon";
import {
  CheckList,
  Disclosure,
  SettingsBack,
  StatusHeader,
} from "@/ui/settings-widgets";
import { EmailConnectionDialog } from "./email-connection-dialog";
import { EmailTemplateEditor } from "./email-template-editor";
import { EmailServerConnection } from "./email-server-connection";
import { emailTemplateCatalogue } from "../email_templates";
import type {
  EmailConnectionView,
  EmailTemplateKey,
  EmailWorkspace,
} from "../email_schemas";

const endpoint = "/api/admin/integrations/email";
function closeConnectionMenu(event: MouseEvent<HTMLButtonElement>) {
  const menu = event.currentTarget.closest("details");
  menu?.removeAttribute("open");
  menu?.querySelector("summary")?.focus();
}
/** Whether emails leave this website, and from which address. */
function EmailStatus({ data }: { data: EmailWorkspace }) {
  const selected = data.connections.find((c) => c.isDefault);
  if (
    (selected && !data.remoteEnabled) ||
    (!selected && data.server.provider && !data.server.ready)
  )
    return (
      <StatusHeader
        tone="warning"
        title="Email sending is turned off"
        detail="No emails leave this website. Whoever installed RotaPress can turn sending on."
        badge="Off"
      />
    );
  if (selected)
    return (
      <StatusHeader
        tone="success"
        icon="mail"
        title={`Emails are sent from ${selected.senderEmail}`}
        detail={`As “${selected.senderName}”, using ${selected.name}.`}
        badge="Ready"
      />
    );
  if (!data.server.ready)
    return (
      <StatusHeader
        tone="warning"
        title="Email is not set up yet"
        detail={
          data.canManageConnections
            ? "Add an email account below so the website can send sign-in codes and notifications."
            : "The club's owner can add an email account here."
        }
        badge="Needs setup"
      />
    );
  if (data.server.provider === "development")
    return (
      <StatusHeader
        tone="neutral"
        icon="mail"
        title="Test mode: emails are not delivered"
        detail="Messages are kept on this computer for testing and reach no real inbox."
        badge="Test mode"
      />
    );
  return (
    <StatusHeader
      tone="success"
      icon="mail"
      title={`Emails are sent from ${data.server.senderEmail}`}
      detail={`As “${data.server.senderName}”, using the sender set during installation.`}
      badge="Ready"
    />
  );
}

export function EmailSettings() {
  const me = useCurrentUser();
  const resource = useResource<EmailWorkspace>(endpoint);
  const [saved, setSaved] = useState<EmailWorkspace>();
  const [tab, setTab] = useState("connections");
  const [template, setTemplate] = useState<EmailTemplateKey>("calendar_update");
  const [dirty, setDirty] = useState(false);
  const [connection, setConnection] = useState<EmailConnectionView | "new">();
  const [deletion, setDeletion] = useState<EmailConnectionView>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [receipt, setReceipt] = useState<string>();
  const inFlight = useRef(false);
  const data = saved ?? resource.data;
  async function act(operation: string, values: unknown) {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    setReceipt(undefined);
    try {
      setSaved(
        await request<EmailWorkspace>(endpoint, {
          method: "POST",
          body: JSON.stringify({ operation, values }),
        }),
      );
      setReceipt(
        operation === "testConnection"
          ? `Test email sent to ${me.actor?.email ?? "your own address"}. Check that inbox to confirm it arrived.`
          : operation === "publishTemplate"
            ? "Design published. Emails use it from now on."
            : operation === "saveTemplate"
              ? "Draft saved. Emails still use the published design."
              : operation === "useConnection"
                ? "Emails are now sent with this account."
                : operation === "deleteConnection"
                  ? "Email account deleted."
                  : "Email account saved. Send a test email before sending with it.",
      );
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  if (!data)
    return resource.error ? (
      <>
        <Notice>{resource.error}</Notice>
        <button className="button button-outline" onClick={resource.refresh}>
          Try again
        </button>
      </>
    ) : (
      <Loading />
    );
  const actionValues = (c?: EmailConnectionView) => ({
    id: c?.id ?? null,
    expectedVersion: c?.version ?? 0,
  });
  const row = data.templates.find((t) => t.key === template)!;
  return (
    <div className="email-workspace">
      <SettingsBack />
      <PageHeading
        title="Email sending"
        description="Choose who your emails come from and how they look."
      />
      <EmailStatus data={data} />
      <div className="email-tabs" role="tablist" aria-label="Email settings">
        <button
          role="tab"
          id="email-connections-tab"
          aria-controls="email-connections"
          aria-selected={tab === "connections"}
          onClick={() => setTab("connections")}
        >
          Sending
        </button>
        <button
          role="tab"
          id="email-templates-tab"
          aria-controls="email-templates"
          aria-selected={tab === "templates"}
          onClick={() => setTab("templates")}
        >
          Email designs
        </button>
      </div>
      {error && !connection && <Notice>{error}</Notice>}
      {receipt && <Notice kind="success">{receipt}</Notice>}
      <section
        id="email-connections"
        role="tabpanel"
        aria-labelledby="email-connections-tab"
        hidden={tab !== "connections"}
      >
        <div className="email-section-heading">
          <div>
            <h2>Email accounts</h2>
            <p>
              The account in use sends your sign-in codes, form alerts and
              calendar emails.
            </p>
          </div>
          {data.canManageConnections && (
            <button
              className="button button-accent"
              disabled={busy || !data.encryptionReady}
              onClick={() => {
                setError(undefined);
                setConnection("new");
              }}
            >
              <Icon name="plus" />
              Add email account
            </button>
          )}
        </div>
        {!data.encryptionReady && (
          <Notice kind="info">
            Email accounts cannot be saved yet. Whoever installed RotaPress
            needs to finish its setup first.
          </Notice>
        )}
        {!data.remoteEnabled && (
          <p className="email-local-note">
            You can save email accounts now. Sending through them is turned
            off on this server.
          </p>
        )}
        {!data.canManageConnections && (
          <Notice kind="info">
            Only the club&apos;s owner can change email accounts, because
            they also send sign-in codes. You can edit email designs.
          </Notice>
        )}
        <div className="email-connection-list">
          <EmailServerConnection
            server={data.server}
            canManage={data.canManageConnections}
            busy={busy}
            onTest={() => void act("testConnection", actionValues())}
            onUse={() => void act("useConnection", actionValues())}
          />
          {data.connections.map((c) => (
            <article
              className="panel email-connection-row"
              key={c.id}
              aria-label={c.name}
            >
              <div className="email-provider-mark">
                {c.provider === "resend" ? "R" : <Icon name="mail" />}
              </div>
              <div className="email-connection-copy">
                <h3>{c.name}</h3>
                <p>
                  {c.provider === "resend" ? "Resend" : "SMTP"} ·{" "}
                  {c.senderEmail}
                </p>
                <span className="status-badge">
                  {c.isDefault
                    ? "In use"
                    : c.verifiedAt
                      ? "Tested"
                      : "Not tested"}
                </span>
              </div>
              {data.canManageConnections && (
                <div className="email-actions">
                  <button
                    className="button button-outline"
                    disabled={busy || !data.remoteEnabled}
                    onClick={() => void act("testConnection", actionValues(c))}
                  >
                    Send a test email
                  </button>
                  {!c.isDefault && (
                    <button
                      className="button button-outline"
                      disabled={busy || !c.verifiedAt || !data.remoteEnabled}
                      onClick={() => void act("useConnection", actionValues(c))}
                    >
                      Send with this
                    </button>
                  )}
                  <ActionsMenu
                    label={`More actions for ${c.name}`}
                    disabled={busy}
                  >
                    <button
                      disabled={c.isDefault}
                      onClick={(event) => {
                        closeConnectionMenu(event);
                        setError(undefined);
                        setConnection(c);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      disabled={c.isDefault}
                      onClick={(event) => {
                        closeConnectionMenu(event);
                        setDeletion(c);
                      }}
                    >
                      Delete
                    </button>
                  </ActionsMenu>
                </div>
              )}
              {c.isDefault && (
                <p className="muted email-connection-help">
                  To edit or delete this account, first send with another
                  one.
                </p>
              )}
            </article>
          ))}
        </div>
        <Disclosure summary="About test emails">
          <CheckList
            items={[
              "A test email goes only to your own address.",
              "An accepted test does not prove it arrived. Check your inbox.",
              "Emails that could not be sent stay waiting and are tried again.",
            ]}
          />
        </Disclosure>
      </section>
      <section
        id="email-templates"
        role="tabpanel"
        aria-labelledby="email-templates-tab"
        hidden={tab !== "templates"}
      >
        <label className="email-template-picker">
          Email to customize
          <select
            value={template}
            disabled={busy}
            onChange={(e) => {
              if (
                !dirty ||
                window.confirm(
                  "Discard the unsaved changes to this email design?",
                )
              )
                setTemplate(e.target.value as EmailTemplateKey);
            }}
          >
            {data.templates.map((t) => (
              <option key={t.key} value={t.key}>
                {emailTemplateCatalogue[t.key].name}
              </option>
            ))}
          </select>
        </label>
        <EmailTemplateEditor
          key={`${row.key}:${row.version}`}
          row={row}
          clubName={data.clubName}
          busy={busy}
          act={act}
          dirtyChanged={setDirty}
        />
      </section>
      {connection && (
        <EmailConnectionDialog
          current={connection === "new" ? undefined : connection}
          busy={busy}
          error={error}
          close={() => setConnection(undefined)}
          save={(values) => act("saveConnection", values)}
        />
      )}
      {deletion && (
        <Dialog
          title="Delete this email account?"
          onClose={() => setDeletion(undefined)}
          canClose={() => !busy}
        >
          <p>
            {deletion.name} and its saved password or key are removed. Your
            email designs and past notifications are kept.
          </p>
          <div className="email-actions">
            <button
              className="button button-outline"
              disabled={busy}
              onClick={() => setDeletion(undefined)}
            >
              Cancel
            </button>
            <button
              className="button button-accent"
              disabled={busy}
              onClick={async () => {
                if (await act("deleteConnection", actionValues(deletion)))
                  setDeletion(undefined);
              }}
            >
              Delete email account
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
