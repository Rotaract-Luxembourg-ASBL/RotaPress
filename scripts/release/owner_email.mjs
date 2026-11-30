import { lookup } from "node:dns/promises";
import { publicAddress } from "./hosting_checks.mjs";

/*
 * Email to the owner from the installer, before the website runs: the "Send test
 * email" button and the private setup link after installation. Both use the same
 * settings as the website (Resend's HTTPS API, or SMTP over TLS to a public address
 * only). The result is a plain sentence; it never contains the API key, password or
 * message body, and provider answers are shortened.
 */

const shorten = (text, secret) =>
  String(text ?? "").split(secret || "\u0000").join("[hidden]").replace(/[^\x20-\x7e]+/gu, " ").trim().slice(0, 240);

const smtpReasons = {
  EAUTH: "The SMTP server refused the username or password.",
  EENVELOPE: "The SMTP server refused the sender or the owner email address.",
  ETIMEDOUT: "The SMTP server did not answer in time. Check the server name and port.",
  ECONNECTION: "RotaPress could not connect to the SMTP server. Check the server name and port.",
  ESOCKET: "The secure connection to the SMTP server failed. Check the port (465 or 587).",
  EDNS: "The SMTP server name could not be found.",
  ETLS: "The SMTP server's certificate is not valid for this name.",
};

/**
 * Sends one plain-text message to the owner email.
 * @param {{ ownerEmail: string, emailSettings: Record<string, string> }} site validated settings
 * @param {{ subject: string, text: string }} message
 * @param {{ fetchFn?: typeof fetch, createTransport?: (options: object) => { sendMail: (mail: object) => Promise<unknown>, close: () => void },
 *   resolve?: (host: string) => Promise<{ address: string }[]> }} [dependencies] injected in tests
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
export async function sendOwnerEmail(site, { subject, text }, dependencies = {}) {
  const settings = site.emailSettings;
  const to = site.ownerEmail;
  const name = senderName(site);
  if (settings.EMAIL_PROVIDER === "resend") {
    const key = settings.RESEND_API_KEY;
    let response;
    try {
      response = await (dependencies.fetchFn ?? fetch)("https://api.resend.com/emails", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ from: `${name} <${settings.EMAIL_FROM_ADDRESS}>`, to: [to], subject, text }),
      });
    } catch {
      return { ok: false, message: "RotaPress could not reach Resend from this server. Try again in a minute." };
    }
    if (response.status === 200) {
      await response.body?.cancel();
      return { ok: true, message: `Resend accepted the email to ${to}. Check that inbox (and its spam folder).` };
    }
    let detail = "";
    try {
      detail = shorten((await response.json())?.message, key);
    } catch {
      // Answered without a readable reason.
    }
    if (response.status === 401 || response.status === 403)
      return { ok: false, message: `Resend did not accept this API key${detail ? `: ${detail}` : "."}` };
    return { ok: false, message: `Resend refused the email${detail ? `: ${detail}` : ` (status ${response.status}).`}` };
  }
  const host = settings.SMTP_HOST;
  const port = Number(settings.SMTP_PORT);
  try {
    const addresses = await (dependencies.resolve ?? ((name_) => lookup(name_, { all: true })))(host);
    const target = addresses.find((entry) => publicAddress(entry.address));
    if (!target) return { ok: false, message: "The SMTP server name does not lead to a public address." };
    const createTransport = dependencies.createTransport ?? (await import("nodemailer")).default.createTransport;
    const transport = createTransport({
      host: target.address,
      port,
      secure: port === 465,
      requireTLS: true,
      auth: { user: settings.SMTP_USERNAME, pass: settings.SMTP_PASSWORD },
      tls: { servername: host, rejectUnauthorized: true, minVersion: "TLSv1.2" },
      disableFileAccess: true,
      disableUrlAccess: true,
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 10000,
      logger: false,
      debug: false,
    });
    try {
      await transport.sendMail({ from: { name, address: settings.EMAIL_FROM_ADDRESS }, to, subject, text });
    } finally {
      transport.close();
    }
    return { ok: true, message: `Your SMTP server accepted the email to ${to}. Check that inbox (and its spam folder).` };
  } catch (error) {
    const code = /^[A-Z][A-Z0-9_]{2,30}$/u.test(error?.code ?? "") ? error.code : "";
    if (code === "ENOTFOUND") return { ok: false, message: smtpReasons.EDNS };
    if (/CERT|SELF_SIGNED|ALTNAME/u.test(code)) return { ok: false, message: smtpReasons.ETLS };
    return { ok: false, message: smtpReasons[code] ?? `The email could not be sent${code ? ` (${code})` : ""}.` };
  }
}

const senderName = (site) => String(site.emailSettings.EMAIL_FROM_NAME ?? "RotaPress").replace(/["<>\\]/gu, "");
const service = (site) => (site.emailSettings.EMAIL_PROVIDER === "resend" ? "Resend" : "your SMTP server");

/** The "Send test email" button, before anything is installed. */
export const sendTestEmail = (site, dependencies) =>
  sendOwnerEmail(site, {
    subject: `RotaPress test email for ${senderName(site)}`,
    text: `This message confirms that ${senderName(site)}'s RotaPress installer can send email through ${service(site)}. You can delete it.`,
  }, dependencies);

/** The private setup link, emailed to the nominated owner once installation completes. */
export const sendSetupEmail = (site, setupLink, dependencies) =>
  sendOwnerEmail(site, {
    subject: `Set up ${senderName(site)} on RotaPress`,
    text: [
      `RotaPress is installed at ${site.appUrl}.`,
      "",
      "Open this private link within one hour to set up your club. You sign in with this email address and enter a code that RotaPress sends you:",
      "",
      setupLink,
      "",
      `If it expires, open ${site.appUrl}/install and choose Email a new setup link. RotaPress then emails a new link to this address.`,
      "",
      "Do not forward this email. If you did not install RotaPress, you can ignore it: the link only works together with access to this mailbox.",
    ].join("\n"),
  }, dependencies);
