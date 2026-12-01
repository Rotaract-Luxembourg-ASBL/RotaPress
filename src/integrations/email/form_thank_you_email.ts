import { escapeEmailHtml } from "./email_templates";

const singleLine = (value: string, fallback: string) =>
  [...value]
    .map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c))
    .join("")
    .trim() || fallback;

/*
 * The thank-you email a form can send to the address its visitor entered. It
 * carries the form's own confirmation message, written by the club, and never
 * anything the visitor typed: the address is unverified, so the message must be
 * safe to land in a stranger's inbox.
 */
export function formThankYouMessage(input: {
  clubName: string;
  formTitle: string;
  message: string;
}) {
  const clubName = singleLine(input.clubName, "RotaPress");
  const formTitle = singleLine(input.formTitle, "Form");
  const subject = `${clubName}: we received your response`.slice(0, 200);
  const paragraphs = input.message
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
  const notes = [
    `You are receiving this because this address was entered in the form “${formTitle}” on the ${clubName} website.`,
    "Your answers are not included in this email. If you did not fill in this form, you can ignore this message.",
  ];
  const text = [formTitle, "", ...paragraphs, "", ...notes].join("\n");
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
      <h1 style="font-size:26px;line-height:1.3">${escapeEmailHtml(formTitle)}</h1>
      ${paragraphs
        .map(
          (part) =>
            `<p style="line-height:1.7">${escapeEmailHtml(part).replaceAll("\n", "<br>")}</p>`,
        )
        .join("")}
      <div style="font-size:13px;line-height:1.6;border-top:1px solid #dce4e0;padding-top:16px;color:#52645e">
        ${notes.map((note) => `<p>${escapeEmailHtml(note)}</p>`).join("")}
      </div>
    </div>
  </body>
</html>`;
  return { subject, text, html };
}
