import { Icon } from "@/ui/icon";
import { Disclosure } from "@/ui/settings-widgets";
import type { EmailWorkspace } from "../email_schemas";

export function emailProviderLabel(
  provider: NonNullable<EmailWorkspace["server"]["provider"]>,
) {
  return provider === "resend"
    ? "Resend"
    : provider === "smtp"
      ? "SMTP"
      : "Development capture";
}

export function EmailServerConnection({
  server,
  canManage,
  busy,
  onTest,
  onUse,
}: {
  server: EmailWorkspace["server"];
  canManage: boolean;
  busy: boolean;
  onTest: () => void;
  onUse: () => void;
}) {
  if (!server.provider) return null;
  return (
    <article
      className="panel email-connection-row"
      aria-label="Server email connection"
    >
      <div className="email-provider-mark">
        <Icon name="mail" />
      </div>
      <div className="email-connection-copy">
        <h3>Sender set during installation</h3>
        <p>
          {emailProviderLabel(server.provider)} · {server.senderEmail}
        </p>
        <div className="email-actions">
          <span className="status-badge">
            {server.isDefault ? "In use" : "Not in use"}
          </span>
          {!server.ready && (
            <span className="status-badge">Sending is off</span>
          )}
        </div>
      </div>
      {canManage && (
        <div className="email-actions">
          <button
            className="button button-outline"
            disabled={busy || !server.ready}
            onClick={onTest}
          >
            Send a test email
          </button>
          {!server.isDefault && (
            <button
              className="button button-outline"
              disabled={busy || !server.ready}
              onClick={onUse}
            >
              Test and send with this
            </button>
          )}
        </div>
      )}
      <p className="muted email-connection-help">
        {!server.ready
          ? "Saved, but sending is turned off on this server."
          : !server.isDefault
            ? "Not used: emails go out with the account you chose below."
            : server.provider === "development"
              ? "Test mode: messages reach no real inbox."
              : "Emails go out with this sender."}
        {canManage &&
          server.isDefault &&
          " To use your own, add an email account below, test it and choose Send with this."}
      </p>
      <Disclosure summary="Technical details">
          <dl className="email-server-details">
            <div>
              <dt>Sender</dt>
              <dd>
                {server.senderName} &lt;{server.senderEmail}&gt;
              </dd>
            </div>
            <div>
              <dt>Reply-to</dt>
              <dd>{server.replyTo || "Sender address"}</dd>
            </div>
            {server.smtp && (
              <>
                <div>
                  <dt>SMTP host</dt>
                  <dd>{server.smtp.host}</dd>
                </div>
                <div>
                  <dt>Port and security</dt>
                  <dd>
                    {server.smtp.port} ·{" "}
                    {server.smtp.port === 465 ? "TLS" : "STARTTLS required"}
                  </dd>
                </div>
                <div>
                  <dt>SMTP username</dt>
                  <dd>{server.smtp.username}</dd>
                </div>
              </>
            )}
            {server.provider !== "development" && (
              <div>
                <dt>{server.provider === "resend" ? "API key" : "Password"}</dt>
                <dd>{server.hasSecret ? "Configured" : "Missing"}</dd>
              </div>
            )}
          </dl>
        <p>
          Managed by server environment: change these values in the server
          settings and restart the application and job runner.
        </p>
      </Disclosure>
    </article>
  );
}
