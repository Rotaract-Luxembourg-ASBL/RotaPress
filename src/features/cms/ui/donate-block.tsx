import { compactIban, formatIban } from "../donation";
import { CmsImage, SafeLink, type BlockProps } from "./block-renderers";
import { CopyButton } from "./copy-button";

function linkHost(href: string) {
  try {
    return href.startsWith("https://") ? new URL(href).host : "";
  } catch {
    return "";
  }
}

/**
 * Ways to give that the club controls: bank details shown as text, a link to
 * another secure page and a QR picture. RotaPress never takes a payment.
 */
export function DonateBlock({
  editing = false,
  ...props
}: BlockProps<"Donate"> & { editing?: boolean }) {
  const iban = compactIban(props.iban);
  // A reference or holder alone does not let anyone give: the panel needs the IBAN.
  const bank = props.showBank && Boolean(iban);
  const link = props.showLink && Boolean(props.linkHref && props.linkLabel);
  const qr = props.showQr && Boolean(props.qrAssetId);
  const host = linkHost(props.linkHref);
  return (
    <section id="donate" className="cms-block cms-donate">
      {(props.title || props.text) && (
        <header className="cms-section-heading">
          {props.title && <h2>{props.title}</h2>}
          {props.text && <p>{props.text}</p>}
        </header>
      )}
      {props.impact && <p className="cms-donate-impact">{props.impact}</p>}
      {(bank || link || qr) && (
        <div className="cms-donate-ways">
          {bank && (
            <article className="cms-donate-way cms-donate-bank">
              <h3>Bank transfer</h3>
              <dl>
                {props.accountHolder.trim() && (
                  <div>
                    <dt>Account holder</dt>
                    <dd>{props.accountHolder}</dd>
                  </div>
                )}
                {iban && (
                  <div>
                    <dt>IBAN</dt>
                    <dd>
                      <span className="cms-donate-code">
                        {formatIban(iban)}
                      </span>
                      <CopyButton value={iban} label="Copy IBAN" />
                    </dd>
                  </div>
                )}
                {props.bic.trim() && (
                  <div>
                    <dt>BIC</dt>
                    <dd>
                      <span className="cms-donate-code">
                        {props.bic.trim().toUpperCase()}
                      </span>
                    </dd>
                  </div>
                )}
                {props.reference.trim() && (
                  <div>
                    <dt>Reference</dt>
                    <dd>
                      <span>{props.reference}</span>
                      <CopyButton
                        value={props.reference.trim()}
                        label="Copy payment reference"
                      />
                    </dd>
                  </div>
                )}
              </dl>
            </article>
          )}
          {qr && (
            <article className="cms-donate-way cms-donate-qr">
              <h3>Scan to give</h3>
              <CmsImage id={props.qrAssetId} alt="QR code for a donation" />
              {props.qrCaption && <p>{props.qrCaption}</p>}
            </article>
          )}
          {link && (
            <article className="cms-donate-way cms-donate-online">
              <h3>Give online</h3>
              {host && <p>Opens {host}</p>}
              <SafeLink href={props.linkHref} className="button button-accent">
                {props.linkLabel}
              </SafeLink>
            </article>
          )}
        </div>
      )}
      {editing && !bank && !link && !qr && (
        <p className="field-help">
          Add an IBAN, an online donation link or a QR code in this block&apos;s
          settings. Until then visitors see only the text above.
        </p>
      )}
    </section>
  );
}
