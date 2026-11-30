import { escapeEmailHtml } from "./email_templates";

/*
 * The replacement owner setup link of a shared-hosting installation. Like the
 * installer's setup email (scripts/release/owner_email.mjs), it is sent before any
 * club exists, from the installer's sender, and is not an editable template.
 */
export function setupLinkMessage(input: { clubName: string; link: string }) {
  const link = new URL(input.link);
  if (link.protocol !== "https:" && link.protocol !== "http:")
    throw new Error("INVALID_EMAIL_LINK");
  const site = link.origin;
  const clubName =
    [...input.clubName]
      .map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c))
      .join("")
      .trim() || "RotaPress";
  const subject = `Set up ${clubName} on RotaPress`.slice(0, 200);
  const lead = `Someone asked for a new setup link for the RotaPress website at ${site}.`;
  const instruction =
    "Open this private link within one hour to set up your club. You sign in with this email address and enter a code that RotaPress sends you:";
  const notes = [
    "This link replaces any earlier setup link, which no longer works.",
    `If it expires, open ${site}/install and ask for a new one.`,
    "Do not forward this email. If you did not ask for it, you can ignore it: the link only works together with access to this mailbox.",
  ];
  const text = [lead, "", instruction, "", link.href, "", ...notes].join("\n");
  const paragraph = (value: string) =>
    `<p style="line-height:1.7">${escapeEmailHtml(value)}</p>`;
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta charset="utf-8">
    <title>${escapeEmailHtml(subject)}</title>
  </head>
  <body style="margin:0;background:#f3f6f5;color:#182e2b;font-family:Arial,sans-serif">
    <div style="max-width:560px;margin:32px auto;padding:28px;background:white;border-radius:12px;border-top:5px solid #25636b">
      <p style="font-size:14px;color:#52645e">${escapeEmailHtml(clubName)}</p>
      <h1 style="font-size:26px;line-height:1.3">Set up your club</h1>
      ${paragraph(lead)}
      ${paragraph(instruction)}
      <p style="margin:28px 0"><a style="display:inline-block;background:#25636b;color:#fff;border-radius:8px;padding:14px 22px;text-decoration:none" href="${escapeEmailHtml(link.href)}">Set up your club</a></p>
      <p style="font-size:13px;line-height:1.6;overflow-wrap:anywhere">${escapeEmailHtml(link.href)}</p>
      <div style="font-size:13px;line-height:1.6;border-top:1px solid #dce4e0;padding-top:16px">
        ${notes.map((note) => `<p>${escapeEmailHtml(note)}</p>`).join("")}
      </div>
    </div>
  </body>
</html>`;
  return { subject, text, html };
}
